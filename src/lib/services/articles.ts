import "server-only";

import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";

import {
  ARTICLE_SUMMARY,
  type ArticleSummaryContract,
} from "@/lib/data/collections";
import { project } from "@/lib/data/project";
import { db } from "@/lib/db";
import {
  articleCategories,
  articleRelated,
  articleTags,
  articles,
  categories,
  media,
  tags,
  type Article,
  type ArticleStatus,
  type Category,
  type Media,
} from "@/lib/db/schema";
import {
  ageRatingIds,
  autoExpireAt,
  AUTO_EXPIRE_DAYS,
  type AgeRating,
  type CustomBannerType,
  type MlDisclosure,
} from "@/lib/settings/content";
import {
  ARTICLE_LICENSE_VALUES,
  DEFAULT_ARTICLE_LICENSE,
  type ArticleLicense,
} from "@/lib/license";
import { rehomeOrphanArticles } from "@/lib/services/article-placement";
import { recordRead } from "@/lib/services/traffic";
import { getSettingValue } from "@/lib/services/settings";
import { parseAutoExpireCategories } from "@/lib/validation/article-defaults";
import {
  fail,
  isPgError,
  ok,
  validationFailure,
  violatedConstraint,
  type ActionResult,
} from "@/lib/errors";
import {
  articleInputSchema,
  slugify,
  withNumericSuffix,
} from "@/lib/validation/articles";

/**
 * Data access for articles.
 *
 * The published/draft boundary is enforced here, in SQL, so a caller cannot
 * accidentally expose a draft by forgetting a filter in a component.
 */

/* -------------------------------------------------------------------------- */
/* Slug handling                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Finds a slug that is free, appending -2, -3, … as needed.
 *
 * This is a convenience for the admin, NOT the correctness guarantee — two
 * concurrent requests can both pick the same candidate. The unique index on
 * `articles.slug` is what actually enforces uniqueness; the insert paths below
 * catch its violation and retry.
 */
async function findAvailableSlug(base: string): Promise<string> {
  const taken = await db
    .select({ slug: articles.slug })
    .from(articles)
    .where(
      or(
        eq(articles.slug, base),
        sql`${articles.slug} ~ ${`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-[0-9]+$`}`,
      ),
    );

  if (taken.length === 0) return base;

  const used = new Set(taken.map((row) => row.slug));
  if (!used.has(base)) return base;

  // Walk upwards from 2 until one is free.
  for (let n = 2; n < 1000; n += 1) {
    const candidate = withNumericSuffix(base, n);
    if (!used.has(candidate)) return candidate;
  }

  // Pathological case: fall back to a unique suffix rather than loop forever.
  return `${base}-${Date.now()}`;
}

/**
 * Derives the slug for a new article.
 *
 * A blank slug field means "make one from the title". Titles with no ASCII
 * characters (e.g. Chinese) slugify to an empty string, so those fall back to
 * a timestamp-based slug — still URL-safe, still unique, and the admin can
 * override it in the form.
 */
async function resolveSlug(
  rawSlug: string,
  title: string,
  excludeId?: string,
): Promise<string> {
  const base = rawSlug !== "" ? rawSlug : slugify(title) || `post-${Date.now()}`;

  // When editing, the article's own current slug is not a conflict.
  if (excludeId) {
    const clash = await db
      .select({ id: articles.id })
      .from(articles)
      .where(and(eq(articles.slug, base), ne(articles.id, excludeId)))
      .limit(1);

    if (clash.length === 0) return base;
    return findAvailableSlug(`${base}-2`);
  }

  return findAvailableSlug(base);
}

/* -------------------------------------------------------------------------- */
/* Public reads                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Articles visible to the public.
 *
 * Both conditions matter: `status = 'published'` AND a non-null `publishedAt`.
 * A database CHECK keeps those in lockstep, so this is belt-and-braces, but
 * the query states the invariant explicitly rather than relying on it.
 */
/**
 * 一篇文章连同它的封面媒体行。
 *
 * 列表页要在左侧画封面，而封面是 `articles.cover_media_id` 指向 `media` 的外键 ——
 * 只有文章行本身拿不到地址，还得再查一次媒体表。所以凡是**画列表**的查询都顺手
 * leftJoin 一次，把地址一并带回来；没有封面时 `cover` 是 null，由页面按设置决定
 * 呈现什么。
 *
 * 不用「只查 id，页面再按需补」那种写法：那会在页面里变成对每一行各查一次，也就是
 * 列表页最容易长出来的 N+1。
 */
export type ArticleWithCover = Article & { cover: Media | null };

/**
 * 列表行里的一个分类。够画链接、够显示名字。
 */
export type ArticleListCategory = {
  id: string;
  name: string;
  slug: string;
};

/**
 * 列表行里的一个标签。
 *
 * 只带名字：标签无独立页面，点进去无处可去，因此不需要 slug。
 */
export type ArticleListTag = {
  id: string;
  name: string;
};

/**
 * 公开文章列表的一行。
 *
 * 在 `ArticleSummaryContract` 之上追加四项。契约版本因此不变 —— `ARTICLE_SUMMARY`
 * 的读者（sitemap、首页、搜索）不需要计数与分类归属；为列表页把四项并入契约，
 * 等于让每一个读者都多背几列。
 *
 * `categories` 与 `tags` 由批量查询填充（见 `toListEntries`）：列表页最常见
 * 的性能问题是逐篇再查一次分类与标签，而该问题在数据量小时无法察觉。
 */
export type ArticleListEntry = ArticleSummaryContract & {
  viewCount: number;
  likeCount: number;
  categories: ArticleListCategory[];
  tags: ArticleListTag[];
};

