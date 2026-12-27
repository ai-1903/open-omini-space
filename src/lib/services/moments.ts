import "server-only";

import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  notExists,
  notInArray,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import {
  MOMENT_SUMMARY,
  type MomentContract,
  type MomentSummaryContract,
} from "@/lib/data/collections";
import { project } from "@/lib/data/project";
import { db } from "@/lib/db";
import { mediaUrl } from "@/lib/media/url";
import { getSiteConfig } from "@/lib/site-settings";
import {
  comments,
  media,
  mediaCollections,
  momentMedia,
  moments,
  type Media,
  type Moment,
  type MomentStatus,
} from "@/lib/db/schema";
import { publiclyVisibleStatuses } from "@/lib/settings/comments";
// 只读地借用它的公开可见性规则，**不碰那个文件的任何一行**（见 `commentCountsByMoment`）。
import { getCommentPolicy } from "@/lib/services/comments";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/errors";
import {
  MOMENT_COLLECTION,
  NON_CONTENT_COLLECTIONS,
} from "@/lib/settings/content";
import { deleteMedia } from "@/lib/services/media";
import { momentInputSchema } from "@/lib/validation/moments";

/**
 * 瞬息的数据访问层。
 *
 * 与 `services/articles.ts` 同一条分工：**草稿与已发布的分界在这里、在 SQL 里**，
 * 调用方不会因为某个组件忘了加一个过滤条件就把草稿泄露出去。
 *
 * 所以这个文件分成两半，读的时候先看自己在哪一半：带 `listAll*` / `getMomentById`
 * 的是**后台**口径（草稿也返回），带 `Published` 的是**前台**口径。前台那几个查询
 * 的 `WHERE` 里同时有 `status = 'published'` 与 `published_at IS NOT NULL` ——
 * 数据库那条 CHECK 保证两者不会矛盾，查询里照样写出来，是因为这是**页面**依赖的
 * 事实，不该靠一条远处的约束去推。
 */

/* -------------------------------------------------------------------------- */
/* 读取                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一条瞬息连同它的附件。
 *
 * 附件是**按作者排的顺序**排列的数组，不是裸的 `moment_media` 连接行 —— 渲染一条
 * 瞬息时需要的只是「有哪几张图、按什么次序」，让每个调用方各自 join 一次连接表
 * 就是把同一段逻辑抄很多遍。
 */
export type MomentWithRelations = Moment & {
  /**
   * 附件，按作者排的顺序。
   *
   * 只有这一样东西 —— **链接卡片不在这里**，它不再是数据库里的一行，而是正文里
   * 单独成行的地址在渲染时推导出来的（见 `lib/link-card/`）。
   */
  attachments: Media[];

  /**
   * **公开可见**的评论条数（含子楼）。
   *
   * 不是「`comments` 表里有多少行挂着这条瞬息」—— 那个数字会把待审的、悄悄话、以及
   * 被锁住的都算进去，于是卡片上写着 12、点进去只有 8。这种差别不会被当成 bug，
   * 只会被当成「有延迟」，然后一直错下去。
   *
   * 与后台列表共用同一个类型是**有意**的：后台不需要这个数字（那里没有卡片），但
   * 「同一个类型有两种形状」正是最容易被某一条读路径漏掉的那种设计，所以宁可多算
   * 一次分组查询（是一次，不是每条一次）。
   */
  commentCount: number;
};

/**
 * 前台渲染一条瞬息要的全部东西：**契约字段 + 附件 + 评论数**。
 *
 * ── 为什么附件与评论数不写进 `collections.ts` ─────────────────────────────
 * 它们不是 `moments` 的列，而是关系，而这一轮**站主明确说附件先不做**
 * （见 `docs/data-contract.md` 的补记）。评论数则由评论的审核策略算出来
 * （`commentCountsByMoment` 借 `services/comments.ts` 的 `getCommentPolicy`），
 * 而评论那条线还没迁。所以两者留在这里装配，`moment-card.tsx` 吃的是这个类型。
 *
 * ⚠️ **不许**把这个类型塞回 `collections.ts` 当契约 —— 「附件集合怎么表达」是站主
 * 要据此决策的下一步，先报告、别自作主张。
 */
export type SiteMoment = MomentContract & {
  attachments: Media[];
  commentCount: number;
};

