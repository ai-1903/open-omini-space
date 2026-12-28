import "server-only";

import { and, desc, eq, isNotNull, lt, or, sql } from "drizzle-orm";

import {
  bodyToMarkdown,
  bodyToMarkdownOrNull,
  bodyToPlainText,
} from "@/lib/lexical/project";

import { articleProtectionExists } from "@/lib/modules/commerce-core-seam";
import { db } from "@/lib/db";
import {
  articles,
  categories,
  essays,
  essayTopics,
  galleryPhotos,
  media,
  moments,
  tags,
  type GalleryPhoto,
  type Media,
} from "@/lib/db/schema";
import {
  listClients,
  type ClientSummary as IdentityClientSummary,
} from "@/lib/identity/console/clients";
import {
  listConsents,
  type ConsentSummary as IdentityConsentSummary,
} from "@/lib/identity/console/consents";
import {
  listProducts,
  type ProductSummary as IdentityProductSummary,
} from "@/lib/identity/console/products";
import {
  getFederation,
  type FederationConfig,
} from "@/lib/identity/federation";
import {
  getCommentRowForData,
  listCommentRowsForData,
} from "@/lib/services/comments";
import {
  listVisibleCategories,
  listVisibleLinks,
} from "@/lib/linker/service";
import {
  getLiveTextDetail,
  listPublishedLiveTextDetails,
  listPublishedLiveTexts,
} from "@/lib/live-text/service";
import {
  getPublishedPage,
  listPublishedPages,
  type PageDetail as PageServiceDetail,
  type PageSummary as PageServiceSummary,
} from "@/lib/services/pages";
import {
  listActiveMonumentEntries,
  type MonumentEntryView,
} from "@/lib/services/monument";
import {
  listMusicTracks,
  type MusicTrackView,
} from "@/lib/services/music";
import {
  getPublishedRomanceEntry,
  listPublishedRomanceEntries,
  type RomanceEntrySummary,
  type RomanceEntryView,
} from "@/lib/services/romance";
import {
  getPublishedTravelRecord,
  getPublishedTravelSummary,
  listPublishedTravelRecords,
  type TravelBoundArticle,
  type TravelBoundEssay,
  type TravelRecordView,
} from "@/lib/services/travel";
import { getUserById, listUsersForAdmin } from "@/lib/services/users";
import { essayPasswordVersion } from "@/lib/db/essay-password-version";
import { readEssayBody } from "./essay-read";
import { essayWindow, parseEssayCursor } from "./essay-pagination";
import { ESSAY_PAGE_MAX, type Query, type Visibility } from "./contract";

/*
  正文列对外**一律是 Markdown**，无论它在库里怎么存。投影本身由
  `lib/lexical/project.ts` 的 `bodyToMarkdown` 做，这里只负责在出口处调用它。

  ══════════════════════════════════════════════════════════════════════════
   为什么投影发生在这一层
  ══════════════════════════════════════════════════════════════════════════
  引入富文本之后，正文在库里可能是 Lexical state（一段 JSON）。而站内有一批
  消费方只知道「文本」是什么：搜索索引、页面描述、列表摘要、地址识别 ——
  它们走的是**契约**，不是服务层。

  投影放在这里，那些消费方就一行都不用改：契约交出来的仍然是一段 Markdown，
  前台也仍然是同一条渲染与消毒管线。**换掉正文的存储表示，不必同时换掉所有人
  的读取方式。**

  ⚠️ 反向不成立：Markdown 表达不了 Lexical 的全部节点，投影是**有损**的。
  所以它只出现在出口这一侧。后台编辑器走服务层、拿的是原始值，不经过这里 ——
  否则它一打开就把作者写的公式与剧透拍平成了文本。
*/

/**
 * 取数 —— **这个模块里唯一知道表结构的地方。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它只交出「可能多带了字段的对象」，裁剪不在这里
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 每一个 `list` / `get` 的返回值都必须过 `project.ts` 那一关 —— 那是**唯一**
 * 的裁剪点。所以这里**没有交付权**：写错了、多带了一列，也出不去。
 *
 * 这条是刻意的，见 `project.ts` 的文件头。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它对身份中心的表**一行 SQL 都没有**
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `identity_*` 只许在 `lib/identity/` 下被查询、`keyring_*` 只许在
 * `lib/keyring/` 下、`users` 只许在 `lib/services/users.ts` 与 `lib/auth/`
 * —— 这三条由 `pnpm check:identity` 强制，**它们是今天唯一真在生效的表级边界**。
 *
 * 所以那些集合将来接进来时，**取数留在各自的域里**，这里只 `import` 它们已有的
 * 函数。形状与 `src/lib/services/key-rotation.ts` 一致 —— 那个文件也是零 SQL，
 * 只把两个域的计数加起来。
 *
 * 📌 判据：**这个文件里出现的表名，都必须是「没有专门归属」的表。**
 */

/** 一页物理数据。⚠️ 还**没**裁剪过 —— 见文件头。 */
export type Fetched = {
  rows: object[];
  /** ⚠️ 不透明游标。调用方不该去解析它。 */
  nextCursor: string | null;
};

export type Adapter = {
  /**
   * 这一份取数读写了哪些数据库表。
   *
   * ⚠️ **写出来不是为了实现，是为了让 `pnpm check:data` 能对账** ——
   * 「有哪些表还没有归属的取数层」。与契约里的 `internal` 同一个用途：
   * 让一件本来只在人脑里的事变成可查的。
   */
  tables: readonly string[];
  list: (query: Query, visibility: Visibility) => Promise<Fetched>;
  get: (id: string, visibility: Visibility) => Promise<object | null>;
};

/* -------------------------------------------------------------------------- */
/* 游标                                                                        */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **游标分页，不是 offset。**（为什么不给 `offset` 与 `total`，见 `contract.ts`
  的 `Query.cursor` 那段。）

  这里用**键集分页**：游标记住「上一页最后一行排在哪」，下一页从那个位置往后取。
  它与 offset 的差别在数据变动时才看得出来 —— offset 会**跳行或重复**，
  而键集不会。

  游标是不透明的（base64url），因为它的内部结构（排序键是哪几列）属于实现 ——
  契约里只承诺「把这个字符串原样带回来」。
*/

function encodeCursor(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));

    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    /*
      ⚠️ 解不开就当作「没有游标」（从头开始），而不是抛。

      理由：游标是**不透明**的、由我们发出去、再由客户端原样带回来。它坏掉的原因
      多半是别人手工改了一个 URL 参数 —— 那种输入不值得让整页 500。
      从头开始是个安全的降级：调用方少看到一页旧数据，而不是看到一个报错页。
    */
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* 可见性 → 行级谓词                                                            */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **行级可见性写在 SQL 里，不写在页面里。**

  `services/articles.ts` 的文件头早就写着这一条：「The published/draft boundary
  is enforced here, in SQL, so a caller cannot accidentally expose a draft by
  forgetting a filter in a component.」

  这一层把它推广到所有集合：每个集合为每一档可见性给出一条谓词，
  **调用方没有「忘了过滤」这个选项**。
*/

/** 文章对外只看得见「已发布」，后台看全部。 */
function articleVisibility(visibility: Visibility) {
  if (visibility === "editor" || visibility === "system") return undefined;

  return and(eq(articles.status, "published"), isNotNull(articles.publishedAt));
}

/* -------------------------------------------------------------------------- */
/* 文章                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 取文章的物理行，**连同封面的地址**。
 *
 * ⚠️ 封面是一次 `leftJoin` 拿回来的，不是「先查文章、再按 id 查媒体」——
 * 后者在列表页就是 N+1。这也是为什么 `coverUrl` 能在契约里是一个**解析好的
 * 字符串**而不是一个外键：跨表这件事收在这一层，外面不需要知道。
 */