/**
 * 一行「文章 + 封面媒体」→ 文章列表契约。
 *
 * ── 为什么这个函数在 services 里，而不是走 `lib/data` 的 `list`
 * ────────────────────────────────────────────────────────────────────────
 * 这里两处调用（`/posts` 的 offset + total、分类页的 join）是**复杂查询** ——
 * 游标分页那条通用路径表达不了。按 `docs/data-contract.md` 的判据，复杂查询留在
 * 各域自己的函数里，只是**返回契约类型**。
 *
 * ⚠️ 裁剪仍然只发生在 `project.ts` 一处：这个函数只负责**值的形状**
 * （`Date` → ISO 字符串、`Media` 行 → `{ url, isVideo }`），键的取舍交给 `project`。
 * 别在这里直接 hand-build 一个字面对象返回 —— 那会多出第二个裁剪点。
 */
function toSummaryContract(row: {
  article: Article;
  cover: Media | null;
}): ArticleSummaryContract {
  return project(ARTICLE_SUMMARY, {
    id: row.article.id,
    slug: row.article.slug,
    title: row.article.title,
    excerpt: row.article.excerpt,
    publishedAt: row.article.publishedAt?.toISOString() ?? null,
    isPinned: row.article.isPinned,
    updatedAt: row.article.updatedAt.toISOString(),
    // 「是不是视频」在这里判断完，外面拿到的是结论，不是 `mimeType`。
    cover: row.cover
      ? { url: row.cover.url, isVideo: row.cover.mimeType.startsWith("video/") }
      : null,
  });
}

/**
 * 一批「文章 + 封面媒体」转列表行，分类与标签各用一次查询补齐。
 *
 * 两批 id 一起传进来，是为了让置顶区与普通区分开取数之后仍然只有两次补充查询：
 * 各自调用一次的话，同一页会多出两次往返，而该函数存在的理由正是消灭「逐篇查」。
 */
async function toListEntries(
  rows: readonly { article: Article; cover: Media | null }[],
): Promise<ArticleListEntry[]> {
  if (rows.length === 0) return [];

  const articleIds = rows.map((row) => row.article.id);

  const [categoryRows, tagRows] = await Promise.all([
    db
      .select({
        articleId: articleCategories.articleId,
        id: categories.id,
        name: categories.name,
        slug: categories.slug,
      })
      .from(articleCategories)
      .innerJoin(categories, eq(categories.id, articleCategories.categoryId))
      .where(inArray(articleCategories.articleId, articleIds))
      // 与单篇的 `categoriesForArticle` 同一顺序：先按分类排序，再按名字。
      .orderBy(asc(categories.sortOrder), asc(categories.name)),
    db
      .select({
        articleId: articleTags.articleId,
        id: tags.id,
        name: tags.name,
      })
      .from(articleTags)
      .innerJoin(tags, eq(tags.id, articleTags.tagId))
      .where(inArray(articleTags.articleId, articleIds))
      .orderBy(asc(tags.name)),
  ]);

  const categoriesByArticle = new Map<string, ArticleListCategory[]>();
  for (const row of categoryRows) {
    const list = categoriesByArticle.get(row.articleId) ?? [];
    list.push({ id: row.id, name: row.name, slug: row.slug });
    categoriesByArticle.set(row.articleId, list);
  }

  const tagsByArticle = new Map<string, ArticleListTag[]>();
  for (const row of tagRows) {
    const list = tagsByArticle.get(row.articleId) ?? [];
    list.push({ id: row.id, name: row.name });
    tagsByArticle.set(row.articleId, list);
  }

  return rows.map((row) => ({
    ...toSummaryContract(row),
    viewCount: row.article.viewCount,
    likeCount: row.article.likeCount,
    categories: categoriesByArticle.get(row.article.id) ?? [],
    tags: tagsByArticle.get(row.article.id) ?? [],
  }));
}

/**
 * 「草稿在这一侧看不见」——**这一条规则只写在这里一次。**
 *
 * 两个条件都写着（`status` 与 `published_at`）：数据库那条 CHECK 保证它们不会矛盾，
 * 但这是**页面**依赖的事实，不该靠一条远处的约束去推。
 */
function visibleArticles() {
  return and(eq(articles.status, "published"), isNotNull(articles.publishedAt));
}

/** 列表所需的一行：文章连同封面媒体。附加条件与可见性取交集。 */
function articleRows(condition?: SQL) {
  return db
    .select({ article: articles, cover: media })
    .from(articles)
    .leftJoin(media, eq(media.id, articles.coverMediaId))
    .where(and(visibleArticles(), condition));
}

/*
  ⚠️ `listPublishedArticles` 已经删掉 —— 首页与 sitemap 都改走 `lib/data` 了。
  它最后两个调用方分别是：
    · 首页 → `list(ARTICLE_SUMMARY, { limit: 3 })`
    · sitemap → `list(ARTICLE_SUMMARY, { limit: SITEMAP_ARTICLE_LIMIT })`
  两条都只需要列表契约里的字段（sitemap 要的 `updatedAt` 现在也在契约里）。
*/

/**
 * 公开文章列表的一段，外加总数，置顶单独成组。
 *
 * 返回三段而不是一个数组：置顶要画在独立的区域里，而「普通行」的分页只算非置顶。
 * 把置顶混在同一个数组里、再在页面上按 `isPinned` 拆开，会让 `total` 与「继续加载」
 * 的余量都算不清 —— 置顶每一页都出现，却不该被重复计数。
 *
 * 置顶全量返回，不设上限：置顶由站主挑选，给一个上限只会在某天悄悄少显示
 * 一篇。普通行仍然按窗口分页，`total` 只数非置顶。
 */
export async function listPublishedArticlesPage(
  offset: number,
  limit: number,
): Promise<{
  pinned: ArticleListEntry[];
  items: ArticleListEntry[];
  total: number;
}> {
  const [pinnedRows, itemRows, countRow] = await Promise.all([
    articleRows(eq(articles.isPinned, true)).orderBy(
      // 值越小越靠前；同一等级里新发布的先出现。
      asc(articles.pinLevel),
      desc(articles.publishedAt),
    ),
    articleRows(eq(articles.isPinned, false))
      .orderBy(desc(articles.publishedAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ value: count() })
      .from(articles)
      .where(and(visibleArticles(), eq(articles.isPinned, false))),
  ]);

  // 两组一起补齐分类与标签，再按原来的分界切开 —— 置顶区与普通区因此各只多一次
  // 查询，而不会随行数增长。
  const entries = await toListEntries([...pinnedRows, ...itemRows]);

  return {
    pinned: entries.slice(0, pinnedRows.length),
    items: entries.slice(pinnedRows.length),
    total: countRow[0]?.value ?? 0,
  };
}

