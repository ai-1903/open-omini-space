import "server-only";

import { and, asc, count, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  romanceEntries,
  type RomanceEntry,
} from "@/lib/db/schema";
import {
  fail,
  ok,
  validationFailure,
  type ActionResult,
} from "@/lib/errors";
import {
  DEFAULT_ROMANCE_DESIGN,
  ROMANCE_DESIGN_KEYS,
  ROMANCE_DESIGN_THEMES,
  type RomanceDesignSettings,
  type RomanceDesignTheme,
} from "@/lib/settings/romance-design";
import { getCommittedSettingValue } from "@/lib/services/settings";

/* 类型                                                                        */

export const ROMANCE_KINDS = ["movie", "novel", "anime", "game"] as const;
export type RomanceKind = (typeof ROMANCE_KINDS)[number];

export const ROMANCE_RECOMMENDATIONS = [
  "recommend",
  "neutral",
  "negative",
] as const;
export type RomanceRecommendation = (typeof ROMANCE_RECOMMENDATIONS)[number];

/** 一条文娱记录的完整形状（后台与详情用）。 */
export type RomanceEntryView = {
  id: string;
  kind: RomanceKind;
  title: string;
  creator: string | null;
  year: number | null;
  cover: string | null;
  /** 竖版封面（瀑布流）。 */
  portraitCover: string | null;
  /** 背景大图地址。 */
  backdropUrl: string | null;
  /** 是否显示背景大图。 */
  backdropEnabled: boolean;
  status: string | null;
  recommendation: RomanceRecommendation | null;
  progress: string | null;
  /** 系列总集数。 */
  seriesTotal: number | null;
  /** 已看/已读集数。 */
  seriesWatched: number | null;
  /** 制作方清单。 */
  production: string[];
  /** 规格布尔键（4K / HDR / Dolby Vision / Dolby Atmos / 3D 等）。 */
  attributes: Record<string, boolean>;
  genres: string[];
  /** 游戏平台键（UI 做图标映射；服务层只存字符串）。 */
  platforms: string[];
  /** 影视规格键（UI 做图标映射；服务层只存字符串）。 */
  videoSpecs: string[];
  description: string | null;
  review: string | null;
  rating: number | null;
  externalUrl: string | null;
  sortOrder: number;
  published: boolean;
  updatedAt: Date;
};

/** 列表卡片用的摘要：不含长文字段。 */
export type RomanceEntrySummary = Omit<RomanceEntryView, "description" | "review">;

export type RomanceEntryDraft = {
  kind: RomanceKind;
  title: string;
  creator?: string | null;
  year?: number | null;
  cover?: string | null;
  portraitCover?: string | null;
  backdropUrl?: string | null;
  backdropEnabled?: boolean;
  status?: string | null;
  recommendation?: RomanceRecommendation | null;
  progress?: string | null;
  seriesTotal?: number | null;
  seriesWatched?: number | null;
  production?: string[];
  attributes?: Record<string, boolean>;
  genres?: string[];
  platforms?: string[];
  videoSpecs?: string[];
  description?: string | null;
  review?: string | null;
  rating?: number | null;
  externalUrl?: string | null;
  sortOrder?: number;
  published?: boolean;
};

/* 校验                                                                        */

/** 站内路径或 http(s) 图片地址；与旅行封面同一条口径。 */
const mediaUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (value) => value.startsWith("/") || /^https?:\/\//i.test(value),
    "地址需要是站内路径或 http(s) 地址。",
  );

