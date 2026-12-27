import { and, asc, desc, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { sealEssayPassword } from "@/lib/security/essay-password";
import {
  essayTopics,
  essays,
  type Essay,
  type EssayStatus,
  type EssayTopic,
} from "@/lib/db/schema";
import {
  fail,
  isPgError,
  ok,
  validationFailure,
  violatedConstraint,
  type ActionResult,
} from "@/lib/errors";
import { recordRead } from "@/lib/services/traffic";
import { slugify, withNumericSuffix } from "@/lib/validation/articles";
import {
  ESSAY_SLUG_FALLBACK_PREFIX,
  essayInputSchema,
  essayMetaPatchSchema,
  essayTopicInputSchema,
} from "@/lib/validation/essays";

/**
 * 随笔的读写。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个文件只服务后台，前台走契约层
 * ══════════════════════════════════════════════════════════════════════════
 * 前台的列表与详情读的是 `lib/data` 的 `ESSAY` / `ESSAY_SUMMARY` 两个集合 ——
 * 那一层负责行级可见性（草稿出不去）与字段裁剪。这里给的是**后台**用的整行数据：
 * 草稿也要看得到，`status`、`topicId` 这些也要拿得到。
 *
 * 两者不合并：契约层的对外形状是给插件与未来的扩展用的，把后台需要的字段塞进去
 * 等于把「内部字段」的定义改宽。判据是**谁在读**，不是「数据长得一样」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  slug 的唯一性由数据库那一列保证
 * ══════════════════════════════════════════════════════════════════════════
 * 下面这些插入路径会先算一个可用的 slug，但那只减少撞车概率 —— 真正说了算的是
 * `essays_slug_unique`。并发两次创建同名随笔时，先算后插那一步之间会有窗口，所以
 * 插入处必须捕获 `23505` 并给出一句能读的错误，而不是让它冒成 500。
 */

/* -------------------------------------------------------------------------- */
/* slug                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 从 `base` 起找一个还没被占用的 slug。
 *
 * 先一次把「`base` 与其所有 `base-N` 变体」查出来，而不是每试一个就查一次库 ——
 * 后者在连续建了十几篇同名随笔之后会变成十几次往返。
 */
async function findAvailableSlug(base: string): Promise<string> {
  const taken = await db
    .select({ slug: essays.slug })
    .from(essays)
    .where(
      or(
        eq(essays.slug, base),
        sql`${essays.slug} ~ ${`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-[0-9]+$`}`,
      ),
    );

  if (taken.length === 0) return base;

  const used = new Set(taken.map((row) => row.slug));
  if (!used.has(base)) return base;

  // 从 2 往上试到第一个空位。
  for (let n = 2; n < 1000; n += 1) {
    const candidate = withNumericSuffix(base, n);
    if (!used.has(candidate)) return candidate;
  }

  /*
    走到这里说明同一秒里建了近千篇同名随笔 —— 不是正常站点会遇到的情况。
    给一个必然可用的名字，而不是抛错：这一层没法给出比「撞名了」更有用的说法，
    而插入时那条唯一索引仍然会兜底。
  */
  return `${base}-${Date.now()}`;
}

/**
 * 解析最终的 slug。
 *
 * 留空表示「从标题推」。标题是纯中文时 `slugify` 会返回空串（它只处理 ASCII），
 * 这时用 `essay-<时间戳>` 而不是一个空 slug —— 中文标题是这个站点的常态，不是
 * 边界情况。与文章那边 `post-<时间戳>` 同一个做法。
 */
async function resolveSlug(
  rawSlug: string,
  title: string,
  excludeId?: string,
): Promise<string> {
  const base =
    rawSlug !== ""
      ? rawSlug
      : slugify(title) || `${ESSAY_SLUG_FALLBACK_PREFIX}-${Date.now()}`;

  // 编辑时，这一篇自己的 slug 不算冲突。
  if (excludeId) {
    const clash = await db
      .select({ id: essays.id })
      .from(essays)
      .where(and(eq(essays.slug, base), ne(essays.id, excludeId)))
      .limit(1);

    if (clash.length === 0) return base;
    return findAvailableSlug(`${base}-2`);
  }

  return findAvailableSlug(base);
}

/* -------------------------------------------------------------------------- */
/* 读                                                                          */
/* -------------------------------------------------------------------------- */

export type EssayWithTopic = Essay & { topic: EssayTopic | null };

/**
 * 后台列表：每一篇随笔连同它的专题行。
 *
 * `leftJoin` 而不是在页面里对每行再查一次 —— 后者是 N+1。专题是 `set null` 外键，
 * 所以没有专题时 `topic` 为 null。
 */
export async function listAllEssaysWithTopics(): Promise<EssayWithTopic[]> {
  const rows = await db
    .select({ essay: essays, topic: essayTopics })
    .from(essays)
    .leftJoin(essayTopics, eq(essayTopics.id, essays.topicId))
    .orderBy(desc(essays.updatedAt));

  return rows.map((row) => ({ ...row.essay, topic: row.topic }));
}

/** 任意一篇随笔，草稿也算。只给后台用。 */
export async function getEssayById(id: string): Promise<Essay | null> {
  if (!z.uuid().safeParse(id).success) return null;

  const [row] = await db
    .select()
    .from(essays)
    .where(eq(essays.id, id))
    .limit(1);

  return row ?? null;
}

/** 全部专题，按站主排的顺序。编辑器与后台的专题选择都读它。 */
export async function listEssayTopics(): Promise<EssayTopic[]> {
  return db
    .select()
    .from(essayTopics)
    .orderBy(asc(essayTopics.sortOrder), asc(essayTopics.createdAt));
}

export async function getEssayTopicById(
  id: string,
): Promise<EssayTopic | null> {
  if (!z.uuid().safeParse(id).success) return null;

  const [row] = await db
    .select()
    .from(essayTopics)
    .where(eq(essayTopics.id, id))
    .limit(1);

  return row ?? null;
}

/**
 * 每个专题下有几篇随笔。键是专题 id。
 *
 * 专题管理界面拿它显示影响面 —— 删一个专题之前，站主要知道有多少篇会失去归属。
 * 那件事的结果是 `set null`（稿子还在），但「有 12 篇挂着」与「一篇都没有」对
 * 同一次点击是不同的决定。
 *
 * 一次 `group by` 而不是每个专题查一次：后者在专题变多之后就是 N+1，而这一页要
 * 一次列出全部专题。
 */
export async function countEssaysByTopic(): Promise<Map<string, number>> {
  const rows = await db
    .select({
      topicId: essays.topicId,
      count: sql<number>`count(*)::int`,
    })
    .from(essays)
    .where(isNotNull(essays.topicId))
    .groupBy(essays.topicId);

  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.topicId !== null) counts.set(row.topicId, row.count);
  }

  return counts;
}