/*
  ⚠️ `getPublishedArticleBySlug` 已经删掉 —— 详情页改走 `get(ARTICLE, slug)`。
  行级过滤（`status = published` + `publishedAt is not null`）现在写在
  `lib/data/adapters.ts` 的 SQL 里，草稿同样 404。它原来那两个调用方
  （`generateMetadata` 与页面体）现在都调同一个 `get`，由 React 的 `cache()` 收成一次查询。
*/

/**
 * 一个分类，以及它下面**已发布**的文章。分类不存在时是 null。
 *
 * 分类本身没有状态（不像文章有草稿），所以判空只看 slug 找不找得到。反过来，分类下的
 * 文章只取已发布的 —— 草稿不该因为被分到了某个分类就出现在公开页上。
 *
 * 返回分类和文章两样，而不是只返回文章：前台分类页要显示分类名与说明，再单独查一次
 * 分类表就多一次往返，而调用方拿不到分类时也无从判断「这个分类不存在」与「这个分类
 * 还没有文章」的区别 —— 后者应当是一个空列表加一句说明，而不是 404。
 */
export async function listPublishedArticlesByCategorySlug(
  slug: string,
  limit?: number,
): Promise<{ category: Category; articles: ArticleListEntry[] } | null> {
  const [category] = await db
    .select()
    .from(categories)
    .where(eq(categories.slug, slug))
    .limit(1);

  if (!category) return null;

  const query = db
    .select({ article: articles, cover: media })
    .from(articles)
    .innerJoin(
      articleCategories,
      eq(articleCategories.articleId, articles.id),
    )
    .leftJoin(media, eq(media.id, articles.coverMediaId))
    .where(
      and(
        eq(articleCategories.categoryId, category.id),
        eq(articles.status, "published"),
        isNotNull(articles.publishedAt),
      ),
    )
    .orderBy(desc(articles.publishedAt));

  const rows = limit ? await query.limit(limit) : await query;

  /*
    分类页不拆置顶：该页的题面就是「该分类里有哪些文章」，把置顶单独抽到上面会让
    按分类阅读断成两截。置顶仍留在按发布时间排的同一个列表里。
  */
  return { category, articles: await toListEntries(rows) };
}

/**
 * 记一次观看。**这是一条匿名可调的写路径**，理由与边界写在 `actions/views.ts`。
 *
 * ── 必须是原子的自增，不能读出再写回 ────────────────────────────────────
 * `.set({ viewCount: someNumber })` 是 load-modify-write：两个人同时打开同一篇文章
 * 时，后写的会把先写的覆盖掉，两万次观看可能只涨到几千。这里的表达式由数据库自己
 * 计算 `view_count + 1`，两次并发各自生效。
 *
 * 所以它**不能**复用 `patchArticleMeta` —— 那个函数做的是把字面值写进某一列，语义上
 * 就是「把这个字段设成 X」，用在这里会丢更新。
 *
 * 只命中已发布的文章：草稿不该有观看数，而它的公开页本来就是 404。
 */
export async function recordArticleView(
  slug: string,
): Promise<ActionResult<{ views: number }>> {
  const [row] = await db
    .update(articles)
    .set({ viewCount: sql`${articles.viewCount} + 1` })
    .where(
      and(
        eq(articles.slug, slug),
        eq(articles.status, "published"),
        isNotNull(articles.publishedAt),
      ),
    )
    .returning({ views: articles.viewCount });

  if (!row) return fail("NOT_FOUND", "文章不存在。");

  /*
    推流优化的阅读事件（0.40）。与上面该次自增是两件事：自增是页面上的累计数字
    （权威），事件是带时间维度的统计素材。后者失败不影响前者 —— 见 `recordRead`
    里该条「只在写入侧吞异常」的取舍。
  */
  await recordRead(`/posts/${slug}`);

  return ok(row);
}

/* -------------------------------------------------------------------------- */
/* Dashboard reads                                                            */
/* -------------------------------------------------------------------------- */

/** Every article, newest first. Dashboard use only. */
export async function listAllArticles(): Promise<Article[]> {
  return db.select().from(articles).orderBy(desc(articles.updatedAt));
}

/**
 * 最近编辑的若干篇，只取概览真正会画出来的四列。
 *
 * 与 `listAllArticles` 的差别不只是 LIMIT。后者用的是不带列的 `select()`，会把
 * `content` 一起拉回来 —— 概览只为显示五个标题，却因此把全站文章的正文搬了一遍。
 * 实测（os-lab，一次压测的查询日志）：每个请求都会打一次取全文的语句。
 *
 * 另外刻意不缓存：文章读取要看发起请求的人是谁（私密、草稿、单篇随笔的可见性均由
 * 请求者决定），而跨请求共享的缓存会抹掉该判断 —— 见 lib/cache-tags.ts 记的三次
 * 泄漏。要省的是查询本身，不是把结果缓存起来。
 */
export async function listRecentArticles(limit = 5) {
  return db
    .select({
      id: articles.id,
      title: articles.title,
      status: articles.status,
      updatedAt: articles.updatedAt,
    })
    .from(articles)
    .orderBy(desc(articles.updatedAt))
    .limit(limit);
}

/**
 * 后台列表用：每篇文章连同它的封面媒体行。
 *
 * `leftJoin` 而不是在页面里对每行再查一次 media —— 后者是 N+1，而这正是列表页最容易
 * 变成慢查询的地方。封面是 `set null` 外键，所以没有封面时 `cover` 是 null，页面据此
 * 渲染占位。
 *
 * 与 `listAllArticles` 并存而不是替换它：后台概览只要最近五条、且不显示封面，
 * 让它白 join 一张表没有意义。
 */
export async function listAllArticlesWithCovers(): Promise<
  ArticleWithCover[]