/**
 * 一批瞬息的附件，按瞬息分组。
 *
 * ── 为什么是一次查询 + 内存分组，而不是每条瞬息查一次 ────────────────────
 * 列表页一屏几十条，逐条查附件就是最典型的 N+1：**页面能打开，数据也对，只是随
 * 着内容变多越来越慢**，而慢到一个程度之前没有任何人会发现。
 *
 * 先按 `inArray` 把这一批的附件一次取回来，再在内存里按 `momentId` 归组。这与
 * `services/comments.ts` 里 `listArticleComments` 取配图的做法一致。
 *
 * 排序取 `sort_order`：那是作者在编辑器里排出来的次序，**不是**主键或时间戳 ——
 * 「先传了 B 再传 A、然后把 A 拖到前面」这类操作会让后两者都对不上。
 */
async function attachmentsByMoment(
  momentIds: readonly string[],
): Promise<Map<string, Media[]>> {
  const grouped = new Map<string, Media[]>();
  if (momentIds.length === 0) return grouped;

  const rows = await db
    .select({ momentId: momentMedia.momentId, media })
    .from(momentMedia)
    .innerJoin(media, eq(momentMedia.mediaId, media.id))
    .where(inArray(momentMedia.momentId, [...momentIds]))
    .orderBy(asc(momentMedia.sortOrder));

  for (const row of rows) {
    const bucket = grouped.get(row.momentId);
    if (bucket) bucket.push(row.media);
    else grouped.set(row.momentId, [row.media]);
  }

  return grouped;
}

/**
 * 把一批瞬息连同附件一起装配好。
 *
 * ── 为什么收成一个函数 ──────────────────────────────────────────────────
 * 四个读路径（公开两条、后台两条）要的东西完全一样。各自写一遍的话，**新加一种关系时
 * 必然漏掉某一条读路径**，而那种漏掉的表现是「某个页面上少了一样东西」—— 它看起来像
 * 数据问题，不像少写了一行。收在这里之后，加关系只改这一个地方。
 *
 * ⚠️ **它是导出的**，因为单条页现在这样装配：`get(MOMENT, id)` 拿到契约行（行级过滤
 * 在 `adapters.ts`），再在这里补上附件与评论数。契约只描述瞬息自己的列，关系由这一层
 * 装配 —— 见 `SiteMoment` 上面那段。
 *
 * 一次查询取回整批附件，装配在内存里做，所以整批操作是**两次查询**而不是「每条瞬息
 * 两次」。列表页一屏几十条，逐条查就是最典型的 N+1：页面能打开、数据也对，只是随内容
 * 变多越来越慢，慢到有人发现之前不会有人发现。
 */
export async function withMomentRelations<T extends { id: string }>(
  rows: T[],
): Promise<(T & { attachments: Media[]; commentCount: number })[]> {
  const ids = rows.map((row) => row.id);

  /*
    两条查询并行发。

    分开写、`await` 两次也能对，但那样两个往返是串联的 —— 列表页的响应时间里会白多出
    一次数据库往返的延迟，而且它不会随内容变多而变慢，所以没人会发现。
  */
  const [attachments, commentCounts, config] = await Promise.all([
    attachmentsByMoment(ids),
    commentCountsByMoment(ids),
    getSiteConfig(),
  ]);

  return rows.map((row) => ({
    ...row,
    attachments: (attachments.get(row.id) ?? []).map((item) => ({
      ...item,
      url: mediaUrl(item.url, config.url),
    })),
    commentCount: commentCounts.get(row.id) ?? 0,
  }));
}

/**
 * 一批瞬息的**公开可见**评论条数，按瞬息分组。
 *
 * ── 为什么借用评论那边的规则，而不是自己写一个 `WHERE moment_id = …` ──────
 * 「哪些评论算公开可见」是审核策略的函数（先审后发只放 `approved`，先发后审与不审核
 * 还放 `pending`），而它已经收敛在 `services/comments.ts` 的那一个 `WHERE` 里。在这里
 * 另写一个 `status = 'approved'` 的版本，等于在第二处重新定义了一遍 —— 站主把审核策略
 * 从「先审后发」切到「先发后审」的那天，卡片上的数字就会开始比列表少，而**少几个**这种
 * 差别不会被当成 bug，只会被当成加载慢。
 *
 * `getCommentPolicy` 是那个文件的一个公开读函数，这里只读不改。
 *
 * ── 子楼也算 ────────────────────────────────────────────────────────────
 * 与推文一致：那个数字回答的是「有多少条回应」，不是「有多少个顶层评论」。对着一屏
 * 顶层评论逐条展开去数，是**详情页**的事。
 */