async function articleRows(
  query: Query,
  visibility: Visibility,
  withContent: boolean,
): Promise<Fetched> {
  const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);

  const cursor = query.cursor ? decodeCursor(query.cursor) : null;

  /*
    ⚠️ 排序是**两级**的：先置顶、再发布时间，最后用 `id` 兜底。

    少了最后那个 `id`，同一秒钟发布的两篇文章顺序就是**不确定的** ——
    而键集分页在顺序不确定的排序上会**漏行或重复行**（数据库每次给谁在前面都可能不同）。
    这是键集分页唯一真正的要求：**排序键必须唯一**。
  */
  const after = cursor
    ? (() => {
        const publishedAt =
          typeof cursor.publishedAt === "string"
            ? new Date(cursor.publishedAt)
            : null;
        const id = typeof cursor.id === "string" ? cursor.id : "";

        return or(
          lt(articles.publishedAt, publishedAt ?? new Date(0)),
          and(eq(articles.publishedAt, publishedAt ?? new Date(0)), lt(articles.id, id)),
        );
      })()
    : undefined;

  const rows = await db
    .select({
      // ⚠️ 这里刻意**多选**了几列（`status`、`createdAt` 那些）——
      // 它们出不去，`project()` 会把它们削掉。多选是安全的，漏选才是 bug。
      row: articles,
      protectedBody: articleProtectionExists(),
      coverUrl: media.url,
      coverMime: media.mimeType,
    })
    .from(articles)
    .leftJoin(media, eq(media.id, articles.coverMediaId))
    .where(and(articleVisibility(visibility), after))
    .orderBy(
      desc(articles.isPinned),
      desc(articles.publishedAt),
      desc(articles.id),
    )
    // 多取一条，用来判断「还有没有下一页」。比再跑一次 count 便宜得多。
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);

  return {
    rows: page.map(({ row, coverUrl, coverMime, protectedBody }) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      excerpt: row.excerpt,
      // ⚠️ 契约里是 ISO 字符串，不是 `Date` —— 见 `contract.ts` 的 `timestamp`。
      publishedAt: row.publishedAt?.toISOString() ?? null,
      isPinned: row.isPinned,
      // 判断在这里做完，外面拿到的是「是不是视频」——见契约里那段。
      cover: coverUrl ? { url: coverUrl, isVideo: (coverMime ?? "").startsWith("video/") } : null,
      updatedAt: row.updatedAt.toISOString(),
      /*
        ⚠️ 下面这些**列表契约里没有**，是详情才要的。多带是安全的（`project()` 会按
        契约削掉），漏带才是 bug —— 见 `project.ts` 的文件头。之所以一起带上而不是
        按 `withContent` 分开列：它们都是 `articles` 行上已有的普通列，跟着这一行一起
        出来不额外查表，省得两处列清单各漏一个。
      */
      viewCount: row.viewCount,
      ageRating: row.ageRating,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      watermark: row.watermark,
      license: row.license,
      mlDisclosure: row.mlDisclosure,
      mlDisclosureCustom: row.mlDisclosureCustom,
      customBanner: row.customBanner,
      ...(withContent
        ? {
            requiresEntitlement: protectedBody,
            content: protectedBody ? "" : bodyToMarkdown(row.content, row.contentFormat),
            /*
              ⚠️ 纯文本要**跟正文一起在这里投影**，不能让消费方自己去剥标记。

              剥标记需要知道正文是 Markdown 还是 Lexical，而那是存储的细节 ——
              契约的消费方拿不到那个信息，也不该知道。这里是全项目唯一知道表的
              形状、也唯一知道 `contentFormat` 的地方，所以它就该在这里做掉。
            */
            plainText: protectedBody ? "" : bodyToPlainText(row.content, row.contentFormat),
          }
        : {}),
    })),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor({
            publishedAt: last.row.publishedAt?.toISOString() ?? null,
            id: last.row.id,
          })
        : null,
  };
}

/* -------------------------------------------------------------------------- */
/* 随笔                                                                        */
/* -------------------------------------------------------------------------- */

// 未设密码的私密随笔对外不可见。已设密码时公开门头，正文由详情查询单独验权。
function essayVisibility(visibility: Visibility) {
  if (visibility === "editor" || visibility === "system") return undefined;

  return and(
    eq(essays.status, "published"),
    isNotNull(essays.publishedAt),
    or(eq(essays.isPrivate, false), isNotNull(essays.privatePasswordHash)),
  );
}

const essaySummaryColumns = {
  id: essays.id,
  slug: essays.slug,
  title: essays.title,
  publishedAt: essays.publishedAt,
  mood: essays.mood,
  weather: essays.weather,
  bookmark: essays.bookmark,
  recipient: essays.recipient,
  sender: essays.sender,
  isPrivate: essays.isPrivate,
  updatedAt: essays.updatedAt,
};

const essayTopicColumns = {
  topicId: essayTopics.id,
  topicName: essayTopics.name,
  topicSlug: essayTopics.slug,
};

// 搜索走 ESSAY 列表。私密行只返回公开信息，正文与摘要在 SQL 投影时隔离。
const essayIndexColumns = {
  content: sql<string>`case when ${essays.isPrivate} then '' else ${essays.content} end`,
  contentFormat: essays.contentFormat,
  excerpt: sql<string | null>`case when not ${essays.isPrivate} then ${essays.excerpt} end`,
  seoDescription: sql<string | null>`case when not ${essays.isPrivate} then ${essays.seoDescription} end`,
  seoTitle: essays.seoTitle,
  likeCount: essays.likeCount,
  viewCount: essays.viewCount,
};