> {
  const rows = await db
    .select({ article: articles, cover: media })
    .from(articles)
    .leftJoin(media, eq(media.id, articles.coverMediaId))
    .orderBy(desc(articles.updatedAt));

  return rows.map((row) => ({ ...row.article, cover: row.cover }));
}

/** Any article by id, draft or published. Dashboard use only. */
export async function getArticleById(id: string): Promise<Article | null> {
  if (!z.uuid().safeParse(id).success) return null;

  const [row] = await db
    .select()
    .from(articles)
    .where(eq(articles.id, id))
    .limit(1);

  return row ?? null;
}

export type ArticleCounts = { total: number; published: number; draft: number };

export async function getArticleCounts(): Promise<ArticleCounts> {
  const [row] = await db
    .select({
      total: count(),
      published: sql<number>`count(*) filter (where ${articles.status} = 'published')`.mapWith(
        Number,
      ),
      draft: sql<number>`count(*) filter (where ${articles.status} = 'draft')`.mapWith(
        Number,
      ),
    })
    .from(articles);

  return row ?? { total: 0, published: 0, draft: 0 };
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

export type ArticleWriteInput = {
  title: string;
  slug: string;
  excerpt?: string;
  /** SEO 标题。留空时由「标题 + 站点名」拼。 */
  seoTitle?: string;
  /** SEO 描述。留空时依次退回摘要、正文首段。 */
  seoDescription?: string;
  content: string;
  status: ArticleStatus;
  /**
   * 正文的存储表示。**必填。**
   *
   * ⚠️ 先前这里没有它，服务里写死了 `"lexical"` —— 于是任何非编辑器的调用方
   * 传一段 Markdown 会被当成 Lexical state 存库，读的时候投影失败、静默变成
   * 空串。必填是为了让编译器把每一个调用点都逼出来。理由见
   * `lib/validation/content-format.ts`。
   */
  contentFormat: "markdown" | "lexical";
};

/** Normalises parsed form input into the shape the database expects. */
function toRow(data: z.infer<typeof articleInputSchema>, slug: string) {
  return {
    title: data.title,
    slug,
    excerpt: data.excerpt ?? null,
    seoTitle: data.seoTitle ?? null,
    seoDescription: data.seoDescription ?? null,
    content: data.content,
    /*
      正文一律由富文本编辑器产出，所以写入的一定是 Lexical state。

      ⚠️ 这一列漏写不会报错 —— 它会落到建表时的默认值 `markdown`，于是取数层
      按 Markdown 原样交出去，而编辑器拿到它去 `JSON.parse` 就崩在新建流程上。
      症状（`Unexpected token '#'`）与根因（一个没写的列）隔得很远。
    */
    contentFormat: data.contentFormat,
    status: data.status,
    // Published articles get a date; drafts explicitly get NULL. This mirrors
    // the CHECK constraint so the two can never disagree.
    publishedAt: data.status === "published" ? new Date() : null,
  };
}

export async function createArticle(
  input: unknown,
): Promise<ActionResult<Article>> {
  const parsed = articleInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;
  const slug = await resolveSlug(data.slug, data.title);

  /*
    站点策略里的三项内容默认值。`toRow` 不管这三列，它们本来会落到数据库的列默认值；
    这里显式覆盖一次，好让「新文章默认长什么样」由设置说了算，而不是由建表语句说了算。
  */
  const defaults = await autoContentDefaults();

  try {
    /*
      插入与「补默认分类」放在一个事务里。

      新建文章是绕过 `setArticleCategories` 的路径 —— 它直接插入一行 articles，而那
      张关联表此时还是空的。让这一对在同一个事务里落地，才不会出现「文章已存在、分类
      归属补到一半」的中间态。
    */
    const row = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(articles)
        .values({ ...toRow(data, slug), ...defaults })
        .returning();

      await rehomeOrphanArticles(tx);
      return created;
    });

    return ok(row);
  } catch (error) {
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "articles_slug_unique") {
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
 * Updates an article, optionally changing its status.
 *
 * Status transitions:
 *   draft → published   sets `publishedAt` to now
 *   published → draft   clears `publishedAt`
 *   published → published, draft → draft  preserve the existing date
 *
 * Re-publishing a previously published article keeps its original date only if
 * it never left `published`; a round-trip through draft deliberately gets a
 * fresh date, because `publishedAt` means "when this version went live".
 */
export async function updateArticle(
  id: string,
  input: unknown,
): Promise<ActionResult<Article>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That article does not exist.");
  }

  const parsed = articleInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;

  const existing = await getArticleById(id);
  if (!existing) return fail("NOT_FOUND", "That article does not exist.");

  const slug = await resolveSlug(data.slug, data.title, id);

  const becomingPublished =
    data.status === "published" && existing.status !== "published";
  const becomingDraft =
    data.status === "draft" && existing.status !== "draft";

  const publishedAt = becomingPublished
    ? new Date()
    : becomingDraft
      ? null
      : existing.publishedAt;

  try {
    const [row] = await db
      .update(articles)
      .set({
        title: data.title,
        slug,
        excerpt: data.excerpt ?? null,
        seoTitle: data.seoTitle ?? null,
        seoDescription: data.seoDescription ?? null,
        content: data.content,
        // 同 `toRow`：正文来自编辑器，一律按 Lexical state 记。
        contentFormat: data.contentFormat,
        status: data.status,
        publishedAt,
        updatedAt: new Date(),
      })
      .where(eq(articles.id, id))
      .returning();

    if (!row) return fail("NOT_FOUND", "That article no longer exists.");

    return ok(row);
  } catch (error) {
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "articles_slug_unique") {
      return fail(
        "DUPLICATE_SLUG",
        `The slug "${slug}" is already in use. Choose another.`,
        { slug: ["This slug is already taken."] },
      );
    }
    throw error;
  }
}

/** Fields a partial update may touch. */
export type ArticlePatch = Partial<
  Pick<
    ArticleWriteInput,
    | "title"
    | "slug"
    | "excerpt"
    | "seoTitle"
    | "seoDescription"
    | "content"
    | "contentFormat"
    | "status"
  >
