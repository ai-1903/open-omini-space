import "server-only";

import { cache } from "react";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  or,
} from "drizzle-orm";

import {
  MAX_AGGREGATE_CATEGORY_IDS,
  MAX_AGGREGATE_ITEM_IDS,
  MAX_AGGREGATE_LIMIT,
  MIN_AGGREGATE_LIMIT,
} from "@/lib/apps/page-blocks/values";
import { get, list } from "@/lib/data";
import { MOMENT, MOMENT_SUMMARY } from "@/lib/data/collections";
import { db } from "@/lib/db";
import {
  articleCategories,
  articles,
  categories,
  essayTopics,
  essays,
  media,
  moments,
} from "@/lib/db/schema";
import { withMomentRelations, type SiteMoment } from "@/lib/services/moments";

/**
 * 内容列表块与瞬息卡片块的数据查询。
 *
 * 前台视图在渲染时调用本文件；后台编辑器的选择器动作（`actions/page-aggregate.ts`）
 * 复用同一份查询，避免「前台取数一处、后台取数另一处」各自漂移。
 *
 * 只取公开投影需要的列，不读正文：内容列表与选择器展示标题、摘要、封面与计数，
 * 保护正文在取数阶段就隔离。行级可见性（草稿、私密）写在 SQL 里，调用方不需要
 * 记得再加过滤。
 *
 * 缓存：页面渲染本身按请求执行（页面层读取站点设置与会话），此处不引入跨请求缓存。
 * 同一次渲染里重复请求同一批数据时，React 的 `cache()` 会把查询收成一次；内容变更
 * 由各内容动作已写的 `revalidatePath` 负责让页面重新渲染。
 */

/* 形状 */

/** 内容列表里的一行。文章与随笔归一成同一形状，视图只认该形状。 */
export type AggregateEntry = {
  id: string;
  title: string;
  href: string;
  excerpt: string | null;
  cover: { url: string; isVideo: boolean } | null;
  publishedAt: string | null;
  likeCount: number;
  /** 文章的分类或随笔的专题；无归属时为空数组。 */
  labels: { id: string; name: string; href: string }[];
  /** 随笔可为私密；文章恒为 false。 */
  isPrivate: boolean;
};

/** 前台视图的查询参数。与块值一一对应。 */
export type AggregateEntriesQuery = {
  source: "article" | "essay";
  mode: "manual" | "category";
  itemIds: readonly string[];
  categoryIds: readonly string[];
  sort: "newest" | "oldest" | "most-liked";
  limit: number;
};

/** 后台编辑器用的分类或专题选项。 */
export type AggregateTaxonomyOption = { id: string; name: string };

/** 后台编辑器的候选内容。 */
export type AggregatePickerItem = {
  id: string;
  title: string;
  description: string | null;
  cover: { url: string; isVideo: boolean } | null;
  publishedAt: string | null;
  /** 是否仍然公开可见。手动选择后内容转为草稿时，编辑器据此提示。 */
  available: boolean;
};

/** 编辑器选择器的一页。 */
export type AggregatePickerPage = {
  items: AggregatePickerItem[];
  total: number;
  page: number;
  pageSize: number;
};

/** 瞬息选择器的一行。 */
export type MomentPickerItem = {
  id: string;
  /** 正文压平后的前若干字，用作标题。 */
  preview: string;
  publishedAt: string | null;
  /** 是否仍然公开可见。 */
  available: boolean;
};

/** 瞬息选择器的一页。 */
export type MomentPickerPage = {
  items: MomentPickerItem[];
  total: number;
  page: number;
  pageSize: number;
};

/* 参数归一 */

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 编辑器每页条数上限。与块的内容条数上限同一档，选择器不需要更长的一页。 */
const PICKER_PAGE_SIZE = 10;

const PICKER_PAGE_MAX = 200;

function clampLimit(limit: number): number {
  if (!Number.isFinite(limit)) return MIN_AGGREGATE_LIMIT;

  return Math.min(
    Math.max(Math.floor(limit), MIN_AGGREGATE_LIMIT),
    MAX_AGGREGATE_LIMIT,
  );
}

function clampPickerPage(page: number): number {
  if (!Number.isFinite(page)) return 1;

  return Math.min(Math.max(Math.floor(page), 1), PICKER_PAGE_MAX);
}