async function commentCountsByMoment(
  momentIds: readonly string[],
): Promise<Map<string, number>> {
  const grouped = new Map<string, number>();
  if (momentIds.length === 0) return grouped;

  const policy = await getCommentPolicy();

  const rows = await db
    .select({ momentId: comments.momentId, total: count() })
    .from(comments)
    .where(
      and(
        inArray(comments.momentId, [...momentIds]),
        inArray(comments.status, publiclyVisibleStatuses(policy.mode)),
      ),
    )
    .groupBy(comments.momentId);

  for (const row of rows) {
    // 分组键可空只因为那一列可空；上面那个 `inArray` 已经保证它非空了。
    if (row.momentId !== null) grouped.set(row.momentId, row.total);
  }

  return grouped;
}

/*
  ⚠️ `listPublishedMoments` 已经删掉 —— sitemap 改走 `list(MOMENT_SUMMARY, { limit })`。
  它当初只被 sitemap 与探针用，而两者都只需要「已发布、按发布时间倒序」这一页 ——
  通用路径 `list` 就够，不必在服务层再留一份自己的 SQL。
*/

/**
 * 公开时间流的一**段**，外加总数。
 *
 * ── 为什么它留在服务层，而不是走 `lib/data` 的 `list` ────────────────────
 * 这一条是 **offset + total 的复杂查询**：时间流的「继续加载」窗口在地址栏里，而
 * `list` 的契约明确只给游标、刻意不给 offset 与 total（见 `contract.ts`）。按
 * `docs/data-contract.md` 的判据，复杂查询留在各域自己的函数里，只是**返回契约
 * 类型**。与文章那边的 `listPublishedArticlesPage` 逐字同一个形状。
 *
 * ⚠️ 裁剪仍然只发生在 `project.ts` 一处：`toMomentSummaryContract` 只负责值的形状
 * （`Date` → ISO 字符串），键的取舍交给 `project`。别在这里 hand-build 一个字面对象
 * 返回 —— 那会多出第二个裁剪点。
 *
 * ⚠️ 下面那条 `visible` 是本文件里**唯一**还写着「草稿不可见」的地方 —— 简单读路径
 * （`listPublishedMoments` / `getPublishedMomentById`）已经删掉，它们的行级过滤收在
 * `adapters.ts` 的 SQL 里。这条复杂查询表达不了游标那条通用路径，所以谓词留在这里
 * （与文章那条完全一样）。
 */
export async function listPublishedMomentsPage(
  offset: number,
  limit: number,
): Promise<{ items: SiteMoment[]; total: number }> {
  const visible = and(
    eq(moments.status, "published"),
    isNotNull(moments.publishedAt),
  );

  const [countRow, rows] = await Promise.all([
    db.select({ value: count() }).from(moments).where(visible),
    db
      .select()
      .from(moments)
      .where(visible)
      .orderBy(desc(moments.publishedAt))
      .limit(limit)
      .offset(offset),
  ]);

  return {
    items: await withMomentRelations(rows.map(toMomentSummaryContract)),
    total: countRow[0]?.value ?? 0,
  };
}

/**
 * 一行 `moments` → 瞬息列表契约。
 *
 * 与文章的 `toSummaryContract` 同一条：这个函数只负责**值的形状**（`Date` → ISO
 * 字符串），键的取舍交给 `project(MOMENT_SUMMARY, …)` —— 那是全项目唯一的裁剪点。
 */
function toMomentSummaryContract(row: Moment): MomentSummaryContract {
  return project(MOMENT_SUMMARY, {
    id: row.id,
    content: row.content,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    viewCount: row.viewCount,
    likeCount: row.likeCount,
    updatedAt: row.updatedAt.toISOString(),
  });
}