>;

/**
 * Updates a subset of an article's fields.
 *
 * Used by the editor's save-on-blur, where only one field changed and the rest
 * of the form is not being submitted.
 *
 * The patch is merged onto the row as stored and the *result* is then run
 * through the same schema as a full update. That ordering matters: validating
 * only the incoming patch would let a caller save a title that is fine on its
 * own while the article as a whole violates a constraint — and the database
 * CHECK would then surface as a 500 instead of a field error.
 */
export async function patchArticle(
  id: string,
  patch: ArticlePatch,
): Promise<ActionResult<Article>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "文章不存在。");
  }

  const existing = await getArticleById(id);
  if (!existing) return fail("NOT_FOUND", "文章不存在。");

  // `undefined` means "leave alone"; an explicitly empty string is a real
  // value the user typed, so `??` would be wrong here.
  const merged = {
    title: patch.title !== undefined ? patch.title : existing.title,
    slug: patch.slug !== undefined ? patch.slug : existing.slug,
    excerpt:
      patch.excerpt !== undefined
        ? patch.excerpt
        : (existing.excerpt ?? undefined),
    seoTitle:
      patch.seoTitle !== undefined
        ? patch.seoTitle
        : (existing.seoTitle ?? undefined),
    seoDescription:
      patch.seoDescription !== undefined
        ? patch.seoDescription
        : (existing.seoDescription ?? undefined),
    content: patch.content !== undefined ? patch.content : existing.content,
    /*
      ⚠️ 合并的判据是「**这次动没动正文**」，与随笔那边同一条。

      与 `content` 一起写，不能只在 `toRow` 里写 —— 漏了它的表现是：改一次保存
      之后格式标记仍是旧值，而正文已经是另一种格式了。
    */
    contentFormat:
      patch.contentFormat !== undefined
        ? patch.contentFormat
        : existing.contentFormat,
    status: patch.status !== undefined ? patch.status : existing.status,
  };

  return updateArticle(id, merged);
}

/**
 * Changes only the status of an existing article.
 *
 * Separate from `updateArticle` so the list page can publish or unpublish with
 * a single click without round-tripping the whole Markdown body through a form.
 */
export async function setArticleStatus(
  id: string,
  status: ArticleStatus,
): Promise<ActionResult<Article>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That article does not exist.");
  }

  if (status !== "draft" && status !== "published") {
    return fail("VALIDATION", "Unknown article status.");
  }

  const existing = await getArticleById(id);
  if (!existing) return fail("NOT_FOUND", "That article does not exist.");

  if (existing.status === status) {
    return ok(existing);
  }

  const publishedAt = status === "published" ? new Date() : null;

  const [row] = await db
    .update(articles)
    .set({ status, publishedAt, updatedAt: new Date() })
    .where(eq(articles.id, id))
    .returning();

  if (!row) return fail("NOT_FOUND", "That article no longer exists.");

  /*
    发布之后再按设置补一次有效期。

    放在这里而不是 `setArticleStatus` 的调用方：发布是一个动作，而「发布之后该不该有
    一个有效期」是这个动作的一部分。放在 Action 里的话，任何别处调用这个服务的地方都会
    漏掉它。
  */
  if (status === "published" && publishedAt) {
    await applyAutoExpire(id, publishedAt, await categoryIdsForArticle(id));
  }

  // 回来重新读一次：`applyAutoExpire` 可能刚写入了有效期，而返回值要反映最终状态。
  return ok((await getArticleById(id)) ?? row);
}

/**
 * Permanently deletes an article.
 *
 * Hard delete: this project has no soft-delete convention, and introducing one
 * silently would change what every existing query means. The dashboard requires
 * an explicit confirmation before calling this.
 */
export async function deleteArticle(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "That article does not exist.");
  }

  const deleted = await db
    .delete(articles)
    .where(eq(articles.id, id))
    .returning({ id: articles.id });

  if (deleted.length === 0) {
    return fail("NOT_FOUND", "That article does not exist.");
  }

  return ok({ id });
}

/* -------------------------------------------------------------------------- */
/* 展示与声明字段                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 编辑器右侧栏里那些字段。
 *
 * 与 `ArticlePatch` 分开，而不是把十来个字段一起塞进去，因为两者的**保存时机不同**：
 * 标题、slug、摘要、正文走失焦自动保存，改一个词就要落一次库；而这些字段是用户在一个
 * 控件上做的一次明确选择（打开一个开关、选一个档位），改完就该生效。
 *
 * 混在一起的话，每次正文自动保存都会把这些字段一并写回 —— 那不仅多余，还会与用户正在
 * 操作的那个控件打架（他刚点开置顶，一次正文失焦又把旧值写了回去）。
 */
export type ArticleMetaPatch = {
  /**
   * 手动指定发布时间。
   *
   * **只有已发布的文章能改** —— 数据库有一条 CHECK 要求「草稿没有发布时间、已发布的
   * 必须有」。允许给草稿设一个时间，写库时会撞上那条约束并以 500 的形式冒出来；在这里
   * 先拦一次，才能给出一句能读的提示。
   */
  publishedAt?: Date;
  coverMediaId?: string | null;
  /**
   * 这一篇采用的许可协议。`"none"` 是「不附声明」—— 它是**一个取值**，不是「没设」。
   *
   * 想清空它只能显式传 `"none"`；`undefined` 在这里仍然是「不动它」（见下面那段
   * `changes` 的说明）。
   */
  license?: ArticleLicense;
  watermark?: boolean;
  isPinned?: boolean;
  pinLevel?: number;
  expiresAt?: Date | null;
  ageRating?: AgeRating;
  mlDisclosure?: MlDisclosure;
  mlDisclosureCustom?: string;
  customBanner?: { type: CustomBannerType; content: string } | null;
  /*
    摘要与 SEO。与随笔那条同名同义。

    `null` 与空串都表示「清掉我自己写的那个，回到兜底」—— 兜底是「标题 + 站点名」
    与「摘要 / 正文首段」。所以它不表示「这一项没有」，而是「交给默认规则」。
  */
  excerpt?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
};