/* -------------------------------------------------------------------------- */
/* 写                                                                          */
/* -------------------------------------------------------------------------- */

export type EssayWriteInput = {
  title: string;
  slug: string;
  content: string;
  status: EssayStatus;
  /**
   * 正文的存储表示。**必填。**
   *
   * ⚠️ 先前服务里写死了 `"lexical"`，非编辑器的调用方传 Markdown 进来会被当成
   * Lexical state 存库，读的时候静默变成空串。理由见
   * `lib/validation/content-format.ts`。
   */
  contentFormat: "markdown" | "lexical";
  mood?: string;
  weather?: string;
  bookmark?: boolean;
  topicId?: string | null;
};

/** 把解析过的输入摊成数据库那一行。 */
function toRow(data: z.infer<typeof essayInputSchema>, slug: string) {
  return {
    title: data.title,
    slug,
    content: data.content,
    // 正文一律由富文本编辑器产出 —— 见 `articles.ts` 里同一处的说明。
    contentFormat: data.contentFormat,
    status: data.status,
    /*
      已发布的给一个时间，草稿显式给 NULL。这与数据库那条 CHECK 是同一件事，写成
      两处是为了让「哪一边都不会单独写错」—— 只靠约束的话，写错的表现是一次 500。
    */
    publishedAt: data.status === "published" ? new Date() : null,
    mood: data.mood ?? null,
    weather: data.weather ?? null,
    bookmark: data.bookmark ?? false,
    topicId: data.topicId ?? null,
  };
}