/** 去掉非法与重复的标识。非法 uuid 交给 SQL 会在解析参数时抛 22P02，必须在边界挡下。 */
function usableIds(ids: readonly string[], max: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const id of ids) {
    if (!UUID_PATTERN.test(id)) continue;
    if (seen.has(id)) continue;

    seen.add(id);
    result.push(id);

    if (result.length >= max) break;
  }

  return result;
}

/** 标题搜索的转义，避免用户输入的 % 与 _ 变成通配符。 */
function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** 正文压成一行再截断，作为选择器与瞬息的标题。 */
function clipPreview(text: string, limit = 80): string {
  const flat = text.replace(/\s+/g, " ").trim();

  return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`;
}

/* 可见性 */

function visibleArticles() {
  return and(eq(articles.status, "published"), isNotNull(articles.publishedAt));
}

function visibleEssays() {
  return and(
    eq(essays.status, "published"),
    isNotNull(essays.publishedAt),
    or(eq(essays.isPrivate, false), isNotNull(essays.privatePasswordHash)),
  );
}

function visibleMoments() {
  return and(eq(moments.status, "published"), isNotNull(moments.publishedAt));
}

function articleOrder(sort: AggregateEntriesQuery["sort"]) {
  if (sort === "oldest") return [asc(articles.publishedAt), asc(articles.id)];
  if (sort === "most-liked") {
    return [
      desc(articles.likeCount),
      desc(articles.publishedAt),
      desc(articles.id),
    ];
  }

  return [desc(articles.publishedAt), desc(articles.id)];
}

function essayOrder(sort: AggregateEntriesQuery["sort"]) {
  if (sort === "oldest") return [asc(essays.publishedAt), asc(essays.id)];
  if (sort === "most-liked") {
    return [desc(essays.likeCount), desc(essays.publishedAt), desc(essays.id)];
  }

  return [desc(essays.publishedAt), desc(essays.id)];
}

/* 前台 */

function toArticleEntry(row: {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  publishedAt: Date | null;
  likeCount: number;
  coverUrl: string | null;
  coverMime: string | null;
}): AggregateEntry {
  return {
    id: row.id,
    title: row.title,
    href: `/posts/${row.slug}`,
    excerpt: row.excerpt,
    cover: row.coverUrl
      ? { url: row.coverUrl, isVideo: (row.coverMime ?? "").startsWith("video/") }
      : null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    likeCount: row.likeCount,
    labels: [],
    isPrivate: false,
  };
}

async function articleEntries(
  query: AggregateEntriesQuery,
): Promise<AggregateEntry[]> {
  if (query.mode === "manual") {
    const itemIds = usableIds(query.itemIds, MAX_AGGREGATE_ITEM_IDS);
    if (itemIds.length === 0) return [];

    const rows = await db
      .select({
        id: articles.id,
        slug: articles.slug,
        title: articles.title,
        excerpt: articles.excerpt,
        publishedAt: articles.publishedAt,
        likeCount: articles.likeCount,
        coverUrl: media.url,
        coverMime: media.mimeType,
      })
      .from(articles)
      .leftJoin(media, eq(media.id, articles.coverMediaId))
      .where(and(visibleArticles(), inArray(articles.id, itemIds)))
      .orderBy(desc(articles.publishedAt))
      .limit(itemIds.length);

    const order = new Map(itemIds.map((id, index) => [id, index]));
    const sorted = [...rows].sort(
      (left, right) =>
        (order.get(left.id) ?? 0) - (order.get(right.id) ?? 0),
    );

    return attachArticleLabels(sorted.map(toArticleEntry));
  }

  const categoryIds = usableIds(query.categoryIds, MAX_AGGREGATE_CATEGORY_IDS);

  /* 未选择任何分类时视为「全部」，避免空筛选导致块不显示内容。 */
  const whereClause =
    categoryIds.length === 0
      ? visibleArticles()
      : and(
          visibleArticles(),
          inArray(
            articles.id,
            db
              .select({ id: articleCategories.articleId })
              .from(articleCategories)
              .where(inArray(articleCategories.categoryId, categoryIds)),
          ),
        );

  const rows = await db
    .select({
      id: articles.id,
      slug: articles.slug,
      title: articles.title,
      excerpt: articles.excerpt,
      publishedAt: articles.publishedAt,
      likeCount: articles.likeCount,
      coverUrl: media.url,
      coverMime: media.mimeType,
    })
    .from(articles)
    .leftJoin(media, eq(media.id, articles.coverMediaId))
    .where(whereClause)
    .orderBy(...articleOrder(query.sort))
    .limit(clampLimit(query.limit));

  return attachArticleLabels(rows.map(toArticleEntry));
}

/** 一次查询补齐本批文章的分类，避免逐条再查。 */
async function attachArticleLabels(
  entries: AggregateEntry[],
): Promise<AggregateEntry[]> {
  if (entries.length === 0) return entries;

  const rows = await db
    .select({
      articleId: articleCategories.articleId,
      id: categories.id,
      name: categories.name,
      slug: categories.slug,
    })
    .from(articleCategories)
    .innerJoin(categories, eq(categories.id, articleCategories.categoryId))
    .where(
      inArray(
        articleCategories.articleId,
        entries.map((entry) => entry.id),
      ),
    )
    .orderBy(asc(categories.sortOrder), asc(categories.name));

  const byArticle = new Map<string, AggregateEntry["labels"]>();

  for (const row of rows) {
    const list = byArticle.get(row.articleId) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      href: `/categories/${row.slug}`,
    });
    byArticle.set(row.articleId, list);
  }

  return entries.map((entry) => ({
    ...entry,
    labels: byArticle.get(entry.id) ?? [],
  }));
}

async function essayEntries(
  query: AggregateEntriesQuery,
): Promise<AggregateEntry[]> {
  const conditions = [visibleEssays()];
  let limit = clampLimit(query.limit);

  if (query.mode === "manual") {
    const itemIds = usableIds(query.itemIds, MAX_AGGREGATE_ITEM_IDS);
    if (itemIds.length === 0) return [];

    conditions.push(inArray(essays.id, itemIds));
    limit = itemIds.length;
  } else {
    const categoryIds = usableIds(
      query.categoryIds,
      MAX_AGGREGATE_CATEGORY_IDS,
    );
    /* 未选择任何专题时视为「全部」，不追加 topicId 过滤。 */
    if (categoryIds.length > 0) {
      conditions.push(inArray(essays.topicId, categoryIds));
    }
  }

  const baseQuery = db
    .select({
      id: essays.id,
      slug: essays.slug,
      title: essays.title,
      excerpt: essays.excerpt,
      publishedAt: essays.publishedAt,
      likeCount: essays.likeCount,
      isPrivate: essays.isPrivate,
      topicId: essayTopics.id,
      topicName: essayTopics.name,
      topicSlug: essayTopics.slug,
    })
    .from(essays)
    .leftJoin(essayTopics, eq(essayTopics.id, essays.topicId))
    .where(and(...conditions));

  const rows =
    query.mode === "manual"
      ? await baseQuery.limit(limit)
      : await baseQuery.orderBy(...essayOrder(query.sort)).limit(limit);

  const entries = rows.map<AggregateEntry>((row) => ({
    id: row.id,
    title: row.title,
    href: `/essays/${row.slug}`,
    excerpt: row.excerpt,
    cover: null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    likeCount: row.likeCount,
    isPrivate: row.isPrivate,
    labels:
      row.topicId === null
        ? []
        : [
            {
              id: row.topicId,
              name: row.topicName ?? "",
              href: `/essays/topic/${row.topicSlug ?? ""}`,
            },
          ],
  }));

  if (query.mode !== "manual") return entries;

  const itemIds = usableIds(query.itemIds, MAX_AGGREGATE_ITEM_IDS);
  const order = new Map(itemIds.map((id, index) => [id, index]));

  return entries.sort(
    (left, right) => (order.get(left.id) ?? 0) - (order.get(right.id) ?? 0),
  );
}

const aggregateEntriesCached = cache(
  async (
    source: AggregateEntriesQuery["source"],
    mode: AggregateEntriesQuery["mode"],
    itemIdsKey: string,
    categoryIdsKey: string,
    sort: AggregateEntriesQuery["sort"],
    limit: number,
  ): Promise<AggregateEntry[]> => {
    const query: AggregateEntriesQuery = {
      source,
      mode,
      itemIds: itemIdsKey === "" ? [] : itemIdsKey.split(","),
      categoryIds: categoryIdsKey === "" ? [] : categoryIdsKey.split(","),
      sort,
      limit,
    };

    return source === "article"
      ? articleEntries(query)
      : essayEntries(query);
  },
);

/** 前台视图取数。手动选择按选择顺序显示；按分类或专题选择按排序显示。 */
export function listAggregateEntries(
  query: AggregateEntriesQuery,
): Promise<AggregateEntry[]> {
  return aggregateEntriesCached(
    query.source,
    query.mode,
    query.itemIds.join(","),
    query.categoryIds.join(","),
    query.sort,
    clampLimit(query.limit),
  );
}

/* 瞬息 */

const momentForBlockCached = cache(
  async (momentId: string): Promise<SiteMoment | null> => {
    if (momentId === "") {
      const page = await list(MOMENT_SUMMARY, { limit: 1 });
      const [latest] = await withMomentRelations(page.items);

      return latest ?? null;
    }

    const row = await get(MOMENT, momentId);

    if (!row) return null;

    return (await withMomentRelations([row]))[0] ?? null;
  },
);

/** 瞬息卡片块取数。空标识表示最新一条；指定标识只认已发布的条目。 */
export function getMomentForBlock(momentId: string): Promise<SiteMoment | null> {
  return momentForBlockCached(momentId);
}

/* 后台编辑器 */

/** 分类（文章）或专题（随笔）选项。 */
export async function listAggregateTaxonomy(
  source: AggregateEntriesQuery["source"],
): Promise<AggregateTaxonomyOption[]> {
  if (source === "article") {
    return db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .orderBy(asc(categories.sortOrder), asc(categories.name));
  }

  return db
    .select({ id: essayTopics.id, name: essayTopics.name })
    .from(essayTopics)
    .orderBy(asc(essayTopics.sortOrder), asc(essayTopics.createdAt));
}

function pickerTitle(title: string): string {
  return title.trim() === "" ? "无标题" : title;
}

/** 编辑器选择器：按标题搜索已发布内容，分页返回。 */
export async function searchAggregatePickerItems(params: {
  source: AggregateEntriesQuery["source"];
  query: string;
  page: number;
}): Promise<AggregatePickerPage> {
  const page = clampPickerPage(params.page);
  const offset = (page - 1) * PICKER_PAGE_SIZE;
  const needle = params.query.trim();

  if (params.source === "article") {
    const where = needle === ""
      ? visibleArticles()
      : and(visibleArticles(), ilike(articles.title, likePattern(needle)));

    const [rows, totalRow] = await Promise.all([
      db
        .select({
          id: articles.id,
          title: articles.title,
          excerpt: articles.excerpt,
          publishedAt: articles.publishedAt,
          coverUrl: media.url,
          coverMime: media.mimeType,
        })
        .from(articles)
        .leftJoin(media, eq(media.id, articles.coverMediaId))
        .where(where)
        .orderBy(desc(articles.publishedAt), desc(articles.id))
        .limit(PICKER_PAGE_SIZE)
        .offset(offset),
      db.select({ value: count() }).from(articles).where(where),
    ]);

    return {
      page,
      pageSize: PICKER_PAGE_SIZE,
      total: totalRow[0]?.value ?? 0,
      items: rows.map((row) => ({
        id: row.id,
        title: pickerTitle(row.title),
        description: row.excerpt,
        cover: row.coverUrl
          ? {
              url: row.coverUrl,
              isVideo: (row.coverMime ?? "").startsWith("video/"),
            }
          : null,
        publishedAt: row.publishedAt?.toISOString() ?? null,
        available: true,
      })),
    };
  }

  const where = needle === ""
    ? visibleEssays()
    : and(visibleEssays(), ilike(essays.title, likePattern(needle)));

  const [rows, totalRow] = await Promise.all([
    db
      .select({
        id: essays.id,
        title: essays.title,
        excerpt: essays.excerpt,
        publishedAt: essays.publishedAt,
      })
      .from(essays)
      .where(where)
      .orderBy(desc(essays.publishedAt), desc(essays.id))
      .limit(PICKER_PAGE_SIZE)
      .offset(offset),
    db.select({ value: count() }).from(essays).where(where),
  ]);

  return {
    page,
    pageSize: PICKER_PAGE_SIZE,
    total: totalRow[0]?.value ?? 0,
    items: rows.map((row) => ({
      id: row.id,
      title: pickerTitle(row.title),
      description: row.excerpt,
      cover: null,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      available: true,
    })),
  };
}

/**
 * 取手动选择的条目详情，供编辑器列出已选内容。
 *
 * 与选择器不同，此处按标识直查、不看状态：内容转为草稿后，编辑器仍要显示选的
 * 是哪一条，并把「当前不可用」标出来。是否公开可见由 `available` 表达。
 */
export async function resolveAggregatePickerItems(params: {
  source: AggregateEntriesQuery["source"];
  ids: readonly string[];
}): Promise<AggregatePickerItem[]> {
  const ids = usableIds(params.ids, MAX_AGGREGATE_ITEM_IDS);
  if (ids.length === 0) return [];

  if (params.source === "article") {
    const rows = await db
      .select({
        id: articles.id,
        title: articles.title,
        excerpt: articles.excerpt,
        publishedAt: articles.publishedAt,
        status: articles.status,
        coverUrl: media.url,
        coverMime: media.mimeType,
      })
      .from(articles)
      .leftJoin(media, eq(media.id, articles.coverMediaId))
      .where(inArray(articles.id, ids));

    const byId = new Map(rows.map((row) => [row.id, row]));

    return ids.flatMap((id) => {
      const row = byId.get(id);
      if (!row) return [];

      return [
        {
          id: row.id,
          title: pickerTitle(row.title),
          description: row.excerpt,
          cover: row.coverUrl
            ? {
                url: row.coverUrl,
                isVideo: (row.coverMime ?? "").startsWith("video/"),
              }
            : null,
          publishedAt: row.publishedAt?.toISOString() ?? null,
          available:
            row.status === "published" && row.publishedAt !== null,
        },
      ];
    });
  }

  const rows = await db
    .select({
      id: essays.id,
      title: essays.title,
      excerpt: essays.excerpt,
      publishedAt: essays.publishedAt,
      status: essays.status,
      isPrivate: essays.isPrivate,
      privatePasswordHash: essays.privatePasswordHash,
    })
    .from(essays)
    .where(inArray(essays.id, ids));

  const byId = new Map(rows.map((row) => [row.id, row]));

  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];

    return [
      {
        id: row.id,
        title: pickerTitle(row.title),
        description: row.excerpt,
        cover: null,
        publishedAt: row.publishedAt?.toISOString() ?? null,
        available:
          row.status === "published" &&
          row.publishedAt !== null &&
          (row.isPrivate === false || row.privatePasswordHash !== null),
      },
    ];
  });
}

/** 编辑器选择器：按正文搜索已发布瞬息，分页返回。 */
export async function searchMomentPickerItems(params: {
  query: string;
  page: number;
}): Promise<MomentPickerPage> {
  const page = clampPickerPage(params.page);
  const offset = (page - 1) * PICKER_PAGE_SIZE;
  const needle = params.query.trim();

  const where = needle === ""
    ? visibleMoments()
    : and(visibleMoments(), ilike(moments.content, likePattern(needle)));

  const [rows, totalRow] = await Promise.all([
    db
      .select({
        id: moments.id,
        content: moments.content,
        publishedAt: moments.publishedAt,
      })
      .from(moments)
      .where(where)
      .orderBy(desc(moments.publishedAt), desc(moments.id))
      .limit(PICKER_PAGE_SIZE)
      .offset(offset),
    db.select({ value: count() }).from(moments).where(where),
  ]);

  return {
    page,
    pageSize: PICKER_PAGE_SIZE,
    total: totalRow[0]?.value ?? 0,
    items: rows.map((row) => ({
      id: row.id,
      preview: clipPreview(row.content),
      publishedAt: row.publishedAt?.toISOString() ?? null,
      available: true,
    })),
  };
}

/** 取指定瞬息的预览，供编辑器显示已选内容；草稿同样返回，由 `available` 表达可用性。 */
export async function resolveMomentPickerItem(
  momentId: string,
): Promise<MomentPickerItem | null> {
  if (!UUID_PATTERN.test(momentId)) return null;

  const [row] = await db
    .select({
      id: moments.id,
      content: moments.content,
      publishedAt: moments.publishedAt,
      status: moments.status,
    })
    .from(moments)
    .where(eq(moments.id, momentId))
    .limit(1);

  if (!row) return null;

  return {
    id: row.id,
    preview: clipPreview(row.content),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    available: row.status === "published" && row.publishedAt !== null,
  };
}