/**
 * 置顶等级的取值范围。
 *
 * 只需要比大小，不需要精确到个位以外的量级。给一个明确的边界是因为它是一个会被排序的
 * 整数列：没有边界的话，一个手滑输入的 1e15 会把所有文章永久压在下面。
 */
const PIN_LEVEL_MIN = -9999;
const PIN_LEVEL_MAX = 9999;

/** 自定义横幅与自定义说明的字数上限。它们都会渲染在正文上方，不该无限长。 */
const MAX_BANNER_LENGTH = 500;
const MAX_ML_CUSTOM_LENGTH = 300;

export async function patchArticleMeta(
  id: string,
  patch: ArticleMetaPatch,
): Promise<ActionResult<Article>> {
  if (!z.uuid().safeParse(id).success) {
    return fail("NOT_FOUND", "文章不存在。");
  }

  if (
    patch.pinLevel !== undefined &&
    (!Number.isInteger(patch.pinLevel) ||
      patch.pinLevel < PIN_LEVEL_MIN ||
      patch.pinLevel > PIN_LEVEL_MAX)
  ) {
    return fail(
      "VALIDATION",
      `置顶等级需要是 ${PIN_LEVEL_MIN} 到 ${PIN_LEVEL_MAX} 之间的整数。`,
    );
  }

  if (
    patch.mlDisclosureCustom !== undefined &&
    patch.mlDisclosureCustom.length > MAX_ML_CUSTOM_LENGTH
  ) {
    return fail("VALIDATION", `自定义说明最多 ${MAX_ML_CUSTOM_LENGTH} 个字符。`);
  }

  if (patch.publishedAt !== undefined) {
    if (Number.isNaN(patch.publishedAt.getTime())) {
      return fail("VALIDATION", "发布时间的格式不正确。");
    }

    const current = await getArticleById(id);
    if (!current) return fail("NOT_FOUND", "文章不存在。");

    if (current.status !== "published") {
      return fail(
        "VALIDATION",
        "草稿没有发布时间。先发布这篇文章，再调整它的发布时间。",
      );
    }
  }

  if (
    patch.customBanner !== undefined &&
    patch.customBanner !== null &&
    patch.customBanner.content.length > MAX_BANNER_LENGTH
  ) {
    return fail("VALIDATION", `横幅内容最多 ${MAX_BANNER_LENGTH} 个字符。`);
  }

  /*
    只写传进来的那些键。

    `undefined` 在这里是「不动它」而不是「设成空」—— 用户点了一下「置顶」开关，不该
    顺手把置顶等级也重置一遍。
  */
  const changes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) changes[key] = value;
  }

  /*
    ⚠️ 摘要与 SEO 这三项要把空串换成 NULL。

    其余字段不换（`license` 那种是枚举，`watermark` 那种是布尔，`publishedAt`
    那种是日期，都不存在「空串」这回事），而这三项在表单上是文本框 —— 作者清空它
    给的是空串。

    不换的代价不是显示问题，而是**同一件事在两张表里存成了两种样子**：随笔那边
    落 NULL，文章这边落 `""`。读的都是「空的就不显示」，所以谁都看不出来，直到
    有人写一条 `WHERE seo_title IS NULL` 的查询去数「有多少篇没填」。
  */
  for (const key of ["excerpt", "seoTitle", "seoDescription"] as const) {
    const value = changes[key];

    if (typeof value === "string" && value.trim() === "") changes[key] = null;
    else if (typeof value === "string") changes[key] = value.trim();
  }

  if (Object.keys(changes).length === 0) {
    const current = await getArticleById(id);
    return current ? ok(current) : fail("NOT_FOUND", "文章不存在。");
  }

  try {
    const [row] = await db
      .update(articles)
      .set(changes)
      .where(eq(articles.id, id))
      .returning();

    if (!row) return fail("NOT_FOUND", "文章不存在。");
    return ok(row);
  } catch (error) {
    console.error("[articles] 更新展示字段失败:", error);
    return fail("UNKNOWN", "保存失败，请重试。");
  }
}

/* -------------------------------------------------------------------------- */
/* 分类与关联阅读                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 把一篇文章的分类整体设成 `categoryIds`。
 *
 * 与标签一样是**集合替换**而不是增量：编辑器提交的是「这篇现在属于哪些分类」这个完整
 * 状态，于是重复调用是幂等的。一个事务里删旧、插新。
 *
 * 提交空集合**不会**让文章变成无分类 —— 那是一个不允许存在的状态，会由系统默认分类
 * 兜底。返回值因此是回读出来的实际归属数，不是入参的长度。
 */
export async function setArticleCategories(
  articleId: string,
  categoryIds: readonly string[],
): Promise<ActionResult<{ count: number }>> {
  if (!z.uuid().safeParse(articleId).success) {
    return fail("NOT_FOUND", "文章不存在。");
  }

  // 去重：同一个分类被提交两次会在复合主键上撞车。
  const unique = [...new Set(categoryIds)];

  try {
    const count = await db.transaction(async (tx) => {
      await tx
        .delete(articleCategories)
        .where(eq(articleCategories.articleId, articleId));

      if (unique.length > 0) {
        await tx
          .insert(articleCategories)
          .values(unique.map((categoryId) => ({ articleId, categoryId })))
          /*
            分类可能刚好被别处删掉了。`onConflictDoNothing` 只挡重复，挡不住悬空外键 ——
            那种情况会抛错并回滚整个事务，于是「保存分类」因为一个已经被删的分类而失败。
            真正的保护是下面的 catch：把外键错误变成一句人话。
          */
          .onConflictDoNothing();
      } else {
        /*
          提交的是空集合 —— 「这篇文章没有任何分类」不是一个允许存在的状态：那样的文章
          在按分类浏览时没有任何入口能到达。交给默认分类兜底。

          注意这个兜底是**全局**的（见 `rehomeOrphanArticles`）：它维护的是一条不变量，
          不是对当前这一篇的特殊照顾。正常情况下除了刚被清空的这一篇不会有别的孤儿。
        */
        await rehomeOrphanArticles(tx);
      }

      /*
        回读一次实际归属，而不是把 `unique.length` 报上去。两者在「提交了空集合」这条
        路径上不同：那时插了 0 行，但兜底逻辑刚给它挂上了默认分类 —— 报 0 会让调用方
        以为这篇文章仍然没有分类。
      */
      const rows = await tx
        .select({ categoryId: articleCategories.categoryId })
        .from(articleCategories)
        .where(eq(articleCategories.articleId, articleId));

      return rows.length;
    });

    return ok({ count });
  } catch (error) {
    if (isPgError(error) && violatedConstraint(error)?.includes("category_id")) {
      return fail("VALIDATION", "选中的分类里有已经被删除的，请刷新后重试。");
    }
    console.error("[articles] 保存分类失败:", error);
    return fail("UNKNOWN", "保存分类时出错，请重试。");
  }
}