export async function createEssay(
  input: unknown,
): Promise<ActionResult<Essay>> {
  const parsed = essayInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;
  const slug = await resolveSlug(data.slug, data.title);

  try {
    const [row] = await db
      .insert(essays)
      .values(toRow(data, slug))
      .returning();

    return ok(row);
  } catch (error) {
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "essays_slug_unique") {
      return fail(
        "DUPLICATE_SLUG",
        `The slug "${slug}" is already in use. Choose another.`,
        { slug: ["This slug is already taken."] },
      );
    }

    if (constraint === "essays_topic_id_essay_topics_id_fk") {
      return fail("VALIDATION", "That topic no longer exists.");
    }

    throw error;
  }
}

/**
 * 整篇更新，可以同时改状态。
 *
 * 状态迁移：
 *   draft → published   把 `publishedAt` 设为现在
 *   published → draft   清空 `publishedAt`
 *   其余                 保持原来的时间
 *
 * 在草稿与已发布之间来回一次会拿到一个新的发布时间，而不是原来那个 —— `publishedAt`
 * 的含义是「这一版是什么时候上线的」，走了一趟草稿再回来就已经是另一版了。与文章
 * 那一条完全一致。
 */
export async function updateEssay(
  id: string,
  input: unknown,
): Promise<ActionResult<Essay>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That essay does not exist.");
  }

  const parsed = essayInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;

  const existing = await getEssayById(id);
  if (!existing) return fail("NOT_FOUND", "That essay does not exist.");

  const slug = await resolveSlug(data.slug, data.title, id);
  const row = toRow(data, slug);

  const becomingPublished =
    data.status === "published" && existing.status !== "published";
  const becomingDraft = data.status === "draft" && existing.status !== "draft";

  const publishedAt = becomingPublished
    ? new Date()
    : becomingDraft
      ? null
      : existing.publishedAt;

  try {
    const [updated] = await db
      .update(essays)
      .set({
        ...row,
        publishedAt,
        updatedAt: new Date(),
      })
      .where(eq(essays.id, id))
      .returning();

    if (!updated) return fail("NOT_FOUND", "That essay no longer exists.");

    return ok(updated);
  } catch (error) {
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "essays_slug_unique") {
      return fail(
        "DUPLICATE_SLUG",
        `The slug "${slug}" is already in use. Choose another.`,
        { slug: ["This slug is already taken."] },
      );
    }

    if (constraint === "essays_topic_id_essay_topics_id_fk") {
      return fail("VALIDATION", "That topic no longer exists.");
    }

    throw error;
  }
}

/** 一次部分更新能碰的字段。 */
export type EssayPatch = Partial<
  Pick<
    EssayWriteInput,
    | "title"
    | "slug"
    | "content"
    | "contentFormat"
    | "status"
    | "mood"
    | "weather"
    | "bookmark"
  >
>;

/**
 * 只改一部分字段。编辑器里的失焦自动保存走这一条。
 *
 * 补丁**并到库里那一行之上，再把合并的结果**交给与整篇更新同一个 schema。这个顺序
 * 是必要的：只校验传进来的那一小块，会放过「这个词单看没问题、但整篇不合法」的输入
 * —— 那时数据库那条 CHECK 会以 500 的形式冒出来，而不是一条字段错误。
 */