/** 外部作品链接只接受 http(s)。 */
const externalUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine((value) => /^https?:\/\//i.test(value), "外部链接需要是 http(s) 地址。");

const genreSchema = z.string().trim().min(1).max(20);

const romanceDraftSchema = z.object({
  kind: z.enum(ROMANCE_KINDS),
  title: z.string().trim().min(1).max(200),
  creator: z.string().trim().max(120).nullish(),
  year: z.number().int().min(1000).max(3000).nullish(),
  cover: mediaUrlSchema.nullish(),
  portraitCover: mediaUrlSchema.nullish(),
  backdropUrl: mediaUrlSchema.nullish(),
  backdropEnabled: z.boolean().default(false),
  status: z.string().trim().max(40).nullish(),
  recommendation: z.enum(ROMANCE_RECOMMENDATIONS).nullish(),
  progress: z.string().trim().max(40).nullish(),
  seriesTotal: z.number().int().min(0).max(10_000).nullish(),
  seriesWatched: z.number().int().min(0).max(10_000).nullish(),
  production: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  attributes: z.record(z.string().trim().min(1).max(40), z.boolean()).default({}),
  genres: z.array(genreSchema).max(20).default([]),
  platforms: z.array(z.string().trim().min(1).max(32)).max(8).default([]),
  videoSpecs: z.array(z.string().trim().min(1).max(32)).max(8).default([]),
  description: z.string().max(2000).nullish(),
  review: z.string().max(2_000_000).nullish(),
  rating: z.number().int().min(1).max(10).nullish(),
  externalUrl: externalUrlSchema.nullish(),
  sortOrder: z.number().int().min(-100_000).max(100_000).default(0),
  published: z.boolean().default(false),
});

const romancePatchSchema = romanceDraftSchema.partial();

/* 投影                                                                        */

function toView(row: RomanceEntry): RomanceEntryView {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    creator: row.creator,
    year: row.year,
    cover: row.cover,
    portraitCover: row.portraitCover,
    backdropUrl: row.backdropUrl,
    backdropEnabled: row.backdropEnabled,
    status: row.status,
    recommendation: row.recommendation,
    progress: row.progress,
    seriesTotal: row.seriesTotal,
    seriesWatched: row.seriesWatched,
    production: row.production,
    attributes: row.attributes,
    genres: row.genres,
    platforms: row.platforms,
    videoSpecs: row.videoSpecs,
    description: row.description,
    review: row.review,
    rating: row.rating,
    externalUrl: row.externalUrl,
    sortOrder: row.sortOrder,
    published: row.published,
    updatedAt: row.updatedAt,
  };
}

function toSummary(row: RomanceEntry): RomanceEntrySummary {
  const view = toView(row);

  return {
    id: view.id,
    kind: view.kind,
    title: view.title,
    creator: view.creator,
    year: view.year,
    cover: view.cover,
    portraitCover: view.portraitCover,
    backdropUrl: view.backdropUrl,
    backdropEnabled: view.backdropEnabled,
    status: view.status,
    recommendation: view.recommendation,
    progress: view.progress,
    seriesTotal: view.seriesTotal,
    seriesWatched: view.seriesWatched,
    production: view.production,
    attributes: view.attributes,
    genres: view.genres,
    platforms: view.platforms,
    videoSpecs: view.videoSpecs,
    rating: view.rating,
    externalUrl: view.externalUrl,
    sortOrder: view.sortOrder,
    published: view.published,
    updatedAt: view.updatedAt,
  };
}

/* 显示配置                                                                     */

export type RomanceDisplayConfig = {
  enabled: boolean;
  searchApp: boolean;
  searchContent: boolean;
  /** 前台呈现的类型。 */
  categories: RomanceKind[];
  showTags: boolean;
  showRating: boolean;
  showProgress: boolean;
};

/**
 * 前台展示所需的浪漫绮绘设置（读已发布版本）。
 *
 * 与其它可选 App 同一条：`enabled` 决定入口，`categories` 决定哪些类型出现在
 * 前台；三个 display 开关控制标签、星级与状态进度的显示。
 */
export async function getRomanceDisplayConfig(): Promise<RomanceDisplayConfig> {
  const [enabled, searchApp, searchContent, rawCategories, showTags, showRating, showProgress] =
    await Promise.all([
      getCommittedSettingValue<boolean>("apps.romance.enabled", false),
      getCommittedSettingValue<boolean>("apps.romance.searchApp", true),
      getCommittedSettingValue<boolean>("apps.romance.searchContent", true),
      getCommittedSettingValue<unknown>("apps.romance.categories", [...ROMANCE_KINDS]),
      getCommittedSettingValue<boolean>("apps.romance.tags", false),
      getCommittedSettingValue<boolean>("apps.romance.rating", false),
      getCommittedSettingValue<boolean>("apps.romance.progress", false),
    ]);

  const categories = Array.isArray(rawCategories)
    ? rawCategories.filter(
        (value): value is RomanceKind =>
          typeof value === "string" &&
          (ROMANCE_KINDS as readonly string[]).includes(value),
      )
    : [];

  return {
    enabled,
    searchApp,
    searchContent,
    categories,
    showTags,
    showRating,
    showProgress,
  };
}

/* 页面设计配置                                                                 */

/**
 * 前台页面设计所需的文案与主题（读已发布版本）。
 *
 * 七项不在设置页渲染，只由 App 内页面设计页消费；占位文案原样返回。
 */