/**
 * 某篇文章的分类，完整行，按分类的排序规则排。
 *
 * 与 `categoryIdsForArticle` 并存：那个是给编辑器回填勾选状态用的（只要 id），这个是
 * 给前台展示用的（要名字与 slug 才能画链接）。合成一个函数会让其中一边白查几列。
 */
export async function categoriesForArticle(
  articleId: string,
): Promise<Category[]> {
  const rows = await db
    .select({ category: categories })
    .from(articleCategories)
    .innerJoin(categories, eq(categories.id, articleCategories.categoryId))
    .where(eq(articleCategories.articleId, articleId))
    .orderBy(asc(categories.sortOrder), asc(categories.name));

  return rows.map((row) => row.category);
}

/** 某篇文章的分类 id。 */
export async function categoryIdsForArticle(
  articleId: string,
): Promise<string[]> {
  const rows = await db
    .select({ categoryId: articleCategories.categoryId })
    .from(articleCategories)
    .where(eq(articleCategories.articleId, articleId));

  return rows.map((row) => row.categoryId);
}

/**
 * 把一篇文章的关联阅读整体设成 `relatedIds`。有方向，不写反向。
 */
export async function setArticleRelated(
  articleId: string,
  relatedIds: readonly string[],
): Promise<ActionResult<{ count: number }>> {
  if (!z.uuid().safeParse(articleId).success) {
    return fail("NOT_FOUND", "文章不存在。");
  }

  // 自己关联自己会被数据库的 CHECK 拒掉，这里先挡一次，好给出一句能读的提示。
  const unique = [...new Set(relatedIds)].filter((id) => id !== articleId);

  try {
    await db.transaction(async (tx) => {
      await tx
        .delete(articleRelated)
        .where(eq(articleRelated.articleId, articleId));

      if (unique.length > 0) {
        await tx.insert(articleRelated).values(
          unique.map((relatedId, index) => ({
            articleId,
            relatedId,
            sortOrder: index,
          })),
        );
      }
    });

    return ok({ count: unique.length });
  } catch (error) {
    console.error("[articles] 保存关联阅读失败:", error);
    return fail("UNKNOWN", "保存关联阅读时出错，请重试。");
  }
}

/** 某篇文章关联的那些文章，按作者排的顺序。 */
export async function relatedForArticle(articleId: string): Promise<Article[]> {
  const rows = await db
    .select({ article: articles })
    .from(articleRelated)
    .innerJoin(articles, eq(articles.id, articleRelated.relatedId))
    .where(eq(articleRelated.articleId, articleId))
    .orderBy(articleRelated.sortOrder);

  return rows.map((row) => row.article);
}

/**
 * 按标题搜已发布的文章，供关联阅读的选择器用。
 *
 * 只搜已发布的：关联一篇草稿，读者点过去会得到 404 —— 那是一个作者在编辑器里看不出
 * 来的问题，因为对他自己而言那篇文章一直都在。
 */