/*
  ⚠️ `getPublishedMomentById` 已经删掉 —— 单条页改走 `get(MOMENT, id)`，草稿同样
  404。行级过滤现在写在 `lib/data/adapters.ts` 的 SQL 里；页面拿到契约行之后再调
  `withMomentRelations` 补上附件与评论数。
*/

/**
 * 全部瞬息，最近更新的在前。**仅供后台使用** —— 它把草稿也读出来了。
 *
 * 按 `updatedAt` 而不是 `createdAt`：后台列表要同时回答「我刚写的那条草稿在哪」
 * 与「最新发的是什么」，而 `updatedAt` 对这两件事都成立。
 */
export async function listAllMoments(): Promise<MomentWithRelations[]> {
  const rows = await db.select().from(moments).orderBy(desc(moments.updatedAt));
  return withMomentRelations(rows);
}

/** 任意一条瞬息，草稿也算。**仅供后台使用**。 */
export async function getMomentById(
  id: string,
): Promise<MomentWithRelations | null> {
  if (!z.uuid().safeParse(id).success) return null;

  const [row] = await db.select().from(moments).where(eq(moments.id, id)).limit(1);

  if (!row) return null;

  return (await withMomentRelations([row]))[0] ?? null;
}

/* -------------------------------------------------------------------------- */
/* 写入                                                                        */
/* -------------------------------------------------------------------------- */

/** 把校验过的输入摊成数据库那一行的形状，并把状态转换算成 `publishedAt`。 */
function toRow(
  data: z.infer<typeof momentInputSchema>,
  publishedAt: Date | null,
) {
  return {
    content: data.content,
    status: data.status,
    publishedAt,
  };
}

/**
 * 新建一条瞬息。
 *
 * 与文章一样**先落草稿再发布**是编辑器的流程，但这一层两条路都支持：作者在编辑器里
 * 直接点发布时提交的就是 `status: "published"`。
 */
export async function createMoment(
  input: unknown,
): Promise<ActionResult<Moment>> {
  const parsed = momentInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;

  /*
    这里没有 try/catch，与 `createArticle` 不同 —— 那边要接住 `articles_slug_unique`
    的冲突并翻译成一句字段错误，而**瞬息没有 slug，也就没有唯一约束可撞**。任何数据库
    错误都是没预料到的，照旧往外抛给错误边界，好过吞成一句读不出原因的「保存失败」。
  */
  const [row] = await db
    .insert(moments)
    .values(toRow(data, data.status === "published" ? new Date() : null))
    .returning();

  return ok(row);
}

/**
 * 更新一条瞬息。
 *
 * ── 状态转换与 `publishedAt` ────────────────────────────────────────────
 * 与 `services/articles.ts` 的 `updateArticle` 逐条相同，因为数据库那条 CHECK
 * 是同一个：
 *
 *   draft → published        写入发布时间
 *   published → draft        清空发布时间
 *   published → published    保留原时间
 *   draft → draft            保持 NULL
 *
 * 往返一次草稿再发布会得到一个**新的**时间 —— `publishedAt` 的含义是「这个版本是
 * 什么时候上线的」，而它确实下线过。
 */
export async function updateMoment(
  id: string,
  input: unknown,
): Promise<ActionResult<Moment>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "这条瞬息不存在。");
  }

  const parsed = momentInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;

  const existing = await getMomentById(id);
  if (!existing) return fail("NOT_FOUND", "这条瞬息不存在。");

  const becomingPublished =
    data.status === "published" && existing.status !== "published";
  const becomingDraft = data.status === "draft" && existing.status !== "draft";

  const publishedAt = becomingPublished
    ? new Date()
    : becomingDraft
      ? null
      : existing.publishedAt;

  const [row] = await db
    .update(moments)
    .set({ ...toRow(data, publishedAt), updatedAt: new Date() })
    .where(eq(moments.id, id))
    .returning();

  if (!row) return fail("NOT_FOUND", "这条瞬息不存在。");

  return ok(row);
}

/**
 * 只改状态。列表页的一键发布 / 撤回走这条路。
 *
 * 与 `updateMoment` 分开，理由与文章那一对完全相同：列表页不该为了让一条内容上线，
 * 而把它的正文与卡片整份回传一遍 —— 那既多余，又会让「列表上那次点击」与「编辑器
 * 里存过的那一版」之间多出一个可以不一致的窗口。
 */