export async function getRomanceDesignConfig(): Promise<RomanceDesignSettings> {
  const keys = Object.entries(ROMANCE_DESIGN_KEYS) as Array<
    [keyof RomanceDesignSettings, string]
  >;

  const values = await Promise.all(
    keys.map(([field, key]) =>
      getCommittedSettingValue(key, DEFAULT_ROMANCE_DESIGN[field]),
    ),
  );

  const record = Object.fromEntries(
    keys.map(([field], index) => [field, values[index]]),
  ) as Record<keyof RomanceDesignSettings, unknown>;

  const theme = (ROMANCE_DESIGN_THEMES as readonly string[]).includes(
    String(record.theme),
  )
    ? (record.theme as RomanceDesignTheme)
    : DEFAULT_ROMANCE_DESIGN.theme;

  return {
    title: String(record.title ?? DEFAULT_ROMANCE_DESIGN.title),
    subtitle: String(record.subtitle ?? DEFAULT_ROMANCE_DESIGN.subtitle),
    eyebrow: String(record.eyebrow ?? DEFAULT_ROMANCE_DESIGN.eyebrow),
    copyMovies: String(record.copyMovies ?? DEFAULT_ROMANCE_DESIGN.copyMovies),
    copyBooks: String(record.copyBooks ?? DEFAULT_ROMANCE_DESIGN.copyBooks),
    copyAnime: String(record.copyAnime ?? DEFAULT_ROMANCE_DESIGN.copyAnime),
    copyGames: String(record.copyGames ?? DEFAULT_ROMANCE_DESIGN.copyGames),
    theme,
  };
}

/* 状态分类                                                                     */

/*
  状态建议键住在纯数据模块里：客户端组件（前台筛选、管理端下拉）也要 import，
  而服务层带 server-only。此处再导出，保持既有调用方可用。
*/
export {
  ROMANCE_STATUS_LABELS,
  ROMANCE_STATUS_OPTIONS,
  ROMANCE_STATUS_OPTIONS_BY_KIND,
  romanceStatusLabel,
  type RomanceKindForStatus,
  type RomanceStatusKey,
  type RomanceStatusOption,
} from "@/lib/settings/romance-status";

/* 分页游标                                                                     */

const ROMANCE_CURSOR_PREFIX = "r1";

function encodeCursor(row: RomanceEntry): string {
  return Buffer.from(
    JSON.stringify({
      v: ROMANCE_CURSOR_PREFIX,
      key: String(row.sortOrder).padStart(12, "0"),
      id: row.id,
    }),
  ).toString("base64url");
}

function decodeCursor(
  cursor: string | null | undefined,
): { key: string; id: string } | null {
  if (cursor === null || cursor === undefined) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as { v?: unknown; key?: unknown; id?: unknown };

    if (
      parsed.v !== ROMANCE_CURSOR_PREFIX ||
      typeof parsed.key !== "string" ||
      typeof parsed.id !== "string"
    ) {
      throw new Error("bad cursor shape");
    }

    return { key: parsed.key, id: parsed.id };
  } catch {
    throw new Error("分页游标无效。");
  }
}

/* 公开读取                                                                     */

/**
 * 前台列表：只返回已发布、且类型在设置里启用的记录。
 *
 * 排序与游标同旅行列表：`(sortOrder asc, id asc)`，游标不透明。
 */