export async function searchPublishedArticles(
  query: string,
  excludeId: string | null,
  limit = 10,
): Promise<Article[]> {
  const trimmed = query.trim();

  return db
    .select()
    .from(articles)
    .where(
      and(
        eq(articles.status, "published"),
        excludeId ? ne(articles.id, excludeId) : undefined,
        trimmed === ""
          ? undefined
          : sql`${articles.title} ilike ${`%${trimmed.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`,
      ),
    )
    .orderBy(desc(articles.publishedAt))
    .limit(limit);
}

/* -------------------------------------------------------------------------- */
/* 新文章的默认值                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 三项内容默认值：版权声明、水印、适龄档位。
 *
 * ── 为什么在**新建**时应用，而不是发布时 ────────────────────────────────
 * 有效期那条规则在发布时算（见下面的 `applyAutoExpire`），因为它要以 `publishedAt`
 * 为起点 —— 那个时刻在发布之前根本不存在。这三项与发布日期无关，它们回答的是
 * 「这个站点的新文章默认长什么样」。
 *
 * 放在新建时应用，作者在编辑器的侧栏里**看得见**它们已经按站点策略勾好了，也就有机会
 * 在发布之前改掉。若改成发布那一刻才写，同样的规则会在按下按钮的瞬间悄悄生效，作者直到
 * 重新加载才会发现 —— 而在此之前他一直看着的是一份「没勾」的样子。
 *
 * 注册表里那句「已有文章不受影响」也正好由这个位置保证：这条路径只在插入时跑一次。
 * 反过来说，开关打开之前建好的草稿不会补上这些值 —— 这是承诺的一部分。
 *
 * 适龄档位单独校验一次：它来自设置表，是一个字符串，而数据库那一列是枚举。一个不认识的
 * 值直接写到插入语句里会变成一个数据库错误，而不是一条清晰的提示。
 */
async function autoContentDefaults(): Promise<{
  license: ArticleLicense;
  watermark: boolean;
  ageRating: AgeRating;
}> {
  const [autoLicense, license, watermark, ageRating] = await Promise.all([
    getSettingValue<boolean>("posts.autoLicense", false),
    getSettingValue<unknown>("posts.defaultLicense", DEFAULT_ARTICLE_LICENSE),
    getSettingValue<boolean>("posts.autoWatermark", false),
    getSettingValue<unknown>("posts.autoAgeRating", "all"),
  ]);

  return {
    /*
      ⚠️ 这里必须把「要不要附」那个开关也读上。

      注册表里 `posts.defaultLicense` 挂了 `visibleWhen: { key: "posts.autoLicense",
      equals: true }` —— 那个门的语义就是「开关关着时这一项不起作用」。只读下面那一项
      的话，开关会变成一个**没有读取方的设置**：站主把它关掉，新建的文章照样带着声明，
      而界面上那个门只是把选择器藏起来了。这正是注册表里反复写的那条
      「没有读取方的设置项不要注册」。

      认不出的取值落回 `"none"`，与适龄档位那条同样的道理：设置表里存的是字符串，
      而这里要交给一个枚举列。不校验的话，一个被手改坏的值会变成插入时的数据库错误，
      而不是「这一项按默认来」。
    */
    license: autoLicense
      ? ARTICLE_LICENSE_VALUES.includes(license as ArticleLicense)
        ? (license as ArticleLicense)
        : DEFAULT_ARTICLE_LICENSE
      : DEFAULT_ARTICLE_LICENSE,
    watermark,
    ageRating:
      typeof ageRating === "string" &&
      (ageRatingIds as readonly string[]).includes(ageRating)
        ? (ageRating as AgeRating)
        : // 「全龄段」就是不额外标记，与列默认值一致。
          "all",
  };
}

/* -------------------------------------------------------------------------- */
/* 自动失效                                                                    */
/* -------------------------------------------------------------------------- */

/** 自动失效的设置。 */
export type AutoExpirePolicy = {
  /** 总开关：对所有文章生效。 */
  all: boolean;
  /** 只看这些分类。总开关打开时它不生效。 */
  categoryIds: string[];
};

/**
 * 读一次自动失效的设置。
 *
 * 两个键一起读，因为它们是同一条规则的两半，而调用方（发布、回填）总是两半都要。
 */
export async function getAutoExpirePolicy(): Promise<AutoExpirePolicy> {
  const [all, raw] = await Promise.all([
    getSettingValue<boolean>("posts.autoExpireEnabled", false),
    getSettingValue<unknown>("posts.autoExpireCategories", []),
  ]);

  return { all, categoryIds: parseAutoExpireCategories(raw) };
}

/** 这条规则会不会落到某一篇文章上。 */
export function policyCovers(
  policy: AutoExpirePolicy,
  categoryIds: readonly string[],
): boolean {
  if (policy.all) return true;
  if (policy.categoryIds.length === 0) return false;

  return categoryIds.some((id) => policy.categoryIds.includes(id));
}

/**
 * 发布之后按设置补上有效期。
 *
 * ── 为什么在**发布时**写库，而不是读取时判定 ────────────────────────────
 * 「文章有效期」是编辑器侧栏里一个能被作者改的字段。读取时叠加一条规则的话，作者手填的
 * 日期会被规则盖掉，而他在界面上看不到这件事 —— 一个改了不生效的输入框比没有更糟。
 * 落库则让「侧栏显示什么、前台就按什么判断」始终成立。
 *
 * ── 只在为空时写 ────────────────────────────────────────────────────────
 * 作者已经填过的不动。自动规则是「省一步」，不是「覆盖你的决定」。
 */
async function applyAutoExpire(
  articleId: string,
  publishedAt: Date,
  categoryIds: readonly string[],
): Promise<void> {
  try {
    const policy = await getAutoExpirePolicy();
    if (!policyCovers(policy, categoryIds)) return;

    await db
      .update(articles)
      .set({ expiresAt: autoExpireAt(publishedAt) })
      // `isNull` 就是「作者没填过」。放在 SQL 里而不是先读后写：并发的两次发布不该
      // 互相看到对方的中间状态。
      .where(and(eq(articles.id, articleId), isNull(articles.expiresAt)));
  } catch (error) {
    /*
      自动失效失败不该让发布失败。

      发布是这个操作的主体，有效期只是一个附带的时间戳 —— 为它把整次发布回滚掉，
      作者会看到「发布失败」而文章其实已经能读了，那比少一个日期糟糕得多。
    */
    console.error("[articles] 自动设置有效期失败:", error);
  }
}

/**
 * 给已有的文章回填有效期。
 *
 * 由设置页那个「为已有文章回填」的按钮触发 —— 开启自动失效之后，已经发布的那些文章
 * 不会自己长出日期来（规则只在发布那一刻跑），需要一次性补上。
 *
 * 同样只补**没有日期**的：作者手填过的保持原样。
 */
export async function backfillAutoExpire(): Promise<
  ActionResult<{ updated: number }>
> {
  const policy = await getAutoExpirePolicy();

  if (!policy.all && policy.categoryIds.length === 0) {
    return fail(
      "VALIDATION",
      "还没有启用自动失效。先打开总开关，或至少选择一个分类。",
    );
  }

  try {
    /*
      一条 SQL 完成。

      用 `date_trunc` 之外的写法是因为要按「每篇文章各自的发布时间 + N 天」计算 ——
      PostgreSQL 的 `interval` 支持直接乘一个整数天，于是不需要在应用层逐篇算。
    */
    const rows = await db
      .update(articles)
      .set({
        expiresAt: sql`${articles.publishedAt} + make_interval(days => ${AUTO_EXPIRE_DAYS})`,
      })
      .where(
        and(
          eq(articles.status, "published"),
          isNotNull(articles.publishedAt),
          isNull(articles.expiresAt),
          policy.all
            ? undefined
            : exists(
                db
                  .select({ one: sql`1` })
                  .from(articleCategories)
                  .where(
                    and(
                      eq(articleCategories.articleId, articles.id),
                      inArray(articleCategories.categoryId, policy.categoryIds),
                    ),
                  ),
              ),
        ),
      )
      .returning({ id: articles.id });

    return ok({ updated: rows.length });
  } catch (error) {
    console.error("[articles] 回填有效期失败:", error);
    return fail("UNKNOWN", "回填时出错，请重试。");
  }
}