export async function patchEssay(
  id: string,
  patch: EssayPatch,
): Promise<ActionResult<Essay>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "随笔不存在。");
  }

  const existing = await getEssayById(id);
  if (!existing) return fail("NOT_FOUND", "随笔不存在。");

  /*
    `undefined` 是「这条别动」；显式传进来的空串是一个真实的值（用户清空了那个输入框），
    所以这里不能用 `??`。
  */
  const merged = {
    title: patch.title !== undefined ? patch.title : existing.title,
    slug: patch.slug !== undefined ? patch.slug : existing.slug,
    content: patch.content !== undefined ? patch.content : existing.content,
    /*
      ⚠️ 与 `content` 一起写，不能只在 `toRow` 里写。

      漏了它的表现是：草稿改一次保存之后，格式标记仍是默认的 `markdown`，而正文
      其实是 Lexical state —— 取数层于是原样把它交给页面，前台显示出一串 JSON。
    */
    /*
      ⚠️ 合并的判据是「**这次动没动正文**」，不是「传没传这个字段」。

      改了正文却没说它是什么格式的，那这次写入就该按老格式算 —— 而那个组合由
      校验层当场拦下，不会静默写进去一份对不上的数据。
    */
    contentFormat:
      patch.contentFormat !== undefined
        ? patch.contentFormat
        : existing.contentFormat,
    status: patch.status !== undefined ? patch.status : existing.status,
    mood: patch.mood !== undefined ? patch.mood : (existing.mood ?? undefined),
    weather:
      patch.weather !== undefined
        ? patch.weather
        : (existing.weather ?? undefined),
    bookmark: patch.bookmark !== undefined ? patch.bookmark : existing.bookmark,
    topicId: existing.topicId,
  };

  return updateEssay(id, merged);
}

/**
 * 只改状态。列表页一键发布 / 转草稿走它，不必把正文重新走一遍表单。
 */
export async function setEssayStatus(
  id: string,
  status: EssayStatus,
): Promise<ActionResult<Essay>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That essay does not exist.");
  }

  if (status !== "draft" && status !== "published") {
    return fail("VALIDATION", "Unknown essay status.");
  }

  const existing = await getEssayById(id);
  if (!existing) return fail("NOT_FOUND", "That essay does not exist.");

  if (existing.status === status) return ok(existing);

  const publishedAt = status === "published" ? new Date() : null;

  const [row] = await db
    .update(essays)
    .set({ status, publishedAt, updatedAt: new Date() })
    .where(eq(essays.id, id))
    .returning();

  if (!row) return fail("NOT_FOUND", "That essay no longer exists.");

  return ok(row);
}

/**
 * 编辑器右侧栏那些字段：心情、天气、书签、专题。
 *
 * 与 `patchEssay` 分开，因为保存时机不同 —— 那一边走失焦自动保存，改一个词就落一次库；
 * 这些是用户在一个控件上做的一次明确选择，改完即生效。混在一条通道里的话，每次正文
 * 失焦都会把整组字段一并写回，与用户正在操作的那个控件打架。与文章那边的
 * `patchArticleMeta` 同一条理由。
 */
export type EssayMetaPatch = {
  /*
    ⚠️ 这份 TS 类型与 `essayMetaPatchSchema` **必须成对维护**。

    那个 schema 在运行时校验、这个类型在编译期约束，两边各管一段 —— 只改一边的
    后果分别是「类型放行、运行时拒绝」（作者看到一条来路不明的错误）与「运行时
    放行、类型拒绝」（代码根本写不出来）。加字段时两处一起加。
  */
  excerpt?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  mood?: string | null;
  weather?: string | null;
  bookmark?: boolean;
  topicId?: string | null;
  recipient?: string | null;
  sender?: string | null;
  /*
    ⚠️ 这里**没有密码**。设置密码要走另一条路（`setEssayPassword`）—— 它要先哈希、
    再经密钥环封存，不是把一个字符串直接写进列里。把两者混在同一条通道上，迟早有人
    顺手把明文传进来。
  */
  isPrivate?: boolean;
};