export async function listPublishedRomanceEntries(input?: {
  kind?: RomanceKind;
  status?: string;
  genre?: string;
  platform?: string;
  videoSpec?: string;
  limit?: number;
  cursor?: string | null;
}): Promise<{ items: RomanceEntrySummary[]; nextCursor: string | null }> {
  const config = await getRomanceDisplayConfig();

  if (!config.enabled || config.categories.length === 0) {
    return { items: [], nextCursor: null };
  }

  const limit = Math.min(Math.max(input?.limit ?? 20, 1), 100);
  const position = decodeCursor(input?.cursor);
  const clauses: SQL<unknown>[] = [
    eq(romanceEntries.published, true),
    inArray(romanceEntries.kind, config.categories),
  ];

  if (input?.kind !== undefined) {
    clauses.push(eq(romanceEntries.kind, input.kind));
  }

  if (input?.status !== undefined && input.status.trim() !== "") {
    clauses.push(eq(romanceEntries.status, input.status.trim()));
  }

  if (input?.genre !== undefined && input.genre.trim() !== "") {
    clauses.push(
      sql`${romanceEntries.genres} @> ARRAY[${input.genre.trim()}]::text[]`,
    );
  }

  if (input?.platform !== undefined && input.platform.trim() !== "") {
    clauses.push(
      sql`${romanceEntries.platforms} @> ARRAY[${input.platform.trim()}]::text[]`,
    );
  }

  if (input?.videoSpec !== undefined && input.videoSpec.trim() !== "") {
    clauses.push(
      sql`${romanceEntries.videoSpecs} @> ARRAY[${input.videoSpec.trim()}]::text[]`,
    );
  }

  if (position) {
    clauses.push(
      sql`(${romanceEntries.sortOrder}, ${romanceEntries.id}) > (${Number(position.key)}::integer, ${position.id}::uuid)`,
    );
  }

  const rows = await db
    .select()
    .from(romanceEntries)
    .where(and(...clauses))
    .orderBy(asc(romanceEntries.sortOrder), asc(romanceEntries.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: pageRows.map(toSummary),
    nextCursor:
      hasMore && pageRows.length > 0 ? encodeCursor(pageRows[pageRows.length - 1]) : null,
  };
}

/** 前台详情：已发布且类型启用的记录；其余情况返回 null。 */
export async function getPublishedRomanceEntry(input: {
  by: { id: string };
}): Promise<RomanceEntryView | null> {
  const config = await getRomanceDisplayConfig();

  if (!config.enabled || config.categories.length === 0) return null;

  const [row] = await db
    .select()
    .from(romanceEntries)
    .where(
      and(
        eq(romanceEntries.id, input.by.id),
        eq(romanceEntries.published, true),
        inArray(romanceEntries.kind, config.categories),
      ),
    )
    .limit(1);

  return row ? toView(row) : null;
}

/* 后台读取                                                                     */

/** 后台列表：全部状态，可按类型/状态/关键词筛选。 */
export async function listRomanceEntries(input?: {
  kind?: RomanceKind;
  status?: string;
  matching?: string;
  limit?: number;
  cursor?: string | null;
}): Promise<{ items: RomanceEntryView[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(input?.limit ?? 20, 1), 100);
  const keyword = input?.matching?.trim();
  const position = decodeCursor(input?.cursor);
  const clauses: SQL<unknown>[] = [];

  if (input?.kind !== undefined) clauses.push(eq(romanceEntries.kind, input.kind));
  if (input?.status !== undefined && input.status.trim() !== "") {
    clauses.push(eq(romanceEntries.status, input.status.trim()));
  }
  if (keyword) {
    clauses.push(
      or(
        ilike(romanceEntries.title, `%${keyword}%`),
        ilike(romanceEntries.creator, `%${keyword}%`),
      ) as SQL<unknown>,
    );
  }
  if (position) {
    clauses.push(
      sql`(${romanceEntries.sortOrder}, ${romanceEntries.id}) > (${Number(position.key)}::integer, ${position.id}::uuid)`,
    );
  }

  const rows = await db
    .select()
    .from(romanceEntries)
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(asc(romanceEntries.sortOrder), asc(romanceEntries.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: pageRows.map(toView),
    nextCursor:
      hasMore && pageRows.length > 0 ? encodeCursor(pageRows[pageRows.length - 1]) : null,
  };
}

export async function getRomanceEntry(input: {
  by: { id: string };
}): Promise<RomanceEntryView | null> {
  const [row] = await db
    .select()
    .from(romanceEntries)
    .where(eq(romanceEntries.id, input.by.id))
    .limit(1);

  return row ? toView(row) : null;
}

/* 后台写入                                                                     */

export async function createRomanceEntry(
  draft: RomanceEntryDraft,
): Promise<ActionResult<RomanceEntryView>> {
  const parsed = romanceDraftSchema.safeParse(draft);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;
  const genres = [...new Set(data.genres)];

  const [row] = await db
    .insert(romanceEntries)
    .values({
      kind: data.kind,
      title: data.title,
      creator: data.creator ?? null,
      year: data.year ?? null,
      cover: data.cover ?? null,
      portraitCover: data.portraitCover ?? null,
      backdropUrl: data.backdropUrl ?? null,
      backdropEnabled: data.backdropEnabled,
      status: data.status ?? null,
      recommendation: data.recommendation ?? null,
      progress: data.progress ?? null,
      seriesTotal: data.seriesTotal ?? null,
      seriesWatched: data.seriesWatched ?? null,
      production: [...new Set(data.production)],
      attributes: data.attributes,
      genres,
      platforms: [...new Set(data.platforms)],
      videoSpecs: [...new Set(data.videoSpecs)],
      description: data.description ?? null,
      review: data.review ?? null,
      rating: data.rating ?? null,
      externalUrl: data.externalUrl ?? null,
      sortOrder: data.sortOrder,
      published: data.published,
    })
    .returning();

  return ok(toView(row));
}

export async function updateRomanceEntry(input: {
  id: string;
  patch: Partial<RomanceEntryDraft>;
}): Promise<ActionResult<RomanceEntryView>> {
  const parsed = romancePatchSchema.safeParse(input.patch);
  if (!parsed.success) return validationFailure(parsed.error);

  const [current] = await db
    .select()
    .from(romanceEntries)
    .where(eq(romanceEntries.id, input.id))
    .limit(1);

  if (!current) return fail("NOT_FOUND", "记录不存在。");

  const patch = parsed.data;
  const genres =
    patch.genres !== undefined ? [...new Set(patch.genres)] : current.genres;
  const platforms =
    patch.platforms !== undefined
      ? [...new Set(patch.platforms)]
      : current.platforms;
  const videoSpecs =
    patch.videoSpecs !== undefined
      ? [...new Set(patch.videoSpecs)]
      : current.videoSpecs;

  const [row] = await db
    .update(romanceEntries)
    .set({
      kind: patch.kind ?? current.kind,
      title: patch.title ?? current.title,
      creator: patch.creator !== undefined ? patch.creator : current.creator,
      year: patch.year !== undefined ? patch.year : current.year,
      cover: patch.cover !== undefined ? patch.cover : current.cover,
      portraitCover:
        patch.portraitCover !== undefined ? patch.portraitCover : current.portraitCover,
      backdropUrl:
        patch.backdropUrl !== undefined ? patch.backdropUrl : current.backdropUrl,
      backdropEnabled: patch.backdropEnabled ?? current.backdropEnabled,
      status: patch.status !== undefined ? patch.status : current.status,
      recommendation:
        patch.recommendation !== undefined
          ? patch.recommendation
          : current.recommendation,
      progress: patch.progress !== undefined ? patch.progress : current.progress,
      seriesTotal:
        patch.seriesTotal !== undefined ? patch.seriesTotal : current.seriesTotal,
      seriesWatched:
        patch.seriesWatched !== undefined ? patch.seriesWatched : current.seriesWatched,
      production:
        patch.production !== undefined
          ? [...new Set(patch.production)]
          : current.production,
      attributes: patch.attributes !== undefined ? patch.attributes : current.attributes,
      genres,
      platforms,
      videoSpecs,
      description:
        patch.description !== undefined ? patch.description : current.description,
      review: patch.review !== undefined ? patch.review : current.review,
      rating: patch.rating !== undefined ? patch.rating : current.rating,
      externalUrl:
        patch.externalUrl !== undefined ? patch.externalUrl : current.externalUrl,
      sortOrder: patch.sortOrder ?? current.sortOrder,
      published: patch.published ?? current.published,
    })
    .where(eq(romanceEntries.id, input.id))
    .returning();

  return ok(toView(row));
}

export async function deleteRomanceEntry(id: string): Promise<ActionResult<void>> {
  const [row] = await db
    .delete(romanceEntries)
    .where(eq(romanceEntries.id, id))
    .returning({ id: romanceEntries.id });

  if (!row) return fail("NOT_FOUND", "记录不存在。");

  return ok();
}

/** 发布 / 撤回。与其它内容的「只改状态」同一条语义。 */
export async function setRomanceEntryPublished(input: {
  id: string;
  published: boolean;
}): Promise<ActionResult<RomanceEntryView>> {
  const [row] = await db
    .update(romanceEntries)
    .set({ published: input.published })
    .where(eq(romanceEntries.id, input.id))
    .returning();

  if (!row) return fail("NOT_FOUND", "记录不存在。");

  return ok(toView(row));
}

/**
 * 全量重排。
 *
 * 与音乐舱同一条语义：`ids` 必须与现有记录全集完全一致（数量与集合都对得上），
 * 否则返回 VALIDATION。事务内逐条写序号，避免中途失败留下半套顺序。
 */
export async function reorderRomanceEntries(input: {
  ids: readonly string[];
}): Promise<ActionResult<void>> {
  const existing = await db
    .select({ id: romanceEntries.id })
    .from(romanceEntries);

  const existingIds = new Set(existing.map((row) => row.id));
  const incoming = [...new Set(input.ids)];

  if (
    incoming.length !== input.ids.length ||
    incoming.length !== existingIds.size ||
    incoming.some((id) => !existingIds.has(id))
  ) {
    return fail("VALIDATION", "排序列表必须包含全部记录且不重复。");
  }

  await db.transaction(async (tx) => {
    for (const [index, id] of incoming.entries()) {
      await tx
        .update(romanceEntries)
        .set({ sortOrder: index })
        .where(eq(romanceEntries.id, id));
    }
  });

  return ok();
}

/* 统计                                                                        */

export type RomanceStats = {
  total: number;
  byKind: Record<RomanceKind, number>;
  recommended: number;
  totalGenres: number;
  genres: Array<{ name: string; count: number }>;
};

/** 后台统计：各类型数量、推荐数、题材标签分布。 */
export async function getRomanceStats(): Promise<RomanceStats> {
  const [byKindRows, totalRows, recommendedRows, genreRows] = await Promise.all([
    db
      .select({ kind: romanceEntries.kind, total: count() })
      .from(romanceEntries)
      .groupBy(romanceEntries.kind),
    db.select({ total: count() }).from(romanceEntries),
    db
      .select({ total: count() })
      .from(romanceEntries)
      .where(eq(romanceEntries.recommendation, "recommend")),
    db.select({ genres: romanceEntries.genres }).from(romanceEntries),
  ]);

  const byKind = Object.fromEntries(
    ROMANCE_KINDS.map((kind) => [kind, 0]),
  ) as Record<RomanceKind, number>;

  for (const row of byKindRows) {
    byKind[row.kind] = Number(row.total);
  }

  const genreCounts = new Map<string, number>();

  for (const row of genreRows) {
    for (const genre of row.genres) {
      genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
    }
  }

  const genres = [...genreCounts.entries()]
    .map(([name, total]) => ({ name, count: total }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    total: Number(totalRows[0]?.total ?? 0),
    byKind,
    recommended: Number(recommendedRows[0]?.total ?? 0),
    totalGenres: genres.length,
    genres,
  };
}

/* 批量操作                                                                     */

/**
 * 批量发布 / 撤回（子集语义）。
 *
 * `ids` 只包含要操作的记录：重复 id 或未知 id 会整体拒绝，避免静默漏改；
 * 事务执行，返回实际更新条数。全量校验只用于重排。
 */
export async function setRomanceEntriesPublished(input: {
  ids: readonly string[];
  published: boolean;
}): Promise<ActionResult<{ updated: number }>> {
  const existing = await db
    .select({ id: romanceEntries.id })
    .from(romanceEntries);
  const existingIds = new Set(existing.map((row) => row.id));
  const incoming = [...new Set(input.ids)];

  if (incoming.length === 0 || incoming.length !== input.ids.length) {
    return fail("VALIDATION", "批量操作至少选择一条记录且不能重复。");
  }

  if (incoming.some((id) => !existingIds.has(id))) {
    return fail("VALIDATION", "所选记录中有不存在的项。");
  }

  await db.transaction(async (tx) => {
    for (const id of incoming) {
      await tx
        .update(romanceEntries)
        .set({ published: input.published })
        .where(eq(romanceEntries.id, id));
    }
  });

  return ok({ updated: incoming.length });
}

/** 批量删除（全量 id 校验，事务）。 */
export async function deleteRomanceEntries(input: {
  ids: readonly string[];
}): Promise<ActionResult<{ updated: number }>> {
  const existing = await db
    .select({ id: romanceEntries.id })
    .from(romanceEntries);
  const existingIds = new Set(existing.map((row) => row.id));
  const incoming = [...new Set(input.ids)];

  if (incoming.length === 0 || incoming.length !== input.ids.length) {
    return fail("VALIDATION", "批量操作至少选择一条记录且不能重复。");
  }

  if (incoming.some((id) => !existingIds.has(id))) {
    return fail("VALIDATION", "所选记录中有不存在的项。");
  }

  await db.transaction(async (tx) => {
    for (const id of incoming) {
      await tx.delete(romanceEntries).where(eq(romanceEntries.id, id));
    }
  });

  return ok({ updated: incoming.length });
}