export async function setMomentStatus(
  id: string,
  status: MomentStatus,
): Promise<ActionResult<Moment>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "这条瞬息不存在。");
  }

  if (status !== "draft" && status !== "published") {
    return fail("VALIDATION", "未知的状态。");
  }

  const existing = await getMomentById(id);
  if (!existing) return fail("NOT_FOUND", "这条瞬息不存在。");

  // 已经是这个状态就直接返回，不要白写一次 —— 那会平白抬高位（`updatedAt`）的
  // 排序位置，把一条旧内容顶到列表最前面。
  if (existing.status === status) return ok(existing);

  const [row] = await db
    .update(moments)
    .set({
      status,
      publishedAt: status === "published" ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(moments.id, id))
    .returning();

  if (!row) return fail("NOT_FOUND", "这条瞬息不存在。");

  return ok(row);
}

/* -------------------------------------------------------------------------- */
/* 附件                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 把一条瞬息的附件整体设成 `mediaIds`。
 *
 * ── 集合替换，不是增量 ──────────────────────────────────────────────────
 * 编辑器提交的是「这条现在挂了哪些附件」这个**完整状态**，于是重复调用是幂等的，
 * 也不会出现「客户端漏发一个 id 就把它悄悄留在原地」。
 *
 * ── 摘下来的附件**不删文件** ────────────────────────────────────────────
 * 这与 `deleteComment` 会删掉附件是有意的差别，两者回答的不是同一个问题：
 *
 *   删掉一条瞬息 = 「这些东西我不要了」 → 文件跟着走
 *   编辑时摘掉一张 = 「先不放这张」    → 文件留在媒体库里，还找得回来
 *
 * 删文件是不可逆的，而编辑是一个可逆的动作。让一次「保存」顺手抹掉磁盘上的东西，
 * 代价是作者没有任何办法撤销它。
 *
 * ── 顺序取 `mediaIds` 的顺序 ────────────────────────────────────────────
 * 不取查询返回的顺序：那是用户在界面上看到的次序，而他排过。
 */