export async function patchEssayMeta(
  id: string,
  patch: EssayMetaPatch,
): Promise<ActionResult<Essay>> {
  /*
    ⚠️ 这一句此前根本不存在 —— 它是这条写路径上唯一的一道校验。

    `EssayMetaPatch` 是 TS 类型，而 TS 类型在运行时**不存在**。这条路径又与
    `patchEssay` 不同：后者把合并结果委托给 `updateEssay`，在那里过
    `essayInputSchema`；这一条是直接写库的，所以漏掉了校验。

    少它的后果不是「少一层保护」那么轻：
      · mood / weather 的 40 字上限（`validation/essays.ts` 里那两条常量，
        理由写在它们旁边）被绕过，而这两个值渲染在**公开列表**的元数据行上，
        一次写入就持续撑大每一页；
      · topicId 传非 uuid 会让 Postgres 在参数解析阶段抛 22P02，而下面那个
        catch 只处理外键冲突，其余的 rethrow → 后台拿到 500。

    放在这里而不是 try 里面：校验必须在碰库之前。
  */
  const parsed = essayMetaPatchSchema.safeParse(patch);
  if (!parsed.success) return validationFailure(parsed.error);

  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That essay does not exist.");
  }

  const existing = await getEssayById(id);
  if (!existing) return fail("NOT_FOUND", "That essay does not exist.");

  const next: Partial<typeof essays.$inferInsert> = { updatedAt: new Date() };

  /*
    空串在这里表示「清空这一项」，所以落库是 NULL 而不是空字符串 —— 元数据行按
    「有值才渲染」处理，存一个空串会让它渲染出一个空白的分隔点。
  */
  if (patch.mood !== undefined) {
    const mood = patch.mood?.trim() ?? "";
    next.mood = mood === "" ? null : mood;
  }

  if (patch.weather !== undefined) {
    const weather = patch.weather?.trim() ?? "";
    next.weather = weather === "" ? null : weather;
  }

  /*
    摘要与 SEO。与心情天气同一套：**空串是「清空」，落库为 NULL**。

    而「清空」在这里的语义是「回到兜底」—— NULL 的摘要会由正文首段现裁，
    NULL 的 SEO 标题会由「标题 + 站点名」拼。所以它不是「这一项没有」，
    而是「这一项交给默认规则」。
  */
  for (const field of ["excerpt", "seoTitle", "seoDescription"] as const) {
    const value = patch[field];

    if (value === undefined) continue;

    next[field] = value === null || value.trim() === "" ? null : value.trim();
  }

  if (patch.bookmark !== undefined) next.bookmark = patch.bookmark;
  if (patch.topicId !== undefined) next.topicId = patch.topicId ?? null;

  /* 收件人与发件人和心情天气同一套：空串是「清空」，落库为 NULL。 */
  if (patch.recipient !== undefined) {
    const recipient = patch.recipient?.trim() ?? "";
    next.recipient = recipient === "" ? null : recipient;
  }

  if (patch.sender !== undefined) {
    const sender = patch.sender?.trim() ?? "";
    next.sender = sender === "" ? null : sender;
  }

  if (patch.isPrivate !== undefined) {
    next.isPrivate = patch.isPrivate;

    /*
      ⚠️ 取消私密时**必须一并清掉密码哈希**。

      数据库那条 CHECK（`is_private OR private_password_hash IS NULL`）会拦下漏掉
      这一步的写入，所以这一行不是「以防万一」—— 它是那条约束在代码这一侧的对应物。

      而且约束的理由不只是「状态自相矛盾」：留下哈希意味着下次有人把这篇改回私密时，
      会**悄悄沿用一个谁都不记得的旧密码** —— 作者以为设了新的，实际生效的是旧的。
    */
    if (!patch.isPrivate) next.privatePasswordHash = null;
  }

  try {
    const [row] = await db
      .update(essays)
      .set(next)
      .where(eq(essays.id, id))
      .returning();

    if (!row) return fail("NOT_FOUND", "That essay no longer exists.");

    return ok(row);
  } catch (error) {
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "essays_topic_id_essay_topics_id_fk") {
      return fail("VALIDATION", "That topic no longer exists.");
    }

    throw error;
  }
}

