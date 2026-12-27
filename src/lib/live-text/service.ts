import "server-only";

import { and, asc, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  liveTextMessages,
  liveTextParts,
  liveTextSpeakers,
  liveTexts,
  type LiveText,
  type LiveTextStatus,
} from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { bodyToMarkdown } from "@/lib/lexical/project";

import {
  LIVE_TEXT_ANONYMOUS_NAME,
  LIVE_TEXT_MESSAGE_KINDS,
  LIVE_TEXT_PART_KINDS,
  LIVE_TEXT_STATUSES,
  type LiveTextMessageKind,
  type LiveTextPartKind,
} from "./model";
import {
  checkLiveTextContent,
  checkLiveTextLabel,
  checkLiveTextMessageContent,
  checkLiveTextPartContent,
  checkLiveTextSpeakerName,
  checkOptionalLiveTextImageUrl,
} from "./rules";

/**
 * Live Text 的服务层 —— **这一层之上没有人直接读表。**
 *
 * 与 Linker 那一条同一条模块边界：后台界面、Server Action、契约层的取数一律只调
 * 这个文件导出的函数；表怎么拆、索引怎么建，都不该让调用方改一行。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 列表与详情是**两个函数**，不是一个函数加开关
 * ══════════════════════════════════════════════════════════════════════════
 * 卡片只读四样（正文 · 日期 · 出处 · 作者），而详情要取另外三张表。
 * 合成一个的话，列表页每取一页就要把每一条的详情一起捞出来再丢掉 ——
 * 「某天列表突然变慢」而那没人会想到是这里（与 `collections.ts` 里
 * 「文章列表不带正文」是同一条判断）。
 *
 * 📌 所以前台那一侧的形状是：`listPublishedLiveTexts()` 翻页拿卡片，
 * 点开某一条时**再**调 `getLiveTextDetail(id)`。这正是「懒加载」在数据侧的样子。
 */

/* -------------------------------------------------------------------------- */
/* 前台的形状                                                                  */
/* -------------------------------------------------------------------------- */

/** 卡片上那四样，加上一个 id。 */
export type PublicLiveText = {
  id: string;
  content: string;
  /** 日期。ISO 8601 字符串 —— 跨 RSC 边界只有可序列化的东西才过得去。 */
  publishedAt: string | null;
  source: string | null;
  author: string | null;
  authorAvatarUrl: string | null;
};

/** 对话里的一条消息。 */
export type PublicLiveTextMessage = {
  id: string;
  /** 说话人的名字。**没填时是 `？？？`** —— 见 `model.ts` 里那个常量。 */
  speaker: string;
  /** 头像。**一定是一个可用值**：说话人没填就回退到这一条一言的默认头像。 */
  avatarUrl: string | null;
  /** 气泡在左还是在右。**由说话人的 `isSender` 推出来**，不是每条消息自己选的。 */
  align: "left" | "right";
  kind: "text" | "img";
  content: string;
};

/** 详情里的一段。 */
export type PublicLiveTextPart =
  | { kind: "markdown"; content: string }
  | { kind: "chat"; messages: PublicLiveTextMessage[] };

export type PublicLiveTextDetail = PublicLiveText & {
  parts: PublicLiveTextPart[];
  /** 详情末尾那张图。没有时是 `null`。 */
  tailImageUrl: string | null;
};

/* -------------------------------------------------------------------------- */
/* 读：前台                                                                     */
/* -------------------------------------------------------------------------- */

/** 一页最多几条。与契约层的分页上限是同一个数 —— 见那个文件里的说明。 */
export const LIVE_TEXT_PAGE_MAX = 50;
const DEFAULT_PAGE_SIZE = 10;

/** 与 `LiveTextPage` 同一套游标，只是每一条带着它的详情。 */
export type LiveTextDetailPage = {
  items: PublicLiveTextDetail[];
  nextCursor: string | null;
};

export type LiveTextPage = {
  items: PublicLiveText[];
  /**
   * 下一页的游标。`null` 表示到底了。
   *
   * ⚠️ **它是一个不透明的字符串**，调用方只该原样带回来。
   * 内部结构（排到了哪一行）属于实现 —— 见下面那个编码函数。
   */
  nextCursor: string | null;
};

/**
 * 拿一页已发布的一言卡片。
 *
 * ── 排序与游标 ──────────────────────────────────────────────────────────
 * 按**发布时间倒序**，用 `id` 兜底。⚠️ 那个兜底不能省：同一秒发布的两条
 * 顺序不确定，而键集分页在不确定的排序上会**漏行或重复行**
 * （与 `lib/data/adapters.ts` 里文章那条同一条理由）。
 *
 * @param options.limit 一页几条。夹在 1 与 `LIVE_TEXT_PAGE_MAX` 之间。
 * @param options.cursor 上一页给的游标。
 */