export async function setMomentAttachments(
  momentId: string,
  mediaIds: readonly string[],
  /*
    当前操作者。**必填**，不给默认值。

    校验要问「这个文件是不是你传的」，而调用方手里正好有 `requireEditor()` 的结果。
    给一个可选参数的话，唯一会出错的形态是「某处忘了传」—— 那时的表现是这一条校验
    被静默跳过，而不是编译错误。
  */
  userId: string,
): Promise<ActionResult<{ count: number }>> {
  if (!z.uuid().safeParse(momentId).success) {
    return fail("NOT_FOUND", "这条瞬息不存在。");
  }

  // 去重：同一个文件被提交两次会在复合主键上撞车。
  const unique = [...new Set(mediaIds)];

  const existing = await getMomentById(momentId);
  if (!existing) return fail("NOT_FOUND", "这条瞬息不存在。");

  /*
    提交空集合就是「这条瞬息不要附件了」，没有别的含义 —— 与文章的分类不同，瞬息
    不要求至少挂一个附件。
  */
  if (unique.length === 0) {
    await db.delete(momentMedia).where(eq(momentMedia.momentId, momentId));
    return ok({ count: 0 });
  }

  /*
    校验放在事务**之外**，删旧行与插新行才在事务里。

    顺序是「先校验、后改动」，反过来（先删再校验）的后果是一次因为附件不合格而失败的
    保存会把这条瞬息**原来的附件全部清空** —— 用户看到的是「保存失败」，而内容其实
    已经被改坏了。

    校验与写入之间理论上有竞态（有人正好在这时删掉了那个文件），但那时插入会撞上外键
    并以异常形式抛出来，而不是静默写进一条悬空的连接行。这与 `services/articles.ts`
    里「唯一索引才是真正的保证、预检查不是」是同一种分工。
  */
  const usable = await db
    .select({ id: media.id })
    .from(media)
    .innerJoin(mediaCollections, eq(media.collectionId, mediaCollections.id))
    .where(
      and(
        inArray(media.id, unique),
        /*
          ── 不再是「必须属于 `moment` 分类」──────────────────────────────────
          站主 2026-09-11 定：分类是**标签**，不是归属边界。所以附件可以从相册里挑
          （那张图仍然是相册里的那一张，不会因为挂到瞬息上就换了归属），也可以是在
          瞬息编辑器里刚传的。要挡的只有「设置」与「个人资料」那两类，理由写在
          `NON_CONTENT_COLLECTIONS` 上。

          这条放宽**不影响**下面那两条不变量：文件必须是你自己传的，而且不能同时挂在
          两条瞬息上。归属靠 `moment_media` 的连接行表达，不靠分类。
        */
        notInArray(mediaCollections.slug, [...NON_CONTENT_COLLECTIONS]),
        /*
          必须是**本人**上传的。

          第一版漏了这一条，是探针抓出来的（`scripts/probe-moments.ts` 的 D 段）。
          它与 `services/comments.ts` 的 `attachImages` 是同一条：任何能把 id 送进来
          的人都该只能挂自己的文件，否则「挂一张别人传的图」就是一条读别人文件的路径。

          在本站的权限模型下这条路径只有编辑进得来，所以实际风险不高 —— 但
          `canRemoveMomentAttachment` 已经在用「是不是你传的」回答「这张能不能删」，
          两处对「可用」的定义必须一致，否则会出现「删不掉却挂得上」这种自相矛盾。
        */
        eq(media.uploadedBy, userId),
        /*
          不能挂在**另一条**瞬息上。

          与 `services/comments.ts` 的 `attachImages` 相比这里换了写法：那边用
          leftJoin + isNull，而一个同时挂在两条评论上的文件会让那个 join 出两行、
          判定随之失效。`notExists` 直接问「存不存在一条指向别处的连接行」，没有这个
          含糊之处 —— 而且这条路径是**更新**（评论那条是插入），自己的连接行本来
          就在表里躺着，必须显式把自己排除掉。
        */
        notExists(
          db
            .select({ one: sql`1` })
            .from(momentMedia)
            .where(
              and(
                eq(momentMedia.mediaId, media.id),
                // 挂在**自己**身上是合法的。
                sql`${momentMedia.momentId} <> ${momentId}`,
              ),
            ),
        ),
      ),
    );

  const usableIds = new Set(usable.map((row) => row.id));
  const ordered = unique.filter((id) => usableIds.has(id));

  if (ordered.length !== unique.length) {
    return fail(
      "VALIDATION",
      "有附件已失效、不是你上传的、属于系统资源或头像，或已经挂在别处，请刷新后重试。",
    );
  }

  await db.transaction(async (tx) => {
    await tx.delete(momentMedia).where(eq(momentMedia.momentId, momentId));

    await tx.insert(momentMedia).values(
      ordered.map((mediaId, index) => ({
        momentId,
        mediaId,
        sortOrder: index,
      })),
    );
  });

  return ok({ count: ordered.length });
}

/**
 * 这条瞬息现在用着哪些`media`。编辑器回填用的就是它。
 *
 * 已经有 `MomentWithRelations.attachments` 了，这里再要一个只吐 id 的版本，是因为
 * 编辑器要的是「哪些格子该打勾」——它不需要宽度、时长、适龄那些列。
 */
export async function attachmentIdsForMoment(
  momentId: string,
): Promise<string[]> {
  const rows = await db
    .select({ mediaId: momentMedia.mediaId })
    .from(momentMedia)
    .where(eq(momentMedia.momentId, momentId))
    .orderBy(asc(momentMedia.sortOrder));

  return rows.map((row) => row.mediaId);
}

/**
 * 这个文件能不能由这个用户从编辑器里**直接删掉**。
 *
 * 三个条件都要满足：是他自己传的、**是在瞬息编辑器里传的**（属于 `moment` 分类）、
 * 且还没挂到任何瞬息上。
 *
 * ── 中间那一条是随「附件可以从相册里挑」一起加的 ────────────────────────
 * 编辑器里把一个附件摘掉时，它会顺手问一句「这个文件还要不要」。对**刚传上来**的文件
 * 那句话的含义很清楚（作者反悔了），但对**从相册挑来的**文件不是 —— 那是站主相册里的
 * 素材，在一条瞬息里摘掉它只意味着「这张先不放这儿」，删掉原件是完全不同的一件事，
 * 而且没有任何地方能撤销。
 *
 * 少了这个条件时的表现会非常隐蔽：作者在瞬息编辑器里挑了一张相册照片、又把它划掉，
 * 相册里那张就没了 —— 而他根本没打算删它。
 *
 * 后一条是「上传完又反悔」与「把一条已发布瞬息里的图删掉」的分界 —— 前者发生在
 * 保存之前，文件还只是一个待用的附件；后者会改动一条已经存在的内容，那要走保存。
 * 与 `services/comments.ts` 的 `canRemoveCommentImage` 是同一条界线。
 */