/**
 * 给一篇随笔设访问密码。
 *
 * ⚠️ **它同时把这一篇设为私密。** 给一篇公开的随笔设密码是没有意义的 —— 公开的
 * 那篇谁都能看，密码挡不住任何人。而数据库那条 CHECK 也不允许「不私密却有密码」
 * 这个组合。所以两步并作一步，而不是让调用方记得先打开那个开关。
 *
 * ⚠️ 密码**先哈希、再经密钥环封存**才落库（见 `security/essay-password.ts`）。
 * 这一条路径**不接受已经哈希好的值** —— 它接的是明文，自己做那两步。让调用方传
 * 「处理好的」字符串，迟早有人传一个明文进来，而那种错误在库里看不出来。
 */
export async function setEssayPassword(
  id: string,
  password: string,
): Promise<ActionResult<Essay>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That essay does not exist.");
  }

  const existing = await getEssayById(id);
  if (!existing) return fail("NOT_FOUND", "That essay does not exist.");

  const sealed = await sealEssayPassword(password);

  const [row] = await db
    .update(essays)
    .set({ privatePasswordHash: sealed, isPrivate: true, updatedAt: new Date() })
    .where(eq(essays.id, id))
    .returning();

  if (!row) return fail("NOT_FOUND", "That essay no longer exists.");

  return ok(row);
}

/**
 * 撤掉访问密码。
 *
 * 撤掉之后这一篇**仍然是私密的** —— 只是从「锁着但可以解」变成「谁都看不见，
 * 除了作者自己」（那种状态在取数层就查不出来，连地址都是 404）。
 * 这是刻意的：一个「撤销密码」的动作不该顺手把这一篇公开出去。
 */
export async function clearEssayPassword(
  id: string,
): Promise<ActionResult<Essay>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That essay does not exist.");
  }

  const [row] = await db
    .update(essays)
    .set({ privatePasswordHash: null, updatedAt: new Date() })
    .where(eq(essays.id, id))
    .returning();

  if (!row) return fail("NOT_FOUND", "That essay no longer exists.");

  return ok(row);
}

/**
 * 永久删除。
 *
 * 硬删除：这个项目没有软删除的约定，悄悄引入一套会改变现有每一条查询的含义。
 * 后台在调用它之前会弹一次确认。
 */
export async function deleteEssay(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That essay does not exist.");
  }

  const deleted = await db
    .delete(essays)
    .where(eq(essays.id, id))
    .returning({ id: essays.id });

  if (deleted.length === 0) {
    return fail("NOT_FOUND", "That essay does not exist.");
  }

  return ok({ id });
}

/* -------------------------------------------------------------------------- */
/* 专题                                                                        */
/* -------------------------------------------------------------------------- */

export async function createEssayTopic(
  input: unknown,
): Promise<ActionResult<EssayTopic>> {
  const parsed = essayTopicInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;
  const slug = data.slug !== "" ? data.slug : slugify(data.name);

  if (slug === "") {
    return fail(
      "VALIDATION",
      "A topic needs a slug. Enter one, or use a name with ASCII characters.",
      { slug: ["This name has no URL-safe characters. Enter a slug."] },
    );
  }

  try {
    const [row] = await db
      .insert(essayTopics)
      .values({
        name: data.name,
        slug,
        description: data.description,
        introduce: data.introduce ?? null,
        introduceFormat: data.introduceFormat,
        icon: data.icon ?? null,
        sortOrder: data.sortOrder ?? 0,
      })
      .returning();

    return ok(row);
  } catch (error) {
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "essay_topics_slug_unique") {
      return fail(
        "DUPLICATE_SLUG",
        `The slug "${slug}" is already in use. Choose another.`,
        { slug: ["This slug is already taken."] },
      );
    }

    throw error;
  }
}