export async function listPublishedLiveTexts(
  options: { limit?: number; cursor?: string | null } = {},
): Promise<LiveTextPage> {
  const limit = Math.min(
    Math.max(options.limit ?? DEFAULT_PAGE_SIZE, 1),
    LIVE_TEXT_PAGE_MAX,
  );

  const after = options.cursor ? decodeLiveTextCursor(options.cursor) : null;

  const rows = await db
    .select({
      id: liveTexts.id,
      content: liveTexts.content,
      publishedAt: liveTexts.publishedAt,
      source: liveTexts.source,
      author: liveTexts.author,
      authorAvatarUrl: liveTexts.authorAvatarUrl,
    })
    .from(liveTexts)
    .where(
      and(
        eq(liveTexts.status, "published" as LiveTextStatus),
        /*
          ⚠️ `isNotNull` 与 `eq(status)` 是**两个条件**，都要。
          一条状态是已发布、而 `published_at` 是空的记录（手工改库、或者更早的
          写入路径留下的）会让排序里出现一个 null，而它在键集分页下会让那一页
          少一条、且后面永远翻不到 —— 症状是「某一条一言在后台看得到、
          前台翻不到」，而那是最难从界面上看出来的一类。
        */
        isNotNull(liveTexts.publishedAt),
        after
          ? or(
              lt(liveTexts.publishedAt, new Date(after.publishedAt)),
              and(
                eq(liveTexts.publishedAt, new Date(after.publishedAt)),
                lt(liveTexts.id, after.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(liveTexts.publishedAt), desc(liveTexts.id))
    // 多取一条，用来判断「还有没有下一页」。比再跑一次 count 便宜得多。
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);

  return {
    items: page.map(toPublicLiveText),
    nextCursor:
      rows.length > limit && last?.publishedAt
        ? encodeLiveTextCursor({
            publishedAt: last.publishedAt.toISOString(),
            id: last.id,
          })
        : null,
  };
}

export async function listRecentPublishedQuotes(limit: number) {
  return db
    .select({ content: liveTexts.content, source: liveTexts.source })
    .from(liveTexts)
    .where(and(eq(liveTexts.status, "published"), isNotNull(liveTexts.publishedAt)))
    .orderBy(desc(liveTexts.publishedAt))
    .limit(limit);
}

/**
 * 随便取一条已发布的。
 *
 * ── 它是干什么的 ────────────────────────────────────────────────────────
 * 前台那个挂件首屏要显示**一条**，而参考实现取的是随机的一条
 * （`data[Math.floor(Math.random() * data.length)]`）。这是它仅有的取数逻辑，
 * 所以这一条是功能性的，不是锦上添花：没有它，挂件只能永远显示最新那一条。
 *
 * ⚠️ **没有已发布的一言时返回 `null`**，而不是抛错 —— 「站主还没写」是一个正常
 * 状态，挂件那边应当安静地不显示任何东西（与参考实现「找不到占位元素就退出」
 * 同一种态度）。
 *
 * ── 两处与参考实现不同的地方 ──────────────────────────────────────────────
 * **1. 缓存。** 它每次加载都发一次带 `?ts=` 的请求，所以每次刷新都换一条。我们的
 * 这一条是服务端取的，**取回来之后会不会变，取决于调用它的那一页怎么缓存** ——
 * 这件事由前台那一侧定（见 `co-work.md` 里「缓存不是禁区，但用哪一套必须说得清」）。
 * 数据侧只承诺「这一次调用给的是一条随机的」。
 *
 * **2. 代价。** `order by random()` 要扫全表。一言这张表是站主手写的短文本，
 * 量小，所以这个代价可以接受；**但若将来它涨到几万条，这里要换成
 * 「先 `count` 再 `offset` 随机数」**——两者都是 O(n)，而这条写在这里是为了让
 * 下一个看到它变慢的人知道该改哪里。
 */
export async function pickRandomLiveText(): Promise<PublicLiveText | null> {
  const [row] = await db
    .select({
      id: liveTexts.id,
      content: liveTexts.content,
      publishedAt: liveTexts.publishedAt,
      source: liveTexts.source,
      author: liveTexts.author,
      authorAvatarUrl: liveTexts.authorAvatarUrl,
    })
    .from(liveTexts)
    // ⚠️ 与 `listPublishedLiveTexts()` 是同一对条件，都要 —— 理由见那边。
    .where(
      and(
        eq(liveTexts.status, "published" as LiveTextStatus),
        isNotNull(liveTexts.publishedAt),
      ),
    )
    .orderBy(sql`random()`)
    .limit(1);

  return row ? toPublicLiveText(row) : null;
}

/**
 * 取一条一言的**详情**。
 *
 * ⚠️ **一次取完三张表，不是逐段去查。** 段落与消息各一条查询，然后在内存里按
 * `part_id` 拼起来 —— 一段查一次是 N+1，而一条一言的段落数正是站长最容易
 * 越加越多的东西。
 *
 * ⚠️ 未发布的返回 `null`（而不是一条标了「草稿」的记录）—— 前台拿不到草稿，
 * 这一条与 `listPublishedLiveTexts()` 是同一个判据。
 */
export async function getLiveTextDetail(
  id: string,
): Promise<PublicLiveTextDetail | null> {
  const [row] = await db
    .select()
    .from(liveTexts)
    .where(
      and(eq(liveTexts.id, id), eq(liveTexts.status, "published" as LiveTextStatus)),
    )
    .limit(1);

  if (!row) return null;

  const [detail] = await assembleDetails([row]);

  return detail ?? null;
}

/**
 * 拿一页已发布的一言的**详情**。
 *
 * ⚠️ **它与 `listPublishedLiveTexts()` 是两条不同的取数，不是同一个函数加开关。**
 * 卡片那条只读一张表；这一条要带上三张子表，成本高得多。前台正常翻页用的是卡片
 * 那条，点开某一条时再调 `getLiveTextDetail()` —— 这一条是给**枚举**用的
 * （导出、插件、将来的全文索引），所以它按页来，与卡片那条共用同一套游标。
 */
export async function listPublishedLiveTextDetails(
  options: { limit?: number; cursor?: string | null } = {},
): Promise<LiveTextDetailPage> {
  const page = await listPublishedLiveTexts(options);

  if (page.items.length === 0) return { items: [], nextCursor: null };

  /*
    再取一次整行。⚠️ 不复用卡片那几条记录：卡片是**裁剪过的形状**，而详情要
    `default_avatar_url`（消息头像的兜底值）等不在卡片上的列。
  */
  const rows = await db
    .select()
    .from(liveTexts)
    .where(
      inArray(
        liveTexts.id,
        page.items.map((item) => item.id),
      ),
    );

  const rowById = new Map(rows.map((row) => [row.id, row]));

  // ⚠️ 按卡片那一页的顺序还原。不还原的话，详情这一页的次序取决于上面这条
  // `inArray` 的返回顺序，而那是没有保证的 —— 表现是「每次刷新顺序都不一样」。
  const ordered = page.items
    .map((item) => rowById.get(item.id))
    .filter((row): row is LiveText => row !== undefined);

  return { items: await assembleDetails(ordered), nextCursor: page.nextCursor };
}

/**
 * 一批一言 → 它们的详情。
 *
 * ⚠️ **一批一次取完，不是每条查一遍。** 三张子表各一条查询，然后在内存里按
 * `text_id` / `part_id` 归组 —— 逐条查的写法在列表上就是 N+1，而「某天列表突然
 * 变慢」没人会想到是这里。
 *
 * 📌 **单条取详情也走这里**（传一个元素的数组），两者只有一处实现 ——
 * 两个「谁说话」的映射规则各写一遍，迟早有一边会漏掉那个空名字的兜底。
 */
async function assembleDetails(
  rows: readonly LiveText[],
): Promise<PublicLiveTextDetail[]> {
  if (rows.length === 0) return [];

  const ids = rows.map((row) => row.id);

  const [parts, speakers] = await Promise.all([
    db
      .select()
      .from(liveTextParts)
      .where(inArray(liveTextParts.textId, ids))
      .orderBy(asc(liveTextParts.sortOrder), asc(liveTextParts.createdAt)),
    db
      .select()
      .from(liveTextSpeakers)
      .where(inArray(liveTextSpeakers.textId, ids))
      .orderBy(asc(liveTextSpeakers.sortOrder)),
  ]);

  const speakerById = new Map(speakers.map((speaker) => [speaker.id, speaker]));

  const chatPartIds = parts
    .filter((part) => part.kind === "chat")
    .map((part) => part.id);

  const messages =
    chatPartIds.length === 0
      ? []
      : await db
          .select()
          .from(liveTextMessages)
          .where(inArray(liveTextMessages.partId, chatPartIds))
          .orderBy(asc(liveTextMessages.sortOrder), asc(liveTextMessages.createdAt));

  const messagesByPart = new Map<string, typeof messages>();

  for (const message of messages) {
    const bucket = messagesByPart.get(message.partId) ?? [];
    bucket.push(message);
    messagesByPart.set(message.partId, bucket);
  }

  const partsByText = new Map<string, typeof parts>();

  for (const part of parts) {
    const bucket = partsByText.get(part.textId) ?? [];
    bucket.push(part);
    partsByText.set(part.textId, bucket);
  }

  return rows.map((row) => ({
    ...toPublicLiveText(row),
    tailImageUrl: row.tailImageUrl,
    parts: (partsByText.get(row.id) ?? []).map(
      (part): PublicLiveTextPart => {
        if (part.kind === "markdown") {
          /*
            前台这条路径交出去的一律是 Markdown（库里可能是 Lexical state）。
            后台那条读的是原始值 —— 编辑器要能拿回作者写的公式与剧透，投影成
            Markdown 就拍平了。
          */
          return {
            kind: "markdown",
            content: bodyToMarkdown(part.content, part.contentFormat),
          };
        }

        return {
          kind: "chat",
          messages: (messagesByPart.get(part.id) ?? []).map(
            (message): PublicLiveTextMessage => {
              const speaker = message.speakerId
                ? speakerById.get(message.speakerId)
                : undefined;

              return {
                id: message.id,
                /*
                  ⚠️ **两个回退都在这里做完，前台不必再判一次。**
                  前台那一侧拿到的 `speaker` 与 `avatarUrl` 都是可以直接渲染的值 ——
                  让前台去判「空串要显示成什么」，等于把同一套规则抄到每一个渲染处，
                  而漏掉一处就有一条气泡上顶着一个空名字。
                */
                speaker: speaker?.name?.trim() || LIVE_TEXT_ANONYMOUS_NAME,
                avatarUrl: speaker?.avatarUrl?.trim() || row.defaultAvatarUrl,
                align: speaker?.isSender ? "right" : "left",
                kind: message.kind === "img" ? "img" : "text",
                content: message.content,
              };
            },
          ),
        };
      },
    ),
  }));
}

/* -------------------------------------------------------------------------- */
/* 游标                                                                        */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 不透明（base64url），与 `lib/data/adapters.ts` 那条同一个做法：
  调用方只承诺「把这个字符串原样带回来」，而它的内部结构（排到了哪一行）
  属于实现 —— 换一种排序方式不该是一次破坏性变更。
*/

function encodeLiveTextCursor(payload: {
  publishedAt: string;
  id: string;
}): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeLiveTextCursor(
  cursor: string,
): { publishedAt: string; id: string } | null {
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as Record<string, unknown>;

    if (typeof parsed.publishedAt !== "string" || typeof parsed.id !== "string") {
      return null;
    }

    return { publishedAt: parsed.publishedAt, id: parsed.id };
  } catch {
    /*
      ⚠️ 解不开就当作「没有游标」（从头开始），而不是抛。
      游标是我们发出去、由客户端原样带回来的，它坏掉的原因多半是有人手工改了一个
      URL 参数 —— 那种输入不值得让整页 500。从头开始是个安全的降级。
      （与 `lib/data/adapters.ts` 的 `decodeCursor` 同一条。）
    */
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* 后台                                                                        */
/* -------------------------------------------------------------------------- */

/** 后台看到的一条 —— **含草稿**。 */
export type AdminLiveText = LiveText;

/**
 * 后台的列表 —— 全部状态。
 *
 * ⚠️ 与 `listPublishedLiveTexts()` 是两条不同的查询，不是同一个函数加参数。
 * 前台那一条的 `where` 里钉着「已发布 + 有日期」，合成一个函数会让
 * 「这一侧忘了传那个开关」变成一次泄漏。
 */
export async function listLiveTextsForAdmin(): Promise<AdminLiveText[]> {
  return db
    .select()
    .from(liveTexts)
    .orderBy(desc(liveTexts.publishedAt), desc(liveTexts.createdAt));
}

export type LiveTextDetailForAdmin = {
  text: AdminLiveText;
  /** 段落。⚠️ `chat` 段在这里带着它的消息，好让编辑器一次拿到全部。 */
  parts: Array<{
    id: string;
    kind: LiveTextPartKind;
    content: string;
    messages: Array<{
      id: string;
      speakerId: string | null;
      kind: "text" | "img";
      content: string;
    }>;
  }>;
  speakers: Array<{
    id: string;
    name: string;
    avatarUrl: string | null;
    isSender: boolean;
  }>;
};

/** 后台编辑器要的那一份。**含草稿**，且带上全部段落与对话人。 */
export async function getLiveTextForAdmin(
  id: string,
): Promise<LiveTextDetailForAdmin | null> {
  const [text] = await db
    .select()
    .from(liveTexts)
    .where(eq(liveTexts.id, id))
    .limit(1);

  if (!text) return null;

  const [parts, speakers] = await Promise.all([
    db
      .select()
      .from(liveTextParts)
      .where(eq(liveTextParts.textId, id))
      .orderBy(asc(liveTextParts.sortOrder), asc(liveTextParts.createdAt)),
    db
      .select()
      .from(liveTextSpeakers)
      .where(eq(liveTextSpeakers.textId, id))
      .orderBy(asc(liveTextSpeakers.sortOrder)),
  ]);

  const messages =
    parts.length === 0
      ? []
      : await db
          .select()
          .from(liveTextMessages)
          .where(
            inArray(
              liveTextMessages.partId,
              parts.map((part) => part.id),
            ),
          )
          .orderBy(asc(liveTextMessages.sortOrder), asc(liveTextMessages.createdAt));

  return {
    text,
    parts: parts.map((part) => ({
      id: part.id,
      kind: part.kind,
      content: part.content,
      messages: messages
        .filter((message) => message.partId === part.id)
        .map((message) => ({
          id: message.id,
          speakerId: message.speakerId,
          kind: message.kind === "img" ? "img" : "text",
          content: message.content,
        })),
    })),
    speakers: speakers.map((speaker) => ({
      id: speaker.id,
      name: speaker.name,
      avatarUrl: speaker.avatarUrl,
      isSender: speaker.isSender,
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* 写：结构校验与业务判定                                                        */
/* -------------------------------------------------------------------------- */

export type LiveTextWriteResult<T> =
  | { ok: true; value: T }
  /** 字段级的问题，直接渲染在表单上。键是字段路径，如 `parts.0.content`。 */
  | { ok: false; problems: Record<string, string> };

/**
 * 一条一言的输入，**只做结构判断，不做业务判断**。
 *
 * 📌 分工与 `lib/linker/service.ts` 那一处相同：**这一层保证「拿到的是一组字符串
 * 与数字」**（Server Action 的入参来自网络，什么都可能是），`./rules.ts` 那边保证
 * **「这组值能不能收」**。
 */
const liveTextInputSchema = z.object({
  content: z.string(),
  /*
    新建默认发布（见 `live-text-editor.tsx` 的 `EMPTY_DRAFT`）。数据库列的默认值仍是
    draft：本层管的是「调用方没传 status 时按什么处理」，与建表默认不是同一个问题。
  */
  status: z.enum(LIVE_TEXT_STATUSES).optional().default("published"),
  source: z.string().optional().default(""),
  author: z.string().optional().default(""),
  authorAvatarUrl: z.string().optional().default(""),
  defaultAvatarUrl: z.string().optional().default(""),
  tailImageUrl: z.string().optional().default(""),
  sortOrder: z.number().int().optional().default(0),
});

export type LiveTextInput = z.input<typeof liveTextInputSchema>;
export type ParsedLiveTextInput = z.output<typeof liveTextInputSchema>;

/**
 * 逐条给出「这条输入哪里不对」，**一次给全**。
 *
 * 一次给全而不是遇到第一个错就返回：一个填了五行表单的人，不该被要求提交五次。
 */
export function validateLiveTextInput(
  input: ParsedLiveTextInput,
): Record<string, string> {
  const problems: Record<string, string> = {};

  const contentProblem = checkLiveTextContent(input.content);
  if (contentProblem) problems.content = contentProblem;

  const sourceProblem = checkLiveTextLabel(input.source, "出处");
  if (sourceProblem) problems.source = sourceProblem;

  const authorProblem = checkLiveTextLabel(input.author, "作者");
  if (authorProblem) problems.author = authorProblem;

  const authorAvatarProblem = checkOptionalLiveTextImageUrl(
    input.authorAvatarUrl,
    "作者头像地址",
  );
  if (authorAvatarProblem) problems.authorAvatarUrl = authorAvatarProblem;

  const defaultAvatarProblem = checkOptionalLiveTextImageUrl(
    input.defaultAvatarUrl,
    "默认头像地址",
  );
  if (defaultAvatarProblem) problems.defaultAvatarUrl = defaultAvatarProblem;

  const tailImageProblem = checkOptionalLiveTextImageUrl(
    input.tailImageUrl,
    "尾部图片地址",
  );
  if (tailImageProblem) problems.tailImageUrl = tailImageProblem;

  return problems;
}

/**
 * 把任意输入过一遍结构校验，再逐条给业务上的问题。
 *
 * ⚠️ **写路径一律从这里进。** 三个写函数收的都是 `unknown` 而不是已经定好型的对象
 * —— 那样「有没有过闸」就不取决于谁记得调一次校验，而是**结构上做不到绕过**。
 */
export function parseLiveTextInput(
  raw: unknown,
): LiveTextWriteResult<ParsedLiveTextInput> {
  const parsed = liveTextInputSchema.safeParse(raw);

  if (!parsed.success) {
    const problems: Record<string, string> = {};

    for (const issue of parsed.error.issues) {
      // 字段名放进键里，好让表单把这句话渲染在那一个输入框下面。
      const key = issue.path.join(".") || "_";
      problems[key] ??= "这一项填的内容系统读不懂。";
    }

    return { ok: false, problems };
  }

  const problems = validateLiveTextInput(parsed.data);
  if (Object.keys(problems).length > 0) return { ok: false, problems };

  return { ok: true, value: parsed.data };
}

/* -------------------------------------------------------------------------- */
/* 写：一言                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 发布状态怎么落到 `published_at` 上。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 两条规则，都是为了避免「状态说已发布、前台什么都没有」
 * ══════════════════════════════════════════════════════════════════════════
 * 读路径（`listPublishedLiveTexts()`）的 `where` 里钉着 `status = 'published'`
 * **与** `published_at is not null` 两条。所以写入这一侧必须保证「已发布 ⇔ 有日期」，
 * 否则一条已发布而无日期的记录会在键集分页里**让那一页少一条、且后面永远翻不到**，
 * 而症状是「后台看得到、前台翻不到」。
 *
 *   - **发布时**：`published_at` 是空就填当下；已经有值就**保留原来的**。
 *   - **转回草稿时**：**不动它**。
 *
 * 📌 第二条是刻意的。`published_at` 记的是「这条一言是什么时候说的」，那属于内容
 * 本身。改一个错字再发一次不该把它顶到最前面，而那正是「取消发布再发布」在
 * 「每次都刷新日期」那一版里的表现。
 *
 * ⚠️ **新建与修改是两个函数，不能共用「保留原值」那一版。** 保留原值要写成
 * `coalesce(列, now())`，而 `INSERT` 的 `values` 里引用不到目标表的列 ——
 * Postgres 会报 `invalid reference to FROM-clause entry`。这一处是探针抓到的：
 * 只跑修改那条路径时它完全正常，只有新建一条「直接发布」的才会炸。
 */

/** 新建时用：没有旧值可留，发布就是此刻。 */
function insertPublishingPatch(status: LiveTextStatus) {
  return {
    status,
    publishedAt: status === "published" ? new Date() : null,
  };
}

/** 改已有的那一条时用：已经有日期就保留它。 */
function updatePublishingPatch(status: LiveTextStatus) {
  return status === "published"
    ? {
        status,
        publishedAt: sql`coalesce(${liveTexts.publishedAt}, now())`,
      }
    : { status };
}

/** 空串与 `null` 是两件事 —— 库里那几列的可空意味着「没填」，不是「填了空」。 */
function emptyToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** 新建一条一言。⚠️ 详情（段落与对话人）不在这里 —— 见 `saveLiveTextDetail()`。 */
export async function createLiveText(
  raw: unknown,
): Promise<LiveTextWriteResult<LiveText>> {
  const parsed = parseLiveTextInput(raw);
  if (!parsed.ok) return parsed;

  const input = parsed.value;

  const [row] = await db
    .insert(liveTexts)
    .values({
      content: input.content.trim(),
      ...insertPublishingPatch(input.status),
      source: emptyToNull(input.source),
      author: emptyToNull(input.author),
      authorAvatarUrl: emptyToNull(input.authorAvatarUrl),
      defaultAvatarUrl: emptyToNull(input.defaultAvatarUrl),
      tailImageUrl: emptyToNull(input.tailImageUrl),
      sortOrder: input.sortOrder,
    })
    .returning();

  return { ok: true, value: row };
}

/** 改一条一言的基本字段。⚠️ 不碰段落与对话人 —— 那是 `saveLiveTextDetail()`。 */
export async function updateLiveText(
  id: string,
  raw: unknown,
): Promise<LiveTextWriteResult<LiveText>> {
  const parsed = parseLiveTextInput(raw);
  if (!parsed.ok) return parsed;

  const input = parsed.value;

  const [row] = await db
    .update(liveTexts)
    .set({
      content: input.content.trim(),
      ...updatePublishingPatch(input.status),
      source: emptyToNull(input.source),
      author: emptyToNull(input.author),
      authorAvatarUrl: emptyToNull(input.authorAvatarUrl),
      defaultAvatarUrl: emptyToNull(input.defaultAvatarUrl),
      tailImageUrl: emptyToNull(input.tailImageUrl),
      sortOrder: input.sortOrder,
      updatedAt: new Date(),
    })
    .where(eq(liveTexts.id, id))
    .returning();

  if (!row) return { ok: false, problems: { _: "这一条一言已经不在了。" } };

  return { ok: true, value: row };
}

/**
 * 批量改发布状态。返回真正改到的条数。
 *
 * ⚠️ **一次 `inArray` 而不是循环。** 循环的写法在条数多的时候是 N 次往返，而更
 * 麻烦的是它**不是原子的**：中途失败会留下一半发布、一半还是草稿的状态，而界面上
 * 看到的是「改了一半」。
 */
export async function setLiveTextStatus(
  ids: readonly string[],
  status: LiveTextStatus,
): Promise<number> {
  if (ids.length === 0) return 0;

  const updated = await db
    .update(liveTexts)
    .set({ ...updatePublishingPatch(status), updatedAt: new Date() })
    .where(inArray(liveTexts.id, [...ids]))
    .returning({ id: liveTexts.id });

  return updated.length;
}

/**
 * 批量删除。
 *
 * 📌 段落、对话人与消息都不必手动删 —— 三条外键上都是 `on delete cascade`
 * （见迁移 `0041`）。手写删除顺序反而会多出三个可能忘掉的地方。
 */
export async function deleteLiveTexts(ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;

  const deleted = await db
    .delete(liveTexts)
    .where(inArray(liveTexts.id, [...ids]))
    .returning({ id: liveTexts.id });

  return deleted.length;
}

/** 单条删除。内部走批量那条路，两者只有一处实现。 */
export async function deleteLiveText(id: string): Promise<boolean> {
  return (await deleteLiveTexts([id])) > 0;
}

/* -------------------------------------------------------------------------- */
/* 写：详情（段落 · 对话人 · 消息）                                              */
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 详情是**整体替换**，不是逐段增删改
  ══════════════════════════════════════════════════════════════════════════
  编辑器持有的是整份详情（它本来就在一个表单里），提交上来的也是整份。所以保存的
  语义是「删掉这一条一言现有的段落与对话人，按提交上来的重建」—— 一次事务，要么
  整份换掉、要么一个字都不动。

  逐段比对的那一版要回答「这一段是改了还是删了重加」「顺序变了算不算改」，而那些
  答案都会影响行 id，进而影响任何指向行的东西。整体替换把这些问题一次消掉。

  📌 **消息靠「对话人键」指回来，不靠库里的 id。** 编辑器里的对话人可能还没落库
  （刚加的一行），所以它给每个对话人一个 `key`，消息引那个键。服务端按提交顺序
  插入对话人、记下键到新 id 的映射，再把消息挂上去。
*/

const speakerInputSchema = z.object({
  /** 编辑器给的临时键，只在这一次提交里有效。 */
  key: z.string(),
  name: z.string().optional().default(""),
  avatarUrl: z.string().optional().default(""),
  isSender: z.boolean().optional().default(false),
});

const messageInputSchema = z.object({
  /** 指向某一个对话人的 `key`。**可以为空** —— 那条消息没有说话人。 */
  speakerKey: z.string().nullable().optional().default(null),
  kind: z.enum(LIVE_TEXT_MESSAGE_KINDS).optional().default("text"),
  content: z.string().optional().default(""),
});

const partInputSchema = z.object({
  kind: z.enum(LIVE_TEXT_PART_KINDS).optional().default("markdown"),
  content: z.string().optional().default(""),
  messages: z.array(messageInputSchema).optional().default([]),
});

const detailInputSchema = z.object({
  speakers: z.array(speakerInputSchema).optional().default([]),
  parts: z.array(partInputSchema).optional().default([]),
});

export type LiveTextDetailInput = z.input<typeof detailInputSchema>;
type ParsedDetailInput = z.output<typeof detailInputSchema>;

type NormalizedSpeaker = {
  key: string;
  name: string;
  avatarUrl: string | null;
  isSender: boolean;
};

type NormalizedMessage = {
  speakerKey: string | null;
  kind: LiveTextMessageKind;
  content: string;
};

type NormalizedPart = {
  kind: LiveTextPartKind;
  content: string;
  messages: NormalizedMessage[];
};

type NormalizedDetail = {
  speakers: NormalizedSpeaker[];
  parts: NormalizedPart[];
};

/** 一条消息会不会被丢掉 —— 空内容的消息是编辑器里刚点开、还没填的一行。 */
function messageIsBlank(message: ParsedDetailInput["parts"][number]["messages"][number]) {
  return message.content.trim() === "";
}

/**
 * 逐条给「这份详情哪里不对」。
 *
 * ⚠️ **跑在归一化之前，用的是提交上来的原始下标。** 归一化会把空行丢掉，下标跟着
 * 变 —— 那样报出来的「第 2 段有问题」指的会是站主界面上第 3 行。
 *
 * 📌 会被丢掉的行**不参与判定**（一个空的图片消息不该因为「地址为空」被拦下，
 * 它本来就不会被写进去）。
 *
 * ⚠️ 已知的一处不精确：**没有被任何消息引用的对话人，它的名字与头像仍然会被判**。
 * 那一行在保存时会被丢掉，所以理论上不该因为它拦下整份提交。代价是「站主在一行
 * 没人用的对话人里填了超长名字 → 保存被拒」—— 这个代价比「漏判一个真的会落库的
 * 名字」小，因为后者会让库里的值与界面上的上限对不上。
 */
function validateDetailInput(input: ParsedDetailInput): Record<string, string> {
  const problems: Record<string, string> = {};

  const keys = new Set<string>();

  input.speakers.forEach((speaker, index) => {
    if (keys.has(speaker.key)) {
      problems[`speakers.${index}.key`] = "两个对话人用了同一个标识。";
    }

    keys.add(speaker.key);

    const nameProblem = checkLiveTextSpeakerName(speaker.name);
    if (nameProblem) problems[`speakers.${index}.name`] = nameProblem;

    const avatarProblem = checkOptionalLiveTextImageUrl(
      speaker.avatarUrl,
      "对话人头像地址",
    );
    if (avatarProblem) problems[`speakers.${index}.avatarUrl`] = avatarProblem;
  });

  input.parts.forEach((part, partIndex) => {
    if (part.kind === "markdown") {
      const contentProblem = checkLiveTextPartContent(part.content);
      if (contentProblem) problems[`parts.${partIndex}.content`] = contentProblem;
      return;
    }

    part.messages.forEach((message, messageIndex) => {
      // 空行会被丢掉，不判它。
      if (messageIsBlank(message)) return;

      const key = `parts.${partIndex}.messages.${messageIndex}.content`;

      const contentProblem = checkLiveTextMessageContent(
        message.kind,
        message.content,
      );
      if (contentProblem) problems[key] = contentProblem;

      /*
        ⚠️ 指向一个不存在的对话人**要报出来**，不能默默改成「没有说话人」。
        那是一次静默的数据改写：站主删掉一个对话人之后，引用它的消息会一并不见了
        说话人，而界面上没有任何地方说这件事发生过。
      */
      if (message.speakerKey !== null && !keys.has(message.speakerKey)) {
        problems[`parts.${partIndex}.messages.${messageIndex}.speakerKey`] =
          "这条消息指向的对话人已经不在这一条一言里了。";
      }
    });
  });

  return problems;
}

/**
 * 把提交上来的详情过一遍闸，并**丢掉空行**。
 *
 * 丢掉的是三类：内容为空的正文段 · 一条消息都不剩的对话段 · 没有被任何消息引用的
 * 对话人。📌 它们都是编辑器里的中间状态（刚点开的一行、刚加还没接上的对话人），
 * 而不是站主想存下来的东西 —— 让它们落库会让下一次打开编辑器时多出几行空白。
 */
export function parseLiveTextDetailInput(
  raw: unknown,
): LiveTextWriteResult<NormalizedDetail> {
  const parsed = detailInputSchema.safeParse(raw);

  if (!parsed.success) {
    const problems: Record<string, string> = {};

    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".") || "_";
      problems[key] ??= "这一项填的内容系统读不懂。";
    }

    return { ok: false, problems };
  }

  const problems = validateDetailInput(parsed.data);
  if (Object.keys(problems).length > 0) return { ok: false, problems };

  const parts: NormalizedPart[] = [];

  for (const part of parsed.data.parts) {
    if (part.kind === "markdown") {
      if (part.content.trim() === "") continue;

      parts.push({ kind: "markdown", content: part.content, messages: [] });
      continue;
    }

    const messages = part.messages
      .filter((message) => !messageIsBlank(message))
      .map(
        (message): NormalizedMessage => ({
          speakerKey: message.speakerKey,
          kind: message.kind,
          content: message.content,
        }),
      );

    if (messages.length === 0) continue;

    parts.push({ kind: "chat", content: part.content, messages });
  }

  const referenced = new Set(
    parts
      .flatMap((part) => part.messages)
      .map((message) => message.speakerKey)
      .filter((key): key is string => key !== null),
  );

  return {
    ok: true,
    value: {
      /*
        ⚠️ 对话人**按提交顺序保留**，删掉的只是没被引用的那些。
        顺序决定「谁先说话」之外的另一样东西：后台编辑器里的排列顺序，而那正是
        站主排出来的。用提交顺序而不是重新排序，是为了让保存之后再打开时，
        排列与他刚才看到的一致。
      */
      speakers: parsed.data.speakers
        .filter((speaker) => referenced.has(speaker.key))
        .map(
          (speaker): NormalizedSpeaker => ({
            key: speaker.key,
            name: speaker.name.trim(),
            avatarUrl: emptyToNull(speaker.avatarUrl),
            isSender: speaker.isSender,
          }),
        ),
      parts,
    },
  };
}

export type LiveTextDetailCounts = {
  parts: number;
  speakers: number;
  messages: number;
};

/**
 * 保存一条一言的详情 —— **整体替换**（见上面那段说明）。
 *
 * ⚠️ **整个过程在一个事务里。** 先删后插的写法一旦中途失败，库里会留下一条
 * 「段落全没了、对话人也全没了」的一言，而它在后台看起来与「还没写详情」一模一样
 * —— 站主不会发现自己的详情丢了，直到前台有访客点开。
 */
export async function saveLiveTextDetail(
  id: string,
  raw: unknown,
): Promise<LiveTextWriteResult<LiveTextDetailCounts>> {
  const parsed = parseLiveTextDetailInput(raw);
  if (!parsed.ok) return parsed;

  const detail = parsed.value;

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: liveTexts.id })
      .from(liveTexts)
      .where(eq(liveTexts.id, id))
      .limit(1);

    if (!existing) {
      return { ok: false, problems: { _: "这一条一言已经不在了。" } };
    }

    /*
      删的是段落与对话人。消息跟着段落走（外键上 `on delete cascade`），
      所以这里不必单独删它 —— 少一个会忘记的地方。
    */
    await tx.delete(liveTextParts).where(eq(liveTextParts.textId, id));
    await tx.delete(liveTextSpeakers).where(eq(liveTextSpeakers.textId, id));

    /*
      ⚠️ **对话人逐条插入，不用一条 `values([...])` 拿 `returning()`。**
      批量插入的返回顺序在 Postgres 上确实与提交的值列表一致，但那是**没有写进
      保证的约定**。这里一旦错位，站主看到的是「几个对话人的名字互相换了」——
      一条不会报错、也看不出是错的错误。对话人最多几个，逐条插入的代价是几次往返。
    */
    const speakerIdByKey = new Map<string, string>();

    for (const [index, speaker] of detail.speakers.entries()) {
      const [row] = await tx
        .insert(liveTextSpeakers)
        .values({
          textId: id,
          name: speaker.name,
          avatarUrl: speaker.avatarUrl,
          isSender: speaker.isSender,
          sortOrder: index,
        })
        .returning({ id: liveTextSpeakers.id });

      if (row) speakerIdByKey.set(speaker.key, row.id);
    }

    let messageCount = 0;

    for (const [index, part] of detail.parts.entries()) {
      const [row] = await tx
        .insert(liveTextParts)
        .values({
          textId: id,
          kind: part.kind,
          content: part.content,
          /*
            ⚠️ `part.kind` 说的是**这一段是哪种东西**（正文段 / 对话段），
            不是它的存储格式 —— 两个是不同的事，这里不能把它当成格式用。

            · `markdown` 段的正文由富文本编辑器产出，是 Lexical state。
            · `chat` 段的内容是空串（发言在另一张表里）。空串是合法的 Markdown，
              标 `markdown` 比标 `lexical` 诚实 —— 后者是在说「这是一份 Lexical
              文档」，而它并不是。
          */
          contentFormat:
            part.kind === "markdown" ? ("lexical" as const) : ("markdown" as const),
          sortOrder: index,
        })
        .returning({ id: liveTextParts.id });

      if (!row) continue;

      if (part.messages.length === 0) continue;

      await tx.insert(liveTextMessages).values(
        part.messages.map((message, messageIndex) => ({
          partId: row.id,
          speakerId: message.speakerKey
            ? (speakerIdByKey.get(message.speakerKey) ?? null)
            : null,
          kind: message.kind,
          content: message.content,
          sortOrder: messageIndex,
        })),
      );

      messageCount += part.messages.length;
    }

    // 详情也是这一条一言的内容 —— 改完之后「最后改动时间」应当跟着动。
    await tx
      .update(liveTexts)
      .set({ updatedAt: new Date() })
      .where(eq(liveTexts.id, id));

    return {
      ok: true,
      value: {
        parts: detail.parts.length,
        speakers: detail.speakers.length,
        messages: messageCount,
      },
    };
  });
}

/* -------------------------------------------------------------------------- */
/* 内部                                                                        */
/* -------------------------------------------------------------------------- */

function toPublicLiveText(row: {
  id: string;
  content: string;
  publishedAt: Date | null;
  source: string | null;
  author: string | null;
  authorAvatarUrl: string | null;
}): PublicLiveText {
  return {
    id: row.id,
    content: row.content,
    // ⚠️ 契约层与 RSC 边界上时间戳一律是 ISO 字符串（见 `contract.ts`）。
    publishedAt: row.publishedAt?.toISOString() ?? null,
    source: row.source,
    author: row.author,
    authorAvatarUrl: row.authorAvatarUrl,
  };
}

/* 批量操作（带不存在 id 校验，供动作层）                                       */

async function existingLiveTextIds(ids: readonly string[]): Promise<string[] | null> {
  const incoming = [...new Set(ids)];

  if (incoming.length === 0 || incoming.length !== ids.length) return null;

  const rows = await db
    .select({ id: liveTexts.id })
    .from(liveTexts)
    .where(inArray(liveTexts.id, incoming));

  if (rows.length !== incoming.length) return null;

  return incoming;
}

/**
 * 批量发布 / 撤回（子集语义：传哪几条就改哪几条）。
 *
 * 与 `setLiveTextStatus` 的差别只在失败形状：本函数校验 id 存在性并返回统一
 * 结果，供动作层直接转成 ActionResult；底层仍是同一条批量更新。
 */
export async function setLiveTextsPublished(input: {
  ids: readonly string[];
  published: boolean;
}): Promise<ActionResult<{ updated: number }>> {
  const ids = await existingLiveTextIds(input.ids);

  if (ids === null) {
    return fail("VALIDATION", "批量操作至少选择一条记录，且 id 必须存在、不重复。");
  }

  const updated = await setLiveTextStatus(
    ids,
    input.published ? "published" : "draft",
  );

  return ok({ updated });
}

/** 批量删除（子集语义，带 id 存在性校验）。 */
export async function deleteLiveTextsChecked(input: {
  ids: readonly string[];
}): Promise<ActionResult<{ updated: number }>> {
  const ids = await existingLiveTextIds(input.ids);

  if (ids === null) {
    return fail("VALIDATION", "批量操作至少选择一条记录，且 id 必须存在、不重复。");
  }

  const updated = await deleteLiveTexts(ids);

  return ok({ updated });
}