async function essayRows(
  query: Query,
  visibility: Visibility,
  withContent: boolean,
): Promise<Fetched> {
  const limit = Math.min(Math.max(query.limit ?? 20, 1), ESSAY_PAGE_MAX);

  const cursor = parseEssayCursor(query.cursor);
  // 保留 PostgreSQL 微秒精度，避免同一毫秒内的记录被 Date 截断后跳过。
  const after = cursor
    ? sql`(${essays.publishedAt}, ${essays.id}) < (${cursor.publishedAt}::timestamptz, ${cursor.id}::uuid)`
    : undefined;

  /*
    ⚠️ 这里目前只认一种筛法：按专题的 slug。

    契约层的 `Filter` 说「按契约字段筛」，而 `topic` 是契约里的一等字段 —— 所以
    过滤条件从 `where` 一路走到这里，由这一层翻译成对 `essay_topics.slug` 的比较。
    外面（专题页）不需要知道它背后是一次 join。

    只支持这一种是刻意的：`Filter` 本身只到等值/范围为止，刻意不做万能查询构造器
    （见 `contract.ts` 那段）。要用到第二种筛法时在这里再加一条，而不是先写一个通用
    的翻译器 —— 那个翻译器会把这个文件变成一个小 ORM，而那正是这一层最可能失败的方式。
  */
  const topicFilter = query.where?.find(
    /*
      ⚠️ 这里必须写成**类型守卫**（`filter is …`），不能只写一个布尔表达式。

      `Filter` 是一个联合，其中 `isNull` / `isNotNull` 两档**没有** `value` 属性。
      只写谓词的话 TypeScript 不会收窄 `find` 的返回类型，下面读 `.value` 就是
      「可能不存在的属性」—— 而那不是误报：那段判断正是在排除那两个档位。
    */
    (filter): filter is { field: string; op: "eq"; value: unknown } =>
      filter.field === "topic" && filter.op === "eq",
  );
  const topicSlug =
    topicFilter !== undefined && typeof topicFilter.value === "string"
      ? topicFilter.value
      : null;

  const rows = await db
    .select({
      row: essaySummaryColumns,
      ...essayTopicColumns,
      cursorTime: sql<string>`to_char(${essays.publishedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      ...(withContent ? essayIndexColumns : {}),
    })
    .from(essays)
    .leftJoin(essayTopics, eq(essayTopics.id, essays.topicId))
    .where(
      and(
        essayVisibility(visibility),
        after,
        topicSlug !== null ? eq(essayTopics.slug, topicSlug) : undefined,
      ),
    )
    .orderBy(desc(essays.publishedAt), desc(essays.id))
    // 多取一条，用来判断「还有没有下一页」。比再跑一次 count 便宜得多。
    .limit(limit + 1);

  const { page, nextCursor } = essayWindow(rows, limit);

  return {
    rows: page.map(({ row, topicId, topicName, topicSlug, ...fields }) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      // ⚠️ 契约里是 ISO 字符串，不是 `Date` —— 见 `contract.ts` 的 `timestamp`。
      publishedAt: row.publishedAt?.toISOString() ?? null,
      mood: row.mood,
      weather: row.weather,
      bookmark: row.bookmark,
      recipient: row.recipient,
      sender: row.sender,
      /*
        ⚠️ 这里只带出「它是不是私密」，**绝不带 `privatePasswordHash`** ——
        那一列在契约的 `internal` 里，出不去。外面拿 `isPrivate` 画那个「已加密」标记。
      */
      isPrivate: row.isPrivate,
      // 判断在这里做完，外面拿到的是「有没有专题」——与文章封面那段同一个做法。
      topic:
        topicId !== null && topicName !== null && topicSlug !== null
          ? { id: topicId, name: topicName, slug: topicSlug }
          : null,
      updatedAt: row.updatedAt.toISOString(),
      ...(fields.content !== undefined && fields.contentFormat
        ? {
            content: fields.content,
            contentFormat: fields.contentFormat,
            plainText: row.isPrivate ? "" : bodyToPlainText(fields.content, fields.contentFormat),
            excerpt: fields.excerpt,
            seoTitle: fields.seoTitle,
            seoDescription: fields.seoDescription,
            likeCount: fields.likeCount,
            viewCount: fields.viewCount,
          }
        : {}),
    })),
    nextCursor,
  };
}

/** 按 `slug` 取一篇随笔 —— 前台详情页那条唯一的入口。 */
async function getEssay(
  idOrSlug: string,
  withContent: boolean,
): Promise<object | null> {
  /*
    ⚠️ **与 `getArticle` 是同一个坑**：`essays.id` 是 `uuid` 列，把一个 slug 交给
    `eq(essays.id, …)` 时 Postgres 会在**解析参数**那一步抛
    `22P02 invalid input syntax for type uuid`，查询根本走不到 `slug` 那一半。
    所以先判断它像不像 uuid。
  */
  const byIdOrSlug = UUID.test(idOrSlug)
    ? or(eq(essays.id, idOrSlug), eq(essays.slug, idOrSlug))
    : eq(essays.slug, idOrSlug);

  const [hit] = await db
    .select({
      row: essaySummaryColumns,
      ...essayTopicColumns,
      ...(withContent ? { version: essayPasswordVersion } : {}),
    })
    .from(essays)
    .leftJoin(essayTopics, eq(essayTopics.id, essays.topicId))
    .where(and(essayVisibility("public"), byIdOrSlug))
    .limit(1);

  if (!hit) return null;
  const summary = {
    ...hit.row,
    publishedAt: hit.row.publishedAt?.toISOString() ?? null,
    updatedAt: hit.row.updatedAt.toISOString(),
    topic:
      hit.topicId !== null && hit.topicName !== null && hit.topicSlug !== null
        ? { id: hit.topicId, name: hit.topicName, slug: hit.topicSlug }
        : null,
  };
  if (!withContent) return summary;

  const body = await readEssayBody(
    { ...summary, version: hit.version ?? null },
    async (header, version) => {
      if (!header.isPrivate) return true;
      // 只有私密详情需要请求上下文，契约检查不加载 Next 路由模块。
      const { canReadEssay } = await import("@/lib/services/essay-gate");
      return canReadEssay(header, version);
    },
    async (key) => {
      const [row] = await db
        .select({
          content: essays.content,
          contentFormat: essays.contentFormat,
          excerpt: essays.excerpt,
          seoTitle: essays.seoTitle,
          seoDescription: essays.seoDescription,
          likeCount: essays.likeCount,
          viewCount: essays.viewCount,
        })
        .from(essays)
        .where(
          and(
            essayVisibility("public"),
            eq(essays.id, key.id),
            eq(essays.slug, key.slug),
            eq(essays.isPrivate, key.isPrivate),
            sql`${essayPasswordVersion} is not distinct from ${key.version}::text`,
          ),
        )
        .limit(1);
      return row ?? null;
    },
  );

  return body ? {
    ...summary,
    ...body,
    plainText: bodyToPlainText(body.content, body.contentFormat),
  } : null;
}

/**
 * 专题列表。
 *
 * ⚠️ **按 `sortOrder` 排，而那一列不对外** —— 对外形状里没有它，顺序在这一层
 * 定下来。这与文章的 `cover`「给判断，不给原料」是同一条：外面要的是排好的
 * 结果，不是排序依据。
 *
 * 专题是低频增删的一组（不是逐条增长的内容），所以一次给全，不做键集分页。
 */
async function essayTopicRows(query: Query): Promise<Fetched> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);

  const rows = await db
    .select()
    .from(essayTopics)
    .orderBy(essayTopics.sortOrder, essayTopics.createdAt)
    .limit(limit);

  return {
    rows: rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      introduce: bodyToMarkdownOrNull(row.introduce, row.introduceFormat),
      icon: row.icon,
      updatedAt: row.updatedAt.toISOString(),
    })),
    nextCursor: null,
  };
}

/* -------------------------------------------------------------------------- */
/* 瞬息                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 瞬息对外只看得见「已发布」，后台看全部。
 *
 * ⚠️ 与 `articleVisibility` 逐字同一条：`status = 'published'` 与
 * `published_at IS NOT NULL` 两个条件都写。数据库那条 CHECK 保证它们不会矛盾，
 * 但这是**公开页面**依赖的事实，不该靠一条远处的约束去推。
 */
function momentVisibility(visibility: Visibility) {
  if (visibility === "editor" || visibility === "system") return undefined;

  return and(eq(moments.status, "published"), isNotNull(moments.publishedAt));
}

/**
 * 取瞬息的物理行。
 *
 * ⚠️ 状态、创建时间、`linkCard` 那几列**不在契约里**，所以这里根本不选它们 ——
 * 与文章那条一样，「多选是安全的、漏选才是 bug」，但瞬息的列少，直接只取要用的那些
 * 更省一次心里对账。裁剪仍然只发生在 `project.ts`，这里只负责值的形状
 * （`Date` → ISO 字符串）。
 */
async function momentRows(
  query: Query,
  visibility: Visibility,
): Promise<Fetched> {
  const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);

  const cursor = query.cursor ? decodeCursor(query.cursor) : null;

  /*
    两级排序：发布时间倒序，`id` 兜底。

    少了 `id` 那个兜底，同一秒钟发布的两条瞬息顺序就是不确定的 —— 而键集分页在顺序
    不确定的排序上会漏行或重复行。与文章那条同一个理由。
  */
  const after = cursor
    ? (() => {
        const publishedAt =
          typeof cursor.publishedAt === "string"
            ? new Date(cursor.publishedAt)
            : null;
        const id = typeof cursor.id === "string" ? cursor.id : "";

        return or(
          lt(moments.publishedAt, publishedAt ?? new Date(0)),
          and(
            eq(moments.publishedAt, publishedAt ?? new Date(0)),
            lt(moments.id, id),
          ),
        );
      })()
    : undefined;

  const rows = await db
    .select({ row: moments })
    .from(moments)
    .where(and(momentVisibility(visibility), after))
    .orderBy(desc(moments.publishedAt), desc(moments.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);

  return {
    rows: page.map(({ row }) => ({
      id: row.id,
      content: row.content,
      // 契约里是 ISO 字符串，不是 `Date` —— 见 `contract.ts` 的 `timestamp`。
      publishedAt: row.publishedAt?.toISOString() ?? null,
      viewCount: row.viewCount,
      likeCount: row.likeCount,
      updatedAt: row.updatedAt.toISOString(),
    })),
    nextCursor:
      rows.length > limit && page.at(-1)
        ? encodeCursor({
            publishedAt: page.at(-1)!.row.publishedAt?.toISOString() ?? null,
            id: page.at(-1)!.row.id,
          })
        : null,
  };
}

/**
 * 取一条瞬息，按 uuid。
 *
 * ⚠️ 瞬息**没有 slug**（它没有标题），地址用的就是 id —— 所以这里只按 id 比。
 * 非 uuid 直接返回 `null`，不去问数据库：把一个 slug 交给 uuid 列会让 Postgres 在
 * **解析参数**那一步就抛 `22P02`（`getArticle` 的文件头记着这笔账）。而这一条路径
 * 上一个格式不对的 id 本来就该是 404。
 */
async function getMoment(
  id: string,
  visibility: Visibility,
): Promise<object | null> {
  if (!UUID.test(id)) return null;

  const [row] = await db
    .select({ row: moments })
    .from(moments)
    .where(and(momentVisibility(visibility), eq(moments.id, id)))
    .limit(1);

  if (!row) return null;

  return {
    id: row.row.id,
    content: row.row.content,
    publishedAt: row.row.publishedAt?.toISOString() ?? null,
    viewCount: row.row.viewCount,
    likeCount: row.row.likeCount,
    updatedAt: row.row.updatedAt.toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* 分类与标签                                                                  */
/* -------------------------------------------------------------------------- */

async function categoryRows(query: Query): Promise<Fetched> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  const after =
    typeof cursor?.id === "string" ? lt(categories.id, cursor.id) : undefined;

  const rows = await db
    .select({ row: categories, parentId: categories.parentId })
    .from(categories)
    .where(after)
    .orderBy(desc(categories.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);

  return {
    rows: page.map(({ row }) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      /*
        ⚠️ `depth` 是**算出来的**，不是读出来的 —— 库里没有这一列。

        这正是契约的意义：外面看到的是「这个分类在第几层」，
        而「怎么算出来的」留在这里。将来把分类改成闭包表或物化路径，
        外部一个字都不用改。
      */
      depth: row.parentId === null ? 0 : 1,
    })),
    nextCursor: rows.length > limit ? encodeCursor({ id: page.at(-1)?.row.id }) : null,
  };
}

async function tagRows(query: Query): Promise<Fetched> {
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  const after = typeof cursor?.id === "string" ? lt(tags.id, cursor.id) : undefined;

  const rows = await db
    .select({ row: tags })
    .from(tags)
    .where(after)
    .orderBy(desc(tags.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);

  return {
    rows: page.map(({ row }) => ({
      id: row.id,
      name: row.name,
      usageCount: row.usageCount,
    })),
    nextCursor: rows.length > limit ? encodeCursor({ id: page.at(-1)?.row.id }) : null,
  };
}

/* -------------------------------------------------------------------------- */
/* 统一身份中心                                                                */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **这一段一行 SQL 都没有，也不许有。**

  `identity_*` 的表名只许出现在 `lib/identity/` 下（`pnpm check:identity` 强制）。
  所以这里只 `import` 身份域已有的读函数，把它们返回的汇总形状**转成契约的值形状**
  （`Date` → ISO 字符串），再交给 `project()` 裁剪。这正是 `contract.ts` /
  `docs/data-contract.md` 说的分工：取数在各自的域里，这里只做汇总 ——
  `src/lib/services/key-rotation.ts` 是同一个形状（零 SQL，只把两个域的答案加起来）。

  ⚠️ 这些函数的返回值里**带着不该出去的东西**：`ProductSummary` 之外还有
  `getFederation()` 解出来的 `clientSecret` 明文、`ClientSummary` 背后的
  `clientSecretHash`。它们能安全地经过这里，是因为**取数层没有交付权** ——
  `project()` 按契约的 `fields` 削键，多带的一律出不去。别在这里「顺手裁掉」：
  那会把唯一的裁剪点挪到这儿，也就把那条结构保证退化成一句约定。
*/

/** 身份中心的列表都很小（个人站点），用不透明游标包一层便宜的偏移分页。 */
function pagedByOffset(rows: object[], query: Query): Fetched {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const decoded = query.cursor ? decodeCursor(query.cursor) : null;
  const offset =
    typeof decoded?.offset === "number" && decoded.offset >= 0 ? decoded.offset : 0;

  const page = rows.slice(offset, offset + limit);
  const nextOffset = offset + limit;

  return {
    rows: page,
    nextCursor:
      nextOffset < rows.length ? encodeCursor({ offset: nextOffset }) : null,
  };
}

/** 产品 → 契约的值形状。键的取舍交给 `project(IDENTITY_PRODUCT, …)`。 */
function toIdentityProduct(row: IdentityProductSummary): object {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    logoUrl: row.logoUrl,
    status: row.status,
    isSystem: row.isSystem,
    clientCount: row.clientCount,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 应用 → 契约的值形状。`clientSecretHash` **不在**返回对象里（见上面那段）。 */
function toIdentityClient(row: IdentityClientSummary): object {
  return {
    id: row.id,
    clientId: row.clientId,
    name: row.name,
    description: row.description,
    logoUrl: row.logoUrl,
    productId: row.productId,
    productName: row.productName,
    allowedOrigins: row.allowedOrigins,
    redirectUris: row.redirectUris,
    allowedScopes: row.allowedScopes,
    clientType: row.clientType,
    status: row.status,
    isSystem: row.isSystem,
    hasSecret: row.hasSecret,
    activeConsentCount: row.activeConsentCount,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 一次授权 → 契约的值形状。 */
function toIdentityConsent(row: IdentityConsentSummary): object {
  return {
    id: row.id,
    userId: row.userId,
    userLabel: row.userLabel,
    clientId: row.clientId,
    clientName: row.clientName,
    productName: row.productName,
    scopes: row.scopes,
    grantedAt: row.grantedAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

/**
 * 站点互联配置 → 契约的值形状。
 *
 * ⚠️ `clientSecret` **没有**出现在返回对象里 —— 它是明文密钥，只活在这一层与
 * `project()` 之间。即使漏了，`IDENTITY_FEDERATION.fields` 里没有它，也出不去。
 */
function toIdentityFederation(row: FederationConfig): object {
  return {
    id: row.id,
    label: row.label,
    issuer: row.issuer,
    clientId: row.clientId,
  };
}

async function identityProductRows(query: Query): Promise<Fetched> {
  return pagedByOffset((await listProducts()).map(toIdentityProduct), query);
}

async function identityClientRows(query: Query): Promise<Fetched> {
  return pagedByOffset((await listClients()).map(toIdentityClient), query);
}

async function identityConsentRows(query: Query): Promise<Fetched> {
  const page = await listConsents({ pageSize: 200 });
  return pagedByOffset(page.items.map(toIdentityConsent), query);
}

/* -------------------------------------------------------------------------- */
/* 评论                                                                        */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **下面两条一行 SQL 都没有** —— 它们转手给 `lib/services/comments.ts`。

  为什么不能写在这里：评论的读要 `leftJoin(users, AVATAR_ON)`（头像与角色是**现读**的，
  见契约的 `authorAvatarUrl`），而 `users` 表的 SQL 只许出现在 `lib/services/users.ts`
  与 `lib/auth/` —— 由 `pnpm check:identity` 强制。所以这一条与身份中心那几个集合
  同一个形状：`tables` 列的是物理来源，而这一层没有一行读它的 SQL。
*/

/** 后台档看得到未审核的评论；其余档只看得见**已通过**与**已锁定**的。 */
function commentIncludeUnapproved(visibility: Visibility): boolean {
  return visibility === "editor" || visibility === "system";
}

async function commentRows(
  query: Query,
  visibility: Visibility,
): Promise<Fetched> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const decoded = query.cursor ? decodeCursor(query.cursor) : null;

  /*
    ⚠️ 游标要**原样验形状**再交下去。一个被手改过的游标不该让服务层拿到
    `undefined` 去拼 SQL —— 那会变成一次「查不出来但也不报错」。
  */
  const after =
    typeof decoded?.createdAt === "string" && typeof decoded?.id === "string"
      ? { createdAt: decoded.createdAt, id: decoded.id }
      : null;

  const page = await listCommentRowsForData({
    limit,
    after,
    includeUnapproved: commentIncludeUnapproved(visibility),
  });

  return {
    rows: page.rows,
    nextCursor: page.hasMore && page.tail ? encodeCursor(page.tail) : null,
  };
}

/* -------------------------------------------------------------------------- */
/* 登记                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 契约 `id` → 取数。
 *
 * ⚠️ **`"article"` 与 `"articleSummary"` 指向同一份物理数据、不同的列选择。**
 * 这不是重复 —— 它正是「列表不带正文」那条保证的实现方式（见 `collections.ts`）。
 */
/* -------------------------------------------------------------------------- */
/* 相册                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一行「照片 + 它的底图」拼成契约的键。
 *
 * ⚠️ **它不做裁剪，也不该做。** 该出去哪些键由 `GALLERY_PHOTO.fields` 说了算，
 * 执行那件事的是 `project()`（在 `lib/data/index.ts` 的 `list` / `get` 里）。
 *
 * 这不是风格问题：契约 §四.2 的全部意义是「某个 adapter 忘了裁剪、把敏感列交出去」
 * **在结构上做不到**。在这里再裁一遍，就把那条保证退化成了「我记得裁」——
 * 以后给 `gallery_photos` 加一列，只要忘了在这排掉，它就会出现在浏览器的载荷里，
 * 而**没有任何地方会报错**。
 *
 * ── 值的形状由这里负责 ──────────────────────────────────────────────────
 * `Date` → ISO 字符串、两行拼成一个扁平对象 —— 那是「这一行长什么样」的知识，
 * 只有这一层有。
 *
 * 📌 `gpsLatitude` / `gpsLongitude` **照样抄进来**：它们是表里的列，而「哪些键
 * 允许出去」不是这一层该管的。裁掉它们的是契约的 `internal`。看着绕，但那正是
 * 「不必想到也不会漏」的实现方式。
 */
function toGalleryRow(row: { photo: GalleryPhoto; media: Media }) {
  const { photo, media } = row;

  return {
    id: photo.id,
    title: photo.title,
    description: photo.description,
    tags: photo.tags,
    url: media.url,
    mediumUrl: photo.mediumUrl,
    thumbUrl: photo.thumbUrl,
    thumbhash: photo.thumbhash,
    width: photo.width,
    height: photo.height,
    mimeType: media.mimeType,
    sizeBytes: media.sizeBytes,
    takenAt: photo.takenAt ? photo.takenAt.toISOString() : null,
    locationName: photo.locationName,
    cameraMake: photo.cameraMake,
    cameraModel: photo.cameraModel,
    lensModel: photo.lensModel,
    focalLengthMm: photo.focalLengthMm,
    aperture: photo.aperture,
    exposureTime: photo.exposureTime,
    iso: photo.iso,
    createdAt: photo.createdAt.toISOString(),
    /*
      ⚠️ 档位来自**媒体行**，不是照片行 —— `gallery_photos` 上没有这一列。

      这是有意的：一张图「适不适合给未成年人看」是那张**文件**的属性，与
      「它有没有被收进相册」无关。所以在媒体库里标一次，相册里跟着走；
      而想改它也该去媒体库改，不在相册详情里另开一个入口。
    */
    ageRating: media.ageRating,
    // 内部字段照抄，裁它们的是 `project()`。写在这是为了让「谁负责裁」看得见。
    mediaId: photo.mediaId,
    gpsLatitude: photo.gpsLatitude,
    gpsLongitude: photo.gpsLongitude,
    updatedAt: photo.updatedAt.toISOString(),
  };
}

const GALLERY_ROW_SELECTION = { photo: galleryPhotos, media } as const;

/**
 * 相册索引的上限。相册在前台按全量瀑布流展示，无分页语义，因此一次取完并显式
 * 声明全量上限。
 *
 * 搜索探针会断言实际照片数不超过该上限。达到上限说明索引会缺记录，届时需要改为
 * 键集游标分页。
 */
export const GALLERY_INDEX_LIMIT = 5000;

/**
 * 相册的全部记录，按媒体的上传时间倒序，同一时间以照片 id 兜底。
 *
 * 排序按上传时间：一张旧照片今天导入，位置取决于导入时间。额外取一条用于发现
 * 超出上限的情况。
 */
async function galleryPhotoRows(): Promise<Fetched> {
  const rows = await db
    .select(GALLERY_ROW_SELECTION)
    .from(galleryPhotos)
    .innerJoin(media, eq(galleryPhotos.mediaId, media.id))
    .orderBy(desc(media.createdAt), desc(galleryPhotos.id))
    .limit(GALLERY_INDEX_LIMIT + 1);

  if (rows.length > GALLERY_INDEX_LIMIT) {
    console.warn(
      `[data] 相册超过索引上限 ${GALLERY_INDEX_LIMIT} 张，索引不完整。需要改为游标分页。`,
    );
  }

  return {
    rows: rows.slice(0, GALLERY_INDEX_LIMIT).map(toGalleryRow),
    nextCursor: null,
  };
}

async function galleryPhotoRow(id: string): Promise<object | null> {
  const [row] = await db
    .select(GALLERY_ROW_SELECTION)
    .from(galleryPhotos)
    .innerJoin(media, eq(galleryPhotos.mediaId, media.id))
    .where(eq(galleryPhotos.id, id))
    .limit(1);

  return row ? toGalleryRow(row) : null;
}

/* 页面（0.40）                                                                */

/**
 * 页面取数全部在 `src/lib/services/pages.ts`，此处不写 SQL。
 *
 * 注意：「公开读取只取已发布」：`listPublishedPages` / `getPublishedPage` 的 where 里
 * 钉着状态，草稿的存在不会从该两个出口漏出去。
 */
function toPageSummaryContract(row: PageServiceSummary): object {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    showTitle: row.showTitle,
    showSubtitle: row.showSubtitle,
    excerpt: row.excerpt,
    template: row.templateId,
    sortOrder: row.sortOrder,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    // 内部字段照抄，裁剪在 `project()`。
    status: row.status,
    contentFormat: row.contentFormat,
    formData: row.formData,
  };
}

function toPageContract(row: PageServiceDetail): object {
  return {
    ...toPageSummaryContract(row),
    content: row.content,
    formData: row.formData,
    seoTitle: row.meta.seoTitle ?? null,
    seoDescription: row.meta.seoDescription ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * 页面索引的一页。
 *
 * `withContent = false` 走索引取数（列表不需要正文）；详情集合的 list 需要正文，
 * 而服务层的列表只给摘要 —— 此处按页内 slug 逐条取详情。
 *
 * 注意：此处是有界的小 N+1：页面的数量级是个位数到几十，且详情集合的 list 不是前台
 * 主路径（前台列表用 `pageSummary`、详情用 `get`）。真到需要整页详情的调用出现时，
 * 正确的改法是让服务层提供带正文的列表，而不是在此处加 SQL。
 */
async function pageRows(query: Query, withContent: boolean): Promise<Fetched> {
  const page = await listPublishedPages({
    limit: query.limit,
    cursor: query.cursor ?? null,
  });

  if (!withContent) {
    return { rows: page.items.map(toPageSummaryContract), nextCursor: page.nextCursor };
  }

  const details = await Promise.all(
    page.items.map((row) => getPublishedPage({ by: { slug: row.slug } })),
  );

  return {
    rows: details
      .filter((row): row is PageServiceDetail => row !== null)
      .map(toPageContract),
    nextCursor: page.nextCursor,
  };
}

/** 公开页面按 slug 取 —— 页面的公开地址就是 slug，无第二条键。 */
async function pageRow(slug: string): Promise<object | null> {
  const row = await getPublishedPage({ by: { slug } });
  return row ? toPageContract(row) : null;
}

async function pageSummaryRow(slug: string): Promise<object | null> {
  const row = await getPublishedPage({ by: { slug } });
  return row ? toPageSummaryContract(row) : null;
}

/* The Monument / 音乐舱（0.40）                                                */

/**
 * 纪念日的公开读取只取「当天命中且启用」的条目。
 *
 * 注意：不把「今天是否命中」交给消费方：此处为站点时区与月日区间的判断，散到每个
 * 调用点就会各写一份。取数层收紧之后，契约交出去的每一条都是「今天要显示的」。
 */
function toMonumentEntryContract(row: MonumentEntryView): object {
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    kind: row.kind,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    level: row.level,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function monumentEntryRows(): Promise<Fetched> {
  const rows = await listActiveMonumentEntries();
  return { rows: rows.map(toMonumentEntryContract), nextCursor: null };
}

/**
 * 音乐舱曲目。
 *
 * 公开读取只给启用中的曲目（服务层 `enabledOnly`）；禁用曲目留在后台。
 * 曲目量级是个位到几十，游标给 `null`（一趟取完），不假装有下一页。
 */
function toMusicTrackContract(row: MusicTrackView): object {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    album: row.album,
    audioUrl: row.audioUrl,
    cover: row.cover,
    lyrics: row.lyrics,
    durationSeconds: row.durationSeconds,
    sortOrder: row.sortOrder,
    enabled: row.enabled,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function musicTrackRows(): Promise<Fetched> {
  const rows = await listMusicTracks({ enabledOnly: true });
  return { rows: rows.map(toMusicTrackContract), nextCursor: null };
}

/* 旅闻纪行（0.40）                                                             */

/**
 * 旅迹取数全部在 `src/lib/services/travel.ts`，此处无 SQL。
 *
 * 公开读取只取 `published = true` 的旅迹（服务层的 where 钉着），草稿不出该层。
 */
function toTravelRecordSummaryContract(row: TravelRecordView): object {
  return {
    id: row.id,
    title: row.title,
    region: row.region,
    country: row.country,
    cover: row.cover,
    tag: row.tag,
    transportKind: row.transportKind,
    carrier: row.carrier,
    code: row.code,
    departure: row.departure,
    arrival: row.arrival,
    departAt: row.departAt,
    arriveAt: row.arriveAt,
    gateway: row.gateway,
    logo: row.logo,
    ticketBackground: row.ticketBackground,
    departureCode: row.departureCode,
    arrivalCode: row.arrivalCode,
    startedOn: row.startedOn,
    endedOn: row.endedOn,
    summary: row.summary,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt.toISOString(),
    // 内部字段照抄，裁剪在 `project()`。
    published: row.published,
    content: row.content,
  };
}

function toBoundArticleContract(row: TravelBoundArticle): object {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    href: row.href,
    summary: row.summary,
    cover: row.cover,
    publishedAt: row.publishedAt,
  };
}

function toBoundEssayContract(row: TravelBoundEssay): object {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    href: row.href,
    summary: row.summary,
    publishedAt: row.publishedAt,
  };
}

function toTravelRecordContract(
  row: TravelRecordView & {
    articles: readonly TravelBoundArticle[];
    essays: readonly TravelBoundEssay[];
  },
): object {
  return {
    ...toTravelRecordSummaryContract(row),
    content: row.content,
    boundArticleCategoryIds: row.boundArticleCategoryIds,
    boundEssayTopicIds: row.boundEssayTopicIds,
    boundTags: row.boundTags,
    articles: row.articles.map(toBoundArticleContract),
    essays: row.essays.map(toBoundEssayContract),
  };
}

/**
 * 详情集合的 list：服务层列表不带绑定内容，此处按页内 id 取详情补齐。
 *
 * 注意：与页面同一种有界的小 N+1：旅迹量级是个位到几十，且列表主路径用
 * `travelRecordSummary`、详情用 `get`。需要整页详情时，正确改法是让服务层提供
 * 带绑定内容的列表，而不是在此处加 SQL。
 */
async function travelRecordRows(
  query: Query,
  withBinding: boolean,
): Promise<Fetched> {
  /*
    游标与页大小必须透传：索引构建按页取完全部旅迹，忽略游标时只能拿到第一页。
  */
  const page = await listPublishedTravelRecords({
    limit: query.limit,
    cursor: query.cursor ?? null,
  });

  if (!withBinding) {
    return {
      rows: page.items.map(toTravelRecordSummaryContract),
      nextCursor: page.nextCursor,
    };
  }

  const rows = await Promise.all(
    page.items.map((row) => getPublishedTravelRecord({ by: { id: row.id } })),
  );

  return {
    rows: rows
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .map(toTravelRecordContract),
    nextCursor: page.nextCursor,
  };
}

/** 浪漫绮绘摘要投影：不含描述与长评。 */
function toRomanceEntrySummaryContract(
  row: RomanceEntrySummary | RomanceEntryView,
): object {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    creator: row.creator,
    year: row.year,
    cover: row.cover,
    status: row.status,
    recommendation: row.recommendation,
    progress: row.progress,
    genres: row.genres,
    platforms: row.platforms,
    videoSpecs: row.videoSpecs,
    portraitCover: row.portraitCover,
    backdropUrl: row.backdropUrl,
    backdropEnabled: row.backdropEnabled,
    seriesTotal: row.seriesTotal,
    seriesWatched: row.seriesWatched,
    production: row.production,
    attributes: row.attributes,
    rating: row.rating,
    externalUrl: row.externalUrl,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toRomanceEntryContract(row: RomanceEntryView): object {
  return {
    ...toRomanceEntrySummaryContract(row),
    description: row.description,
    review: row.review,
  };
}

/** 公开列表：只含已发布且设置里启用的类型，游标透传给服务层。 */
async function romanceEntryRows(query: Query): Promise<Fetched> {
  const page = await listPublishedRomanceEntries({
    limit: query.limit,
    cursor: query.cursor ?? undefined,
  });

  return {
    rows: page.items.map(toRomanceEntrySummaryContract),
    nextCursor: page.nextCursor,
  };
}

/**
 * 详情集合的 list：公开列表只给摘要，按页内 id 取详情补齐长文字段。
 *
 * 与旅闻详情同一种有界小 N+1：浪漫绮绘量级有限，列表主路径用摘要集合。
 */
async function romanceEntryDetailRows(query: Query): Promise<Fetched> {
  const page = await romanceEntryRows(query);
  const details = await Promise.all(
    (page.rows as Array<{ id: string }>).map((row) =>
      getPublishedRomanceEntry({ by: { id: row.id } }),
    ),
  );

  return {
    rows: details
      .filter((row): row is RomanceEntryView => row !== null)
      .map(toRomanceEntryContract),
    nextCursor: page.nextCursor,
  };
}

export const ADAPTERS: Record<string, Adapter> = {
  travelRecordSummary: {
    tables: ["travel_tracks", "travel_witnesses"],
    list: (query) => travelRecordRows(query, false),
    get: async (id) => {
      const row = await getPublishedTravelSummary(id);
      return row ? toTravelRecordSummaryContract(row) : null;
    },
  },
  travelRecord: {
    tables: ["travel_tracks", "travel_witnesses"],
    list: (query) => travelRecordRows(query, true),
    get: async (id) => {
      const row = await getPublishedTravelRecord({ by: { id } });
      return row ? toTravelRecordContract(row) : null;
    },
  },
  monumentEntry: {
    tables: ["monument_entries"],
    list: () => monumentEntryRows(),
    get: async (id) => {
      const rows = await listActiveMonumentEntries();
      const row = rows.find((item) => item.id === id);
      return row ? toMonumentEntryContract(row) : null;
    },
  },
  romanceEntrySummary: {
    tables: ["romance_entries"],
    list: (query) => romanceEntryRows(query),
    get: async (id) => {
      const row = await getPublishedRomanceEntry({ by: { id } });
      return row ? toRomanceEntrySummaryContract(row) : null;
    },
  },
  romanceEntry: {
    tables: ["romance_entries"],
    list: (query) => romanceEntryDetailRows(query),
    get: async (id) => {
      const row = await getPublishedRomanceEntry({ by: { id } });
      return row ? toRomanceEntryContract(row) : null;
    },
  },
  musicTrack: {
    tables: ["music_tracks"],
    list: () => musicTrackRows(),
    get: async (id) => {
      const rows = await listMusicTracks({ enabledOnly: true });
      const row = rows.find((item) => item.id === id);
      return row ? toMusicTrackContract(row) : null;
    },
  },
  pageSummary: {
    tables: ["pages"],
    list: (query) => pageRows(query, false),
    get: (id) => pageSummaryRow(id),
  },
  page: {
    tables: ["pages"],
    list: (query) => pageRows(query, true),
    get: (id) => pageRow(id),
  },
  article: {
    tables: ["articles", "media"],
    list: (query, visibility) => articleRows(query, visibility, true),
    get: (id) => getArticle(id, true),
  },
  articleSummary: {
    tables: ["articles", "media"],
    list: (query, visibility) => articleRows(query, visibility, false),
    get: (id) => getArticle(id, false),
  },
  essay: {
    tables: ["essays", "essay_topics"],
    list: (query, visibility) => essayRows(query, visibility, true),
    get: (id) => getEssay(id, true),
  },
  essaySummary: {
    tables: ["essays", "essay_topics"],
    /*
      ⚠️ 与文章那一对不同：文章列表刻意不取正文，随笔列表也**不**取 ——
      列表画的是标题、心情天气、专题与时间。与 `essay` 拆成两条，是为了将来
      列表若要减字段（比如元数据行收窄）时，改一侧不波及另一侧。
    */
    list: (query, visibility) => essayRows(query, visibility, false),
    get: (id) => getEssay(id, false),
  },
  essayTopic: {
    tables: ["essay_topics"],
    list: (query) => essayTopicRows(query),
    /*
      ⚠️ 与 `getEssay` 同一个坑：`essay_topics.id` 也是 uuid 列，把一个 slug 交给
      `eq(essayTopics.id, …)` 时 Postgres 会在**解析参数**那一步抛
      `22P02 invalid input syntax for type uuid` —— 查询走不到 slug 那一半，
      而症状是一个 500 而不是「查不到」。

      支持按 slug 取是必须的 —— 专题页的地址是 `/essays/topic/<slug>`，那是它唯一
      的公开入口。所以先判断它像不像 uuid，不像就只按 slug 查，与 `getEssay` 同一套判据。
    */
    get: async (id) => {
      const byIdOrSlug = UUID.test(id)
        ? or(eq(essayTopics.id, id), eq(essayTopics.slug, id))
        : eq(essayTopics.slug, id);

      const [row] = await db
        .select()
        .from(essayTopics)
        .where(byIdOrSlug)
        .limit(1);

      return row
        ? {
            id: row.id,
            name: row.name,
            slug: row.slug,
            description: row.description,
            introduce: bodyToMarkdownOrNull(row.introduce, row.introduceFormat),
            icon: row.icon,
            updatedAt: row.updatedAt.toISOString(),
          }
        : null;
    },
  },
  /*
    ⚠️ `"moment"` 与 `"momentSummary"` 指向同一份物理数据、同一批列。

    与文章那一对不同：文章列表刻意不取正文，瞬息列表**必须**取（时间流渲染的就是
    正文）。两个条目仍然都留着，是因为集合 id 的集合要与 `collections.ts` 一一对应
    —— 少一个守卫会拦。真正会分岔的那天（比如列表要截断长正文）从这里改。
  */
  moment: {
    tables: ["moments"],
    list: (query, visibility) => momentRows(query, visibility),
    get: (id, visibility) => getMoment(id, visibility),
  },
  momentSummary: {
    tables: ["moments"],
    list: (query, visibility) => momentRows(query, visibility),
    get: (id, visibility) => getMoment(id, visibility),
  },
  category: {
    tables: ["categories"],
    list: (query) => categoryRows(query),
    get: async (id) => {
      const [row] = await db
        .select()
        .from(categories)
        .where(eq(categories.id, id))
        .limit(1);

      if (!row) return null;

      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description,
        depth: row.parentId === null ? 0 : 1,
      };
    },
  },
  /*
    ⚠️ **通用读者**，不是评论读路径的替代品。评论区真正用的那几条
    （`listArticleComments` / `listMomentComments` / `listWhisperThreads`）是策略驱动的
    —— 可见性取决于 `getCommentPolicy()` 的模式、还分悄悄话、最后拼成一棵树，
    那些留在评论域，只是**返回契约类型**。
  */
  comment: {
    tables: ["comments"],
    list: (query, visibility) => commentRows(query, visibility),
    get: (id, visibility) =>
      getCommentRowForData(id, commentIncludeUnapproved(visibility)),
  },
  galleryPhoto: {
    tables: ["gallery_photos", "media"],
    list: () => galleryPhotoRows(),
    get: (id) => galleryPhotoRow(id),
  },
  tag: {
    tables: ["tags"],
    list: (query) => tagRows(query),
    get: async (id) => {
      const [row] = await db.select().from(tags).where(eq(tags.id, id)).limit(1);
      return row
        ? { id: row.id, name: row.name, usageCount: row.usageCount }
        : null;
    },
  },
  /*
    ⚠️ 身份中心这四个的取数**全部在 `lib/identity/` 下**，这里只是转手。
    所以它们的 `tables` 列的是「这些集合的物理来源」，而这一层没有一行读它们的 SQL。
  */
  identityProduct: {
    tables: ["identity_products"],
    list: (query) => identityProductRows(query),
    get: async (id) => {
      const hit = (await listProducts()).find((row) => row.id === id);
      return hit ? toIdentityProduct(hit) : null;
    },
  },
  identityClient: {
    tables: ["identity_clients"],
    list: (query) => identityClientRows(query),
    get: async (id) => {
      const hit = (await listClients()).find((row) => row.id === id);
      return hit ? toIdentityClient(hit) : null;
    },
  },
  identityConsent: {
    tables: ["identity_consents"],
    list: (query) => identityConsentRows(query),
    get: async (id) => {
      const page = await listConsents({ pageSize: 200 });
      const hit = page.items.find((row) => row.id === id);
      return hit ? toIdentityConsent(hit) : null;
    },
  },
  identityFederation: {
    tables: ["identity_interkeys"],
    list: async () => {
      const row = await getFederation();
      return { rows: row ? [toIdentityFederation(row)] : [], nextCursor: null };
    },
    get: async (id) => {
      const row = await getFederation();
      return row && row.id === id ? toIdentityFederation(row) : null;
    },
  },
  /*
    ⚠️ `users` 的取数**全部在 `lib/services/users.ts`**（`check:identity` 只许那
    一个文件与 `lib/auth/` 碰这张表）。所以这里只 import，两行 SQL 都没有。

    `get` 拿回来的是**整行 `User`（含 `passwordHash`）** —— 那是刻意的：取数层
    没有交付权，`project(USER, …)` 按契约的 `fields` 削键，散列出不去。探针会拿
    一条真行证明这一点。
  */
  user: {
    tables: ["users"],
    list: (query) => listUsersForAdmin().then((rows) => pagedByOffset(rows, query)),
    get: (id) => getUserById(id),
  },
  /*
    ⚠️ Linker 这两条的取数**全部在 `lib/linker/service.ts`**，这里两行 SQL 都没有。

    与 `user` 那条同一条理由，也与这个文件的头部那段一致：「取数留在各自的域里，
    这里只 import 它们已有的函数」。

    📌 **两处转换在这里做**，因为它们只属于这一层：
      · `updatedAt` 从 `Date` 变成 ISO 字符串（契约里时间戳一律是字符串）；
      · 服务层那两条函数已经**在 SQL 里滤掉了不该公开的行**（未过审、被隐藏的），
        所以这里没有、也不该有第二道过滤。

    ⚠️ `linkerLink` 声明的表里带着 `linker_categories` —— 它取数时会 leftJoin
    分类名。`linkerDomainRules` **不在这两条里**：它是后台自己的配置，
    没有对外读者，理由写在 `check-data.ts` 的「明确不打算接入」那张表上。
  */
  linkerLink: {
    tables: ["linker_links", "linker_categories"],
    list: (query) =>
      listVisibleLinks().then((rows) =>
        pagedByOffset(rows.map(toLinkerLinkContract), query),
      ),
    get: async (id) => {
      const rows = await listVisibleLinks();
      const row = rows.find((item) => item.id === id);

      return row ? toLinkerLinkContract(row) : null;
    },
  },
  linkerCategory: {
    tables: ["linker_categories"],
    list: (query) =>
      listVisibleCategories().then((rows) =>
        pagedByOffset(rows.map(toLinkerCategoryContract), query),
      ),
    get: async (id) => {
      const rows = await listVisibleCategories();
      const row = rows.find((item) => item.id === id || item.slug === id);

      return row ? toLinkerCategoryContract(row) : null;
    },
  },
  /*
    ⚠️ Live Text 这两条的取数同样全部在 `lib/live-text/service.ts`，这里两行 SQL
    都没有。

    📌 两条的分工与文章那一对（`article` / `articleSummary`）同一个判断：卡片那条
    只读一张表，详情那条要带上三张子表。游标由服务层给，那是**键集分页** ——
    所以这里不排序、不切片，顺序与「还有没有下一页」都是服务层的事。
  */
  liveText: {
    tables: ["live_texts"],
    list: (query) =>
      listPublishedLiveTexts({
        cursor: query.cursor ?? null,
        limit: query.limit,
      }).then((page) => ({
        rows: page.items.map(toLiveTextContract),
        nextCursor: page.nextCursor,
      })),
    get: async (id) => {
      const detail = await getLiveTextDetail(id);
      return detail ? toLiveTextContract(detail) : null;
    },
  },
  liveTextDetail: {
    tables: [
      "live_texts",
      "live_text_parts",
      "live_text_speakers",
      "live_text_messages",
    ],
    list: (query) =>
      listPublishedLiveTextDetails({
        cursor: query.cursor ?? null,
        limit: query.limit,
      }).then((page) => ({
        rows: page.items.map(toLiveTextDetailContract),
        nextCursor: page.nextCursor,
      })),
    get: async (id) => {
      const detail = await getLiveTextDetail(id);
      return detail ? toLiveTextDetailContract(detail) : null;
    },
  },
};

/**
 * 服务层的公开形状 → 对外契约。
 *
 * ⚠️ **显式逐字段列举，不用展开**（`{ ...row }`）。契约这一层存在的全部意义
 * 就是「表里加一列不会自动出现在对外形状里」—— 一个 `...row` 会把它当场作废，
 * 而且作废得毫无痕迹：那一列从此静静地出现在每一个调用方那里。
 */
function toLinkerLinkContract(row: {
  id: string;
  name: string;
  url: string;
  description: string;
  iconUrl: string | null;
  accentColor: string | null;
  categoryId: string | null;
  reachability: string;
  latencyMs: number | null;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    description: row.description,
    iconUrl: row.iconUrl,
    accentColor: row.accentColor,
    categoryId: row.categoryId,
    reachability: row.reachability,
    latencyMs: row.latencyMs,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toLinkerCategoryContract(row: {
  id: string;
  name: string;
  slug: string;
  description: string;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/*
  Live Text 的两条。

  ⚠️ **详情那条复用卡片那条**，而不是把公共的六个字段再列一遍。两个集合的公共字段
  是同一批，分别列一遍就会各自演化 —— 今天给卡片加一个字段、忘了给详情加，而契约
  快照会把那种漂移记成一次「有意的版本变更」，正好掩盖掉真正的那一次。

  📌 时间戳的搬运在这里做：服务层给的已经是 ISO 字符串（跨 RSC 边界只有可序列化的
  东西过得去），而 Linker 那两条的 `updatedAt` 是从 `Date` 转的 —— 两边来源不同，
  所以这里没有 `.toISOString()`。
*/
function toLiveTextContract(row: {
  id: string;
  content: string;
  publishedAt: string | null;
  source: string | null;
  author: string | null;
  authorAvatarUrl: string | null;
}) {
  return {
    id: row.id,
    content: row.content,
    publishedAt: row.publishedAt,
    source: row.source,
    author: row.author,
    authorAvatarUrl: row.authorAvatarUrl,
  };
}

function toLiveTextDetailContract(row: {
  id: string;
  content: string;
  publishedAt: string | null;
  source: string | null;
  author: string | null;
  authorAvatarUrl: string | null;
  parts: unknown[];
  tailImageUrl: string | null;
}) {
  return {
    ...toLiveTextContract(row),
    parts: row.parts,
    tailImageUrl: row.tailImageUrl,
  };
}

/** `idOrSlug` 是不是一个 uuid（决定要不要按 `id` 那一列比）。 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 按 `slug` 取文章 —— 前台那一条唯一的详情入口。 */
async function getArticle(idOrSlug: string, withContent: boolean): Promise<object | null> {
  /*
    ⚠️ **不能无条件地 `or(eq(articles.id, …), eq(articles.slug, …))`。**

    `articles.id` 是 `uuid` 列。把一个 slug（`post-1789…`）交给 `eq(articles.id, …)`
    时，Postgres 会按列类型把参数解释成 uuid，在**解析参数**那一步就抛
    `22P02 invalid input syntax for type uuid` —— 查询根本走不到 `slug` 那一半。
    于是「按 slug 取一条」这个前台唯一的详情入口直接 500。

    所以先判断它像不像 uuid：像才带上 `id` 那一半，否则只按 `slug` 比。
  */
  const byIdOrSlug = UUID.test(idOrSlug)
    ? or(eq(articles.id, idOrSlug), eq(articles.slug, idOrSlug))
    : eq(articles.slug, idOrSlug);

  const rows = await db
    .select({ row: articles, coverUrl: media.url, coverMime: media.mimeType,
      protectedBody: articleProtectionExists(), })
    .from(articles)
    .leftJoin(media, eq(media.id, articles.coverMediaId))
    /*
      ⚠️ 两个条件都写着：`status` 与 `publishedAt`。数据库那条 CHECK 保证它们
      不会矛盾，但这是**对外**依赖的事实，不该靠一条远处的约束去推。
      （这条判据沿用 `services/articles.ts` 里 `visibleArticles()` 的原话。）
    */
    .where(
      and(
        eq(articles.status, "published"),
        isNotNull(articles.publishedAt),
        byIdOrSlug,
      ),
    )
    .limit(1);

  const hit = rows[0];
  if (!hit) return null;

  return {
    id: hit.row.id,
    slug: hit.row.slug,
    title: hit.row.title,
    excerpt: hit.row.excerpt,
    publishedAt: hit.row.publishedAt?.toISOString() ?? null,
    isPinned: hit.row.isPinned,
    cover: hit.coverUrl
      ? { url: hit.coverUrl, isVideo: (hit.coverMime ?? "").startsWith("video/") }
      : null,
    updatedAt: hit.row.updatedAt.toISOString(),
    viewCount: hit.row.viewCount,
    /*
      与 `viewCount` 一起进契约（`ARTICLE` version 6）。列表那一条（`ARTICLE_SUMMARY`）
      没有它 —— 多带不会流出去，少读一列少一次无用读取。
    */
    likeCount: hit.row.likeCount,
    ageRating: hit.row.ageRating,
    expiresAt: hit.row.expiresAt?.toISOString() ?? null,
    watermark: hit.row.watermark,
    license: hit.row.license,
    mlDisclosure: hit.row.mlDisclosure,
    mlDisclosureCustom: hit.row.mlDisclosureCustom,
    customBanner: hit.row.customBanner,
    /*
      ⚠️ 这里**必须投影**，不能裸传 `hit.row.content`。

      库里存的是 Lexical 的 state JSON，而契约对外的 `content` 是 Markdown 文本。
      裸传的话，前台拿到的是一串 JSON，`react-markdown` 会把它当成**一段普通文字**
      原样显示出来 —— 页面上就是一大坨 `{"root":{"children":…`。

      这个漏法很安静：取数、类型、类型检查全都过，只有真的打开一篇文章才看得见。
      列表那两处（`articleRows` / `essayRows`）当时投影了，详情这两处漏了。
    */
    ...(withContent
      ? {
          /*
            ⚠️ 这里**不投影**，把原文交出去。

            先前这里写的是 `bodyToMarkdown(...)`，而投影是**有损的**：提示区、
            照片组、链接卡片、公式这些在 Markdown 里没有对应语法，投影那一步就
            没了。于是详情页渲染出来的是「一篇丢掉了所有富文本元素的 Markdown」
            —— 而它看上去只是比作者写的更朴素，看不出少了什么。

            消费方按 `contentFormat` 决定怎么读它。
          */
          requiresEntitlement: hit.protectedBody,
          content: hit.protectedBody ? "" : hit.row.content,
          contentFormat: hit.row.contentFormat,
          plainText: hit.protectedBody ? "" : bodyToPlainText(hit.row.content, hit.row.contentFormat),
        }
      : {}),
    /*
      SEO 那一组不走 `withContent`。

      它与正文**无关**：一篇文章的分享标题和描述，在列表页那一份数据里也成立。
      放进那个分支的话，`generateMetadata` 那条路（它只需要标题与描述，不需要
      正文）会拿不到它们 —— 而它恰恰是最需要的那一方。
    */
    seoTitle: hit.row.seoTitle,
    seoDescription: hit.row.seoDescription,
  };
}

/** 集合 `id` 有没有取数实现。守卫与门面都问这个。 */
export function adapterFor(id: string): Adapter | null {
  return ADAPTERS[id] ?? null;
}

/** 所有被取数层碰过的表 —— 守卫拿它和 schema 对账。 */
export function claimedTableNames(): string[] {
  return [...new Set(Object.values(ADAPTERS).flatMap((a) => a.tables))].sort();
}