export async function updateEssayTopic(
  id: string,
  input: unknown,
): Promise<ActionResult<EssayTopic>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That topic does not exist.");
  }

  const parsed = essayTopicInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;
  const existing = await getEssayTopicById(id);
  if (!existing) return fail("NOT_FOUND", "That topic does not exist.");

  const slug = data.slug !== "" ? data.slug : existing.slug;

  try {
    const [row] = await db
      .update(essayTopics)
      .set({
        name: data.name,
        slug,
        /*
          ⚠️ 这里是**整表单覆盖**，不是部分更新：三个字段没传就是清空。
          调用方（专题管理界面）因此必须把它们全部放进表单 —— 只提交名称与 slug
          的话，一次改名会把描述、介绍与图标一起抹掉，而界面上没有任何提示。
        */
        description: data.description,
        introduce: data.introduce ?? null,
        introduceFormat: data.introduceFormat,
        icon: data.icon ?? null,
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(eq(essayTopics.id, id))
      .returning();

    if (!row) return fail("NOT_FOUND", "That topic no longer exists.");

    return ok(row);
  } catch (error) {
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "essay_topics_slug_unique") {
      return fail(
        "DUPLICATE_SLUG",
        `The slug "${slug}" is already in use. Choose another.`,
        { slug: ["This slug is already taken."] },
      );
    }

    throw error;
  }
}

/**
 * 删除一个专题。
 *
 * 它下面的随笔**不会**被删 —— 外键是 `ON DELETE set null`。删一个专题是一次
 * 归类动作，而「把归在这一类下的稿子一并删掉」不是任何人按下那个按钮时想的事。
 */
export async function deleteEssayTopic(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That topic does not exist.");
  }

  const deleted = await db
    .delete(essayTopics)
    .where(eq(essayTopics.id, id))
    .returning({ id: essayTopics.id });

  if (deleted.length === 0) {
    return fail("NOT_FOUND", "That topic does not exist.");
  }

  return ok({ id });
}

/**
 * 记一次观看。与 `recordArticleView` 逐条相同。
 *
 * 属于匿名的、可调的写路径，理由与边界写在 `actions/views.ts`。计数发生在浏览器，
 * 一次详情页访问加一，同一访客短时间内重复访问不去重 —— 所以该数只反映「被打开过
 * 多少次」，不反映「有多少人看过」。
 *
 * 必须是原子的自增，不能读出再写回：后者是 load-modify-write，两个人同时打开同一篇
 * 随笔时，后写的会把先写的覆盖掉。表达式由数据库自己算 `view_count + 1`，两次并发
 * 各自生效。
 *
 * 所以不能复用 `patchEssayMeta` —— 该函数把字面值写进某一列，语义上是「把某字段
 * 设成 X」，用在此处会丢更新。
 *
 * 只命中已发布的随笔：草稿不该有观看数，而公开页本来就是 404。
 */
export async function recordEssayView(
  slug: string,
): Promise<ActionResult<{ views: number }>> {
  const [row] = await db
    .update(essays)
    .set({ viewCount: sql`${essays.viewCount} + 1` })
    .where(
      and(
        eq(essays.slug, slug),
        eq(essays.status, "published"),
        isNotNull(essays.publishedAt),
      ),
    )
    .returning({ views: essays.viewCount });

  if (!row) return fail("NOT_FOUND", "随笔不存在。");

  // 推流优化的阅读事件（0.40）—— 理由与 `recordArticleView` 该处完全相同。
  await recordRead(`/essays/${slug}`);

  return ok(row);
}