export async function canRemoveMomentAttachment(
  mediaId: string,
  userId: string,
): Promise<boolean> {
  if (!z.uuid().safeParse(mediaId).success) return false;

  const [row] = await db
    .select({ id: media.id })
    .from(media)
    .innerJoin(mediaCollections, eq(media.collectionId, mediaCollections.id))
    .leftJoin(momentMedia, eq(momentMedia.mediaId, media.id))
    .where(
      and(
        eq(media.id, mediaId),
        eq(media.uploadedBy, userId),
        eq(mediaCollections.slug, MOMENT_COLLECTION),
        sql`${momentMedia.momentId} IS NULL`,
      ),
    )
    .limit(1);

  return row !== undefined;
}

/* -------------------------------------------------------------------------- */
/* 删除                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 永久删除一条瞬息，连同它的附件。
 *
 * ── 硬删除 ──────────────────────────────────────────────────────────────
 * 与文章一致：本站没有软删除的约定，而悄悄引入一个会让每一条既有查询的含义都变。
 * 后台要求一次明确的确认。
 *
 * ── 哪些附件跟着走：**只有在瞬息编辑器里传的那些** ──────────────────────
 * 与 `deleteComment` 逐字同一条理由：瞬息一删，`moment_media` 的连接行会被外键级联
 * 清掉，那时就再也查不到这条内容用过哪些文件 —— 它们会变成媒体库里一堆没人认领的
 * 文件，而「没人认领」在文件页里是看不出来的。
 *
 * ⚠️ **但这条只对属于 `moment` 分类的那些成立。** 附件现在也能从相册里挑（站主
 * 2026-09-11 定的：分类是标签，不是归属边界），而那一张图是站主相册里的素材 —— 它挂在
 * 这条瞬息上只意味着「这条用到了它」。删掉这条瞬息的后果应该是那张图回到「没被用到」，
 * 而不是它从相册里消失。
 *
 * 少写这个判断的代价是**不可逆**的：删一条瞬息会顺手删掉相册里的原件，而如果那张图
 * 同时还是某篇文章的封面，那篇文章的封面也跟着变成破图 —— 两处损坏，一处起因，而且
 * 中间隔了好几天才会被发现。
 *
 * ── 先删行，再删文件，而且不放在同一个事务里 ────────────────────────────
 * 磁盘不是事务性的：文件删掉就回不来。这个顺序保证中途失败时留下的是「一个没人引用
 * 的文件」（占点空间，无害），而不是「一个指向不存在文件的地址」—— 后者在页面上
 * 显示成一张破图，而那种失败看起来像图片加载问题，没人会往删除上想。
 */
export async function deleteMoment(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "这条瞬息不存在。");
  }

  /*
    先把附件连同**它们的分类**一起收齐，再删主行 —— 删完就查不到了，理由见上面那段。
    分类要在这里取，因为主行一删、连接行被级联清掉之后，「这张图是从哪来的」就只剩
    `media` 那一行还知道。
  */
  const attached = await db
    .select({ mediaId: momentMedia.mediaId, collection: mediaCollections.slug })
    .from(momentMedia)
    .innerJoin(media, eq(momentMedia.mediaId, media.id))
    .innerJoin(mediaCollections, eq(media.collectionId, mediaCollections.id))
    .where(eq(momentMedia.momentId, id));

  const deleted = await db
    .delete(moments)
    .where(eq(moments.id, id))
    .returning({ id: moments.id });

  if (deleted.length === 0) {
    return fail("NOT_FOUND", "这条瞬息不存在。");
  }

  for (const entry of attached) {
    // 从相册挂进来的留在相册里 —— 见上面那段。
    if (entry.collection !== MOMENT_COLLECTION) continue;
    await deleteMedia(entry.mediaId);
  }

  return ok({ id });
}
