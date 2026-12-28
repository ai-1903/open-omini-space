import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  articleCategories,
  articleTags,
  articles,
  categories,
  essayTopics,
  essays,
  media,
  moments,
  tags,
  travelTracks,
  travelWitnesses,
  type TravelTrack,
  type TravelWitness,
} from "@/lib/db/schema";
import {
  fail,
  ok,
  validationFailure,
  violatedConstraint,
  type ActionResult,
} from "@/lib/errors";
import {
  getCommittedSettingValue,
  upsertSetting,
} from "@/lib/services/settings";
import { TRAVEL_DESIGN_KEYS } from "@/lib/settings/travel-design";
import {
  DEFAULT_TRAVEL_HERO,
  TRAVEL_HERO_KEYS,
  type TravelHeroSettings,
} from "@/lib/settings/travel-hero";
import { getDescriptor } from "@/lib/settings/registry";
import { valueSchemaFor } from "@/lib/settings/schema";

/**
 * 旅闻纪行的领域服务：旅迹（`travel_tracks`）与见证（`travel_witnesses`）。
 *
 *  权限语义：服务层不证明身份。 写操作由动作层过 `requireEditor()`；前台读取
 * 只返回 `published` 的旅迹。
 *
 * ── 两个实体为什么在同一个服务里 
 * 见证经常与旅迹一起读（一次出行的照片与文字），合并到一个模块让「读一条旅迹连同
 * 其见证」不必跨两个文件。但两者各自有独立的 CRUD —— 见证可以先存在、之后再关联到
 * 旅迹上（见 schema 里 `track_id` 可空的一条）。
 */

export type TravelRecordView = {
  id: string;
  title: string;
  region: string | null;
  country: string | null;
  cover: string | null;
  tag: string | null;
  /** 票券交通类型；null 表示未标注（旧数据）。 */
  transportKind: TravelTransportKind | null;
  carrier: string | null;
  code: string | null;
  departure: string | null;
  arrival: string | null;
  /** 出发时间（ISO 字符串）。 */
  departAt: string | null;
  /** 到达时间（ISO 字符串）。 */
  arriveAt: string | null;
  gateway: string | null;
  logo: string | null;
  ticketBackground: string | null;
  /** 出发机场三字码（航班用）。 */
  departureCode: string | null;
  /** 到达机场三字码（航班用）。 */
  arrivalCode: string | null;
  /** 本票绑定的文章分类 id。 */
  boundArticleCategoryIds: string[];
  /** 本票绑定的随笔专辑 id。 */
  boundEssayTopicIds: string[];
  /** 本票按标签绑定的文章关键词；null 表示未设置。 */
  boundTags: string[] | null;
  startedOn: string | null;
  endedOn: string | null;
  summary: string | null;
  content: string | null;
  sortOrder: number;
  published: boolean;
  updatedAt: Date;
};

/** 见证可以关联的内容类型。 */
export const TRAVEL_WITNESS_TARGET_KINDS = [
  "article",
  "moment",
  "essay",
] as const;

export type TravelWitnessTargetKind =
  (typeof TRAVEL_WITNESS_TARGET_KINDS)[number];

/** 票券的交通类型：火车、航班、船与自驾。 */
export const TRAVEL_TRANSPORT_KINDS = [
  "train",
  "flight",
  "ship",
  "driving",
] as const;

export type TravelTransportKind = (typeof TRAVEL_TRANSPORT_KINDS)[number];

/**
 * 解析后的关联内容摘要。
 *
 * `href` 由服务层拼好（与前台实际地址一致），调用方不要再拼一次。
 */
export type TravelWitnessTarget = {
  kind: TravelWitnessTargetKind;
  id: string;
  title: string;
  href: string;
  /** 封面地址；无封面时是 null。 */
  cover: string | null;
  /** 内容的发布时间；无发布时间（例如未发布内容）时为 null。 */
  publishedAt: string | null;
};

export type TravelWitnessView = {
  id: string;
  trackId: string | null;
  /** 显式关联的内容类型；null 表示无显式关联。 */
  targetKind: TravelWitnessTargetKind | null;
  /** 显式关联的内容 id；null 表示无显式关联。 */
  targetId: string | null;
  /** 自动匹配关键词（逗号分隔）；null 表示不自动匹配。 */
  matchTags: string | null;
  /** 票券交通类型；null 表示不含票券。 */
  transportKind: TravelTransportKind | null;
  carrier: string | null;
  code: string | null;
  departure: string | null;
  arrival: string | null;
  /** 出发时间（ISO 字符串）；null 表示未填写。 */
  departAt: string | null;
  /** 到达时间（ISO 字符串）；null 表示未填写。 */
  arriveAt: string | null;
  gateway: string | null;
  logo: string | null;
  ticketBackground: string | null;
  title: string;
  content: string | null;
  mediaUrl: string | null;
  occurredOn: string | null;
  sortOrder: number;
  updatedAt: Date;
};

/**
 * 带解析结果的见证（管理列表与公开详情使用）。
 *
 * `related` 是显式关联解析出的目标；解析不到（目标已被删）时为 null。
 * `matches` 是 `matchTags` 自动匹配的结果；显式关联存在时为空数组。
 */
export type TravelWitnessResolved = TravelWitnessView & {
  related: TravelWitnessTarget | null;
  matches: TravelWitnessTarget[];
};

export type TravelRecordDraft = {
  title: string;
  region?: string | null;
  country?: string | null;
  cover?: string | null;
  tag?: string | null;
  transportKind?: TravelTransportKind | null;
  carrier?: string | null;
  code?: string | null;
  departure?: string | null;
  arrival?: string | null;
  departAt?: string | null;
  arriveAt?: string | null;
  gateway?: string | null;
  logo?: string | null;
  ticketBackground?: string | null;
  departureCode?: string | null;
  arrivalCode?: string | null;
  boundArticleCategoryIds?: string[];
  boundEssayTopicIds?: string[];
  boundTags?: string[] | null;
  startedOn?: string | null;
  endedOn?: string | null;
  summary?: string | null;
  content?: string | null;
  sortOrder?: number;
  published?: boolean;
};

export type TravelWitnessDraft = {
  trackId?: string | null;
  /** 显式关联的内容类型；与 targetId 必须成对给出。 */
  targetKind?: TravelWitnessTargetKind | null;
  /** 显式关联的内容 id；与 targetKind 必须成对给出。 */
  targetId?: string | null;
  /** 自动匹配关键词，逗号分隔；仅在 targetId 为空时生效。 */
  matchTags?: string | null;
  /** 票券交通类型；null 表示不含票券。 */
  transportKind?: TravelTransportKind | null;
  carrier?: string | null;
  code?: string | null;
  departure?: string | null;
  arrival?: string | null;
  /** 出发时间（ISO 字符串）。 */
  departAt?: string | null;
  /** 到达时间（ISO 字符串）。 */
  arriveAt?: string | null;
  gateway?: string | null;
  /** 承运方标志图片地址。 */
  logo?: string | null;
  /** 票面背景图片地址。 */
  ticketBackground?: string | null;
  title: string;
  content?: string | null;
  mediaUrl?: string | null;
  occurredOn?: string | null;
  sortOrder?: number;
};

/* 校验                                                                        */

const dateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日期需要是 YYYY-MM-DD 形式。")
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, "日期不存在。");

/**
 * 公开地址：站内路径或 http(s)。
 *
 * 与 `lib/validation/links.ts` 的媒体地址同一条口径。此处只做形状判断，不校验资源
 * 是否存在 —— 封面可能来自外链图床，探测可达性是抓取层的职责。
 */
const mediaUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (value) => value.startsWith("/") || /^https?:\/\//i.test(value),
    "地址需要是站内路径或 http(s) 地址。",
  );

const transportKindSchema = z.enum(TRAVEL_TRANSPORT_KINDS);

/** ISO 8601 时间串；写入侧转成 Date，读取侧统一输出 ISO 字符串。 */
const isoDateTimeSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)), "时间格式无效。");

const recordDraftSchema = z.object({
  title: z.string().trim().min(1, "请填写标题。").max(200, "标题不能超过 200 个字符。"),
  region: z.string().trim().max(120).nullish(),
  country: z.string().trim().max(120).nullish(),
  cover: mediaUrlSchema.nullish(),
  tag: z.string().trim().max(60).nullish(),
  transportKind: transportKindSchema.nullish(),
  carrier: z.string().trim().max(120).nullish(),
  code: z.string().trim().max(40).nullish(),
  departure: z.string().trim().max(120).nullish(),
  arrival: z.string().trim().max(120).nullish(),
  departAt: isoDateTimeSchema.nullish(),
  arriveAt: isoDateTimeSchema.nullish(),
  gateway: z.string().trim().max(80).nullish(),
  logo: mediaUrlSchema.nullish(),
  ticketBackground: mediaUrlSchema.nullish(),
  departureCode: z
    .string()
    .trim()
    .max(8)
    .transform((value) => value.toUpperCase())
    .nullish(),
  arrivalCode: z
    .string()
    .trim()
    .max(8)
    .transform((value) => value.toUpperCase())
    .nullish(),
  boundArticleCategoryIds: z.array(z.string().uuid()).max(50).default([]),
  boundEssayTopicIds: z.array(z.string().uuid()).max(50).default([]),
  boundTags: z
    .array(z.string().trim().min(1).max(30))
    .max(20)
    .nullish(),
  startedOn: dateSchema.nullish(),
  endedOn: dateSchema.nullish(),
  summary: z.string().trim().max(500).nullish(),
  content: z.string().max(2_000_000).nullish(),
  sortOrder: z.number().int().min(-100_000).max(100_000).default(0),
  published: z.boolean().default(true),
});

const recordPatchSchema = recordDraftSchema.partial();

/** 一条见证最多几个自动匹配关键词。 */
export const MAX_WITNESS_MATCH_TAGS = 20;

/** 单个自动匹配关键词的最大长度。 */
export const MAX_WITNESS_MATCH_TAG_LENGTH = 30;

const witnessTargetKindSchema = z.enum(TRAVEL_WITNESS_TARGET_KINDS);

const witnessDraftSchema = z.object({
  trackId: z.string().uuid().nullish(),
  targetKind: witnessTargetKindSchema.nullish(),
  targetId: z.string().uuid().nullish(),
  matchTags: z.string().trim().max(500).nullish(),
  transportKind: transportKindSchema.nullish(),
  carrier: z.string().trim().max(120).nullish(),
  code: z.string().trim().max(40).nullish(),
  departure: z.string().trim().max(120).nullish(),
  arrival: z.string().trim().max(120).nullish(),
  departAt: isoDateTimeSchema.nullish(),
  arriveAt: isoDateTimeSchema.nullish(),
  gateway: z.string().trim().max(80).nullish(),
  logo: mediaUrlSchema.nullish(),
  ticketBackground: mediaUrlSchema.nullish(),
  title: z.string().trim().min(1, "请填写标题。").max(200, "标题不能超过 200 个字符。"),
  content: z.string().max(200_000).nullish(),
  mediaUrl: mediaUrlSchema.nullish(),
  occurredOn: dateSchema.nullish(),
  sortOrder: z.number().int().min(-100_000).max(100_000).default(0),
});

const witnessPatchSchema = witnessDraftSchema.partial();

/* 投影                                                                        */

function toRecordView(row: TravelTrack): TravelRecordView {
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
    departAt: row.departAt === null ? null : row.departAt.toISOString(),
    arriveAt: row.arriveAt === null ? null : row.arriveAt.toISOString(),
    gateway: row.gateway,
    logo: row.logo,
    ticketBackground: row.ticketBackground,
    departureCode: row.departureCode,
    arrivalCode: row.arrivalCode,
    boundArticleCategoryIds: row.boundArticleCategoryIds,
    boundEssayTopicIds: row.boundEssayTopicIds,
    boundTags: row.boundTags,
    startedOn: row.startedOn,
    endedOn: row.endedOn,
    summary: row.summary,
    content: row.content,
    sortOrder: row.sortOrder,
    published: row.published,
    updatedAt: row.updatedAt,
  };
}

function toWitnessView(row: TravelWitness): TravelWitnessView {
  return {
    id: row.id,
    trackId: row.trackId,
    targetKind: row.targetKind,
    targetId: row.targetId,
    matchTags: row.matchTags,
    transportKind: row.transportKind,
    carrier: row.carrier,
    code: row.code,
    departure: row.departure,
    arrival: row.arrival,
    departAt: row.departAt === null ? null : row.departAt.toISOString(),
    arriveAt: row.arriveAt === null ? null : row.arriveAt.toISOString(),
    gateway: row.gateway,
    logo: row.logo,
    ticketBackground: row.ticketBackground,
    title: row.title,
    content: row.content,
    mediaUrl: row.mediaUrl,
    occurredOn: row.occurredOn,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt,
  };
}

/* 显示配置                                                                     */

export type TravelDisplayConfig = {
  enabled: boolean;
  searchApp: boolean;
  searchContent: boolean;
  /** 车票列表区块的标题。 */
  ticketSectionTitle: string;
  /** 详情页右侧「下一站」标签；空串表示不显示该区块。 */
  nextStopLabel: string;
  /** 「下一站」标签旁的文字。 */
  nextStopValue: string;
  /** 详情页右侧自定义图片；空串表示不显示。 */
  nextStopImage: string;
  /** 看板右侧第一张目的地卡片的标题与副标题。 */
  nextStopPrimaryTitle: string;
  nextStopPrimaryCaption: string;
  /** 看板右侧第二张目的地卡片的标题与副标题。 */
  nextStopSecondaryTitle: string;
  nextStopSecondaryCaption: string;
};

/**
 * 前台展示所需的旅闻纪行设置（读已发布版本）。
 *
 * 与 `getMonumentDisplayConfig` 同一形状：服务端组件先读本配置，再决定是否渲染
 * 旅迹列表与见证区块。搜索两项先读出，等搜索索引接入 App 内容时使用，避免届时再
 * 改一次读取口径。
 */
export async function getTravelDisplayConfig(): Promise<TravelDisplayConfig> {
  const [
    enabled,
    searchApp,
    searchContent,
    ticketSectionTitle,
    nextStopLabel,
    nextStopValue,
    nextStopImage,
    nextStopPrimaryTitle,
    nextStopPrimaryCaption,
    nextStopSecondaryTitle,
    nextStopSecondaryCaption,
  ] = await Promise.all([
    getCommittedSettingValue<boolean>("apps.travel.enabled", false),
    getCommittedSettingValue<boolean>("apps.travel.searchApp", true),
    getCommittedSettingValue<boolean>("apps.travel.searchContent", true),
    getCommittedSettingValue<string>(
      TRAVEL_DESIGN_KEYS.ticketSectionTitle,
      "大地纪行",
    ),
    getCommittedSettingValue<string>(TRAVEL_DESIGN_KEYS.nextStopLabel, ""),
    getCommittedSettingValue<string>(TRAVEL_DESIGN_KEYS.nextStopValue, ""),
    getCommittedSettingValue<string>(TRAVEL_DESIGN_KEYS.nextStopImage, ""),
    getCommittedSettingValue<string>(
      TRAVEL_DESIGN_KEYS.nextStopPrimaryTitle,
      "",
    ),
    getCommittedSettingValue<string>(
      TRAVEL_DESIGN_KEYS.nextStopPrimaryCaption,
      "",
    ),
    getCommittedSettingValue<string>(
      TRAVEL_DESIGN_KEYS.nextStopSecondaryTitle,
      "",
    ),
    getCommittedSettingValue<string>(
      TRAVEL_DESIGN_KEYS.nextStopSecondaryCaption,
      "",
    ),
  ]);

  return {
    enabled,
    searchApp,
    searchContent,
    ticketSectionTitle,
    nextStopLabel,
    nextStopValue,
    nextStopImage,
    nextStopPrimaryTitle,
    nextStopPrimaryCaption,
    nextStopSecondaryTitle,
    nextStopSecondaryCaption,
  };
}

/** 绑定选择器的候选：全部分类与随笔专辑。 */
export async function listTravelBindingOptions(): Promise<{
  categories: Array<{ id: string; slug: string; name: string }>;
  essayTopics: Array<{ id: string; slug: string; name: string }>;
}> {
  const [categoryRows, topicRows] = await Promise.all([
    db
      .select({
        id: categories.id,
        slug: categories.slug,
        name: categories.name,
      })
      .from(categories)
      .orderBy(asc(categories.sortOrder), asc(categories.name)),
    db
      .select({
        id: essayTopics.id,
        slug: essayTopics.slug,
        name: essayTopics.name,
      })
      .from(essayTopics)
      .orderBy(asc(essayTopics.name)),
  ]);

  return { categories: categoryRows, essayTopics: topicRows };
}

/**
 * 前台展示所需的旅闻纪行顶部卡片设置（读已发布版本）。
 *
 * 占位符（`{year}` / `{daysPassed}` / `{daysLeft}`）原样返回，由前台按当前年份与
 * 进度替换；服务层不拼文案。
 */
export async function getTravelHeroConfig(): Promise<TravelHeroSettings> {
  const keys = Object.entries(TRAVEL_HERO_KEYS) as Array<
    [keyof TravelHeroSettings, string]
  >;

  const values = await Promise.all(
    keys.map(([field, key]) =>
      getCommittedSettingValue(key, DEFAULT_TRAVEL_HERO[field]),
    ),
  );

  return Object.fromEntries(
    keys.map(([field], index) => [field, values[index]]),
  ) as TravelHeroSettings;
}

/**
 * 保存 hero 顶部卡片设置（供 App「页面设计」页调用）。
 *
 * 每个字段都按注册表里对应描述符的值模式校验，再以该描述符的分类、说明与暴露域写库
 * —— 与后台表单走同一条登记规则，避免出现第二套元数据。
 */
export async function saveTravelHeroSettings(
  patch: Partial<TravelHeroSettings>,
): Promise<ActionResult<TravelHeroSettings>> {
  const fields = Object.keys(patch) as Array<keyof TravelHeroSettings>;

  if (fields.length === 0) return ok(await getTravelHeroConfig());

  const validated: Array<{ key: string; value: unknown }> = [];

  for (const field of fields) {
    const key = TRAVEL_HERO_KEYS[field];
    const descriptor = getDescriptor(key);

    if (descriptor === undefined) {
      return fail("VALIDATION", `未知的顶部卡片设置项：${field}。`);
    }

    const parsed = valueSchemaFor(descriptor).safeParse(patch[field]);

    if (!parsed.success) {
      return fail("VALIDATION", `「${descriptor.label}」的值不合法。`, {
        [field]: [`「${descriptor.label}」的值不合法。`],
      });
    }

    validated.push({ key, value: parsed.data });
  }

  for (const item of validated) {
    const descriptor = getDescriptor(item.key);

    if (descriptor === undefined) continue;

    const result = await upsertSetting({
      key: item.key,
      value: item.value,
      category: descriptor.group,
      description: descriptor.description,
      exposure: descriptor.exposure,
    });

    if (!result.ok) {
      return fail("VALIDATION", "保存顶部卡片设置失败。");
    }
  }

  return ok(await getTravelHeroConfig());
}

/* 旅迹                                                                        */

/**
 * 后台列表：全部旅迹（含未发布），可按标题/地名搜索。
 *
 * 与页面列表同一种游标约定：`(sortOrder asc, id asc)`，游标不透明。
 */
export async function listTravelRecords(input?: {
  matching?: string;
  limit?: number;
  cursor?: string | null;
}): Promise<{ items: TravelRecordView[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(input?.limit ?? 20, 1), 100);
  const keyword = input?.matching?.trim();
  const position = decodeTravelCursor(input?.cursor);

  const clauses: SQL<unknown>[] = [];

  if (keyword) {
    clauses.push(
      or(
        ilike(travelTracks.title, `%${keyword}%`),
        ilike(travelTracks.region, `%${keyword}%`),
        ilike(travelTracks.country, `%${keyword}%`),
      ) as SQL<unknown>,
    );
  }

  if (position) {
    clauses.push(
      sql`(${travelTracks.sortOrder}, ${travelTracks.id}) > (${Number(position.key)}::integer, ${position.id}::uuid)`,
    );
  }

  const rows = await db
    .select()
    .from(travelTracks)
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(asc(travelTracks.sortOrder), asc(travelTracks.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: pageRows.map(toRecordView),
    nextCursor:
      hasMore && pageRows.length > 0
        ? encodeTravelCursor(pageRows[pageRows.length - 1])
        : null,
  };
}

/**
 * 前台：按 id 取一条已发布的旅迹，连同其见证（按 `sortOrder`）。
 *
 * 与 `getTravelRecord` 的区别是权限语义：前者是后台语义（草稿也返回），后者只返回
 * 已发布的；草稿与不存在返回同一个 `null`，调用方据此 404 —— 草稿的存在本身不该从
 * 公开读取里漏出去。
 *
 *  旅迹目前无 slug 列（0.40 提纲没要求，公开地址格式未定），所以只能按 id
 * 取。若前端最终确定公开地址是 `/travel/<slug>`，需要新增一列 + 一条迁移，到时再补
 * 按 slug 的重载；不要在无列的情况下伪造一个「slug」。
 */
/** 详情页绑定内容的条数上限（文章合并去重后、随笔各自）。 */
const MAX_BOUND_CONTENT = 50;

export type TravelBoundArticle = {
  id: string;
  title: string;
  slug: string;
  href: string;
  summary: string | null;
  cover: string | null;
  publishedAt: string | null;
};

export type TravelBoundEssay = {
  id: string;
  title: string;
  slug: string;
  href: string;
  summary: string | null;
  publishedAt: string | null;
};

/** 公开详情：旅迹票券字段 + 按本票绑定自动列出的文章与随笔。 */
export type PublishedTravelRecord = TravelRecordView & {
  articles: TravelBoundArticle[];
  essays: TravelBoundEssay[];
};

type BoundArticleRow = {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  cover: string | null;
  publishedAt: Date | null;
};

const boundArticleColumns = {
  id: articles.id,
  title: articles.title,
  slug: articles.slug,
  summary: articles.excerpt,
  cover: media.url,
  publishedAt: articles.publishedAt,
};

/**
 * 本票绑定的文章：所选分类与标签关键词取并集，任一命中即入选。
 *
 * 标签按文章标签名匹配：大小写不敏感、完整词相等。分类与标签各自查一次再合并去重，
 * 避免一条 OR 查询里混用两种连接把结果放大。
 */
async function loadBoundArticles(track: TravelTrack): Promise<TravelBoundArticle[]> {
  const categoryIds = track.boundArticleCategoryIds;
  const keywords = (track.boundTags ?? []).map((tag) => tag.toLowerCase());

  const [byCategory, byTag] = await Promise.all([
    categoryIds.length > 0
      ? db
          .select(boundArticleColumns)
          .from(articles)
          .innerJoin(
            articleCategories,
            eq(articleCategories.articleId, articles.id),
          )
          .leftJoin(media, eq(media.id, articles.coverMediaId))
          .where(
            and(
              inArray(articleCategories.categoryId, categoryIds),
              eq(articles.status, "published"),
              sql`${articles.publishedAt} is not null`,
            ),
          )
          .orderBy(desc(articles.publishedAt))
          .limit(MAX_BOUND_CONTENT)
      : Promise.resolve([] as BoundArticleRow[]),
    keywords.length > 0
      ? db
          .select(boundArticleColumns)
          .from(articleTags)
          .innerJoin(tags, eq(tags.id, articleTags.tagId))
          .innerJoin(articles, eq(articles.id, articleTags.articleId))
          .leftJoin(media, eq(media.id, articles.coverMediaId))
          .where(
            and(
              inArray(sql`lower(${tags.name})`, keywords),
              eq(articles.status, "published"),
              sql`${articles.publishedAt} is not null`,
            ),
          )
          .orderBy(desc(articles.publishedAt))
          .limit(MAX_BOUND_CONTENT)
      : Promise.resolve([] as BoundArticleRow[]),
  ]);

  const unique = new Map<string, BoundArticleRow>();

  for (const row of [...byCategory, ...byTag]) {
    if (!unique.has(row.id)) unique.set(row.id, row);
  }

  return [...unique.values()]
    .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
    .slice(0, MAX_BOUND_CONTENT)
    .map((row) => ({
      id: row.id,
      title: row.title,
      slug: row.slug,
      href: `/posts/${row.slug}`,
      summary: row.summary,
      cover: row.cover,
      publishedAt: isoOrNull(row.publishedAt),
    }));
}

/** 本票绑定的随笔：所选专辑下的已发布随笔，按发布时间倒序。 */
async function loadBoundEssays(track: TravelTrack): Promise<TravelBoundEssay[]> {
  const topicIds = track.boundEssayTopicIds;

  if (topicIds.length === 0) return [];

  const rows = await db
    .select({
      id: essays.id,
      title: essays.title,
      slug: essays.slug,
      summary: essays.excerpt,
      publishedAt: essays.publishedAt,
    })
    .from(essays)
    .where(
      and(
        inArray(essays.topicId, topicIds),
        eq(essays.status, "published"),
      ),
    )
    .orderBy(desc(essays.publishedAt))
    .limit(MAX_BOUND_CONTENT);

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    slug: row.slug,
    href: `/essays/${row.slug}`,
    summary: row.summary,
    publishedAt: isoOrNull(row.publishedAt),
  }));
}

/** 读取本票绑定的文章与随笔（只取已发布）。 */
async function loadBoundContent(track: TravelTrack): Promise<{
  articles: TravelBoundArticle[];
  essays: TravelBoundEssay[];
}> {
  const [articles, essays] = await Promise.all([
    loadBoundArticles(track),
    loadBoundEssays(track),
  ]);

  return { articles, essays };
}

async function publishedTravelRow(id: string) {
  const [row] = await db
    .select()
    .from(travelTracks)
    .where(
      and(
        eq(travelTracks.id, id),
        eq(travelTracks.published, true),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function getPublishedTravelSummary(id: string): Promise<TravelRecordView | null> {
  const row = await publishedTravelRow(id);
  return row ? toRecordView(row) : null;
}

export async function getPublishedTravelRecord(input: {
  by: { id: string };
}): Promise<PublishedTravelRecord | null> {
  const row = await publishedTravelRow(input.by.id);
  if (!row) return null;

  const bound = await loadBoundContent(row);

  return { ...toRecordView(row), ...bound };
}

/** 前台：只有已发布的旅迹，按 `sortOrder` 升序。 */
export async function listPublishedTravelRecords(input?: {
  limit?: number;
  cursor?: string | null;
}): Promise<{ items: TravelRecordView[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(input?.limit ?? 20, 1), 100);
  const position = decodeTravelCursor(input?.cursor);

  const clauses: SQL<unknown>[] = [eq(travelTracks.published, true)];

  if (position) {
    clauses.push(
      sql`(${travelTracks.sortOrder}, ${travelTracks.id}) > (${Number(position.key)}::integer, ${position.id}::uuid)`,
    );
  }

  const rows = await db
    .select()
    .from(travelTracks)
    .where(and(...clauses))
    .orderBy(asc(travelTracks.sortOrder), asc(travelTracks.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: pageRows.map(toRecordView),
    nextCursor:
      hasMore && pageRows.length > 0
        ? encodeTravelCursor(pageRows[pageRows.length - 1])
        : null,
  };
}

const TRAVEL_CURSOR_PREFIX = "t1";

function encodeTravelCursor(row: TravelTrack): string {
  return Buffer.from(
    JSON.stringify({
      v: TRAVEL_CURSOR_PREFIX,
      key: String(row.sortOrder).padStart(12, "0"),
      id: row.id,
    }),
  ).toString("base64url");
}

function decodeTravelCursor(
  cursor: string | null | undefined,
): { key: string; id: string } | null {
  if (cursor === null || cursor === undefined) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as { v?: unknown; key?: unknown; id?: unknown };

    if (
      parsed.v !== TRAVEL_CURSOR_PREFIX ||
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

/** 按 id 取一条旅迹（含未发布）。 */
export async function getTravelRecord(input: {
  by: { id: string };
}): Promise<TravelRecordView | null> {
  const [row] = await db
    .select()
    .from(travelTracks)
    .where(eq(travelTracks.id, input.by.id))
    .limit(1);

  return row ? toRecordView(row) : null;
}

/** 旅迹（票券本体）的票务字段归一化结果。 */
type TravelTrackTicket = {
  transportKind: TravelTransportKind | null;
  carrier: string | null;
  code: string | null;
  departure: string | null;
  arrival: string | null;
  departAt: Date | null;
  arriveAt: Date | null;
  gateway: string | null;
  logo: string | null;
  ticketBackground: string | null;
  departureCode: string | null;
  arrivalCode: string | null;
  boundArticleCategoryIds: string[];
  boundEssayTopicIds: string[];
  boundTags: string[] | null;
};

/**
 * 校验并归一化旅迹的票务与绑定字段。
 *
 * 规则：
 * - 填写票面基础信息（承运方 / 编号 / 站口 / 标志 / 票面背景）时必须选择交通类型；
 * - `driving`（自驾）不含票面基础信息，只保留路线与日期；
 * - 时间顺序宽松，不做拒绝。
 */
async function validateTravelTrackTicket(
  input: {
    transportKind?: TravelTransportKind | null;
    carrier?: string | null;
    code?: string | null;
    departure?: string | null;
    arrival?: string | null;
    departAt?: string | null;
    arriveAt?: string | null;
    gateway?: string | null;
    logo?: string | null;
    ticketBackground?: string | null;
    departureCode?: string | null;
    arrivalCode?: string | null;
    boundArticleCategoryIds?: string[];
    boundEssayTopicIds?: string[];
    boundTags?: string[] | null;
  },
  current?: TravelTrack,
): Promise<ActionResult<TravelTrackTicket>> {
  const transportKind = mergedTicket(
    input.transportKind,
    current?.transportKind ?? null,
  );
  const carrier = mergedTicket(input.carrier, current?.carrier ?? null);
  const code = mergedTicket(input.code, current?.code ?? null);
  const departure = mergedTicket(input.departure, current?.departure ?? null);
  const arrival = mergedTicket(input.arrival, current?.arrival ?? null);
  const departAtRaw = mergedTicket(
    input.departAt,
    current?.departAt == null ? null : current.departAt.toISOString(),
  );
  const arriveAtRaw = mergedTicket(
    input.arriveAt,
    current?.arriveAt == null ? null : current.arriveAt.toISOString(),
  );
  const gateway = mergedTicket(input.gateway, current?.gateway ?? null);
  const logo = mergedTicket(input.logo, current?.logo ?? null);
  const ticketBackground = mergedTicket(
    input.ticketBackground,
    current?.ticketBackground ?? null,
  );
  const departureCode = mergedTicket(
    input.departureCode,
    current?.departureCode ?? null,
  );
  const arrivalCode = mergedTicket(
    input.arrivalCode,
    current?.arrivalCode ?? null,
  );

  const boundArticleCategoryIds = [
    ...new Set(
      input.boundArticleCategoryIds ??
        current?.boundArticleCategoryIds ??
        [],
    ),
  ];
  const boundEssayTopicIds = [
    ...new Set(
      input.boundEssayTopicIds ?? current?.boundEssayTopicIds ?? [],
    ),
  ];

  const rawTags = mergedTicket(input.boundTags, current?.boundTags ?? null);
  const boundTags =
    rawTags === null
      ? null
      : [
          ...new Map(
            rawTags
              .map((tag) => tag.trim())
              .filter((tag) => tag !== "")
              .map((tag) => [tag.toLowerCase(), tag]),
          ).values(),
        ];

  if (boundArticleCategoryIds.length > 0) {
    const found = await db
      .select({ id: categories.id })
      .from(categories)
      .where(inArray(categories.id, boundArticleCategoryIds));

    if (found.length !== boundArticleCategoryIds.length) {
      return fail("VALIDATION", "有文章分类不存在。", {
        boundArticleCategoryIds: ["有文章分类不存在。"],
      });
    }
  }

  if (boundEssayTopicIds.length > 0) {
    const found = await db
      .select({ id: essayTopics.id })
      .from(essayTopics)
      .where(inArray(essayTopics.id, boundEssayTopicIds));

    if (found.length !== boundEssayTopicIds.length) {
      return fail("VALIDATION", "有随笔专辑不存在。", {
        boundEssayTopicIds: ["有随笔专辑不存在。"],
      });
    }
  }

  const hasTicketInfo = [carrier, code, gateway, logo, ticketBackground].some(
    (value) => value !== null && value !== "",
  );

  if (hasTicketInfo && transportKind === null) {
    return fail("VALIDATION", "填写票面信息时请选择交通类型。", {
      transportKind: ["填写票面信息时请选择交通类型。"],
    });
  }

  if (transportKind === "driving" && hasTicketInfo) {
    return fail("VALIDATION", "自驾不填写承运方、编号、站口、标志与票面背景。", {
      transportKind: ["自驾不填写票面基础信息。"],
    });
  }

  return ok({
    transportKind,
    carrier,
    code,
    departure,
    arrival,
    departAt: departAtRaw === null ? null : new Date(departAtRaw),
    arriveAt: arriveAtRaw === null ? null : new Date(arriveAtRaw),
    gateway,
    logo,
    ticketBackground,
    departureCode,
    arrivalCode,
    boundArticleCategoryIds,
    boundEssayTopicIds,
    boundTags,
  });
}

export async function createTravelRecord(
  draft: TravelRecordDraft,
): Promise<ActionResult<TravelRecordView>> {
  const parsed = recordDraftSchema.safeParse(draft);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;

  if (data.startedOn && data.endedOn && data.endedOn < data.startedOn) {
    return fail("VALIDATION", "结束日期不能早于开始日期。", {
      endedOn: ["结束日期不能早于开始日期。"],
    });
  }

  const ticket = await validateTravelTrackTicket(data);

  if (!ticket.ok) return ticket;

  const [row] = await db
    .insert(travelTracks)
    .values({
      title: data.title,
      region: data.region ?? null,
      country: data.country ?? null,
      cover: data.cover ?? null,
      tag: data.tag ?? null,
      transportKind: ticket.data.transportKind,
      carrier: ticket.data.carrier,
      code: ticket.data.code,
      departure: ticket.data.departure,
      arrival: ticket.data.arrival,
      departAt: ticket.data.departAt,
      arriveAt: ticket.data.arriveAt,
      gateway: ticket.data.gateway,
      logo: ticket.data.logo,
      ticketBackground: ticket.data.ticketBackground,
      departureCode: ticket.data.departureCode,
      arrivalCode: ticket.data.arrivalCode,
      boundArticleCategoryIds: ticket.data.boundArticleCategoryIds,
      boundEssayTopicIds: ticket.data.boundEssayTopicIds,
      boundTags: ticket.data.boundTags,
      startedOn: data.startedOn ?? null,
      endedOn: data.endedOn ?? null,
      summary: data.summary ?? null,
      content: data.content ?? null,
      sortOrder: data.sortOrder,
      published: data.published,
    })
    .returning();

  return ok(toRecordView(row));
}

export async function updateTravelRecord(input: {
  id: string;
  patch: Partial<TravelRecordDraft>;
}): Promise<ActionResult<TravelRecordView>> {
  const parsed = recordPatchSchema.safeParse(input.patch);
  if (!parsed.success) return validationFailure(parsed.error);

  const [current] = await db
    .select()
    .from(travelTracks)
    .where(eq(travelTracks.id, input.id))
    .limit(1);

  if (!current) return fail("NOT_FOUND", "旅迹不存在。");

  const patch = parsed.data;
  const startedOn =
    patch.startedOn !== undefined ? patch.startedOn : current.startedOn;
  const endedOn = patch.endedOn !== undefined ? patch.endedOn : current.endedOn;

  if (startedOn && endedOn && endedOn < startedOn) {
    return fail("VALIDATION", "结束日期不能早于开始日期。", {
      endedOn: ["结束日期不能早于开始日期。"],
    });
  }

  const ticket = await validateTravelTrackTicket(patch, current);

  if (!ticket.ok) return ticket;

  const [row] = await db
    .update(travelTracks)
    .set({
      title: patch.title ?? current.title,
      region: patch.region !== undefined ? patch.region : current.region,
      country: patch.country !== undefined ? patch.country : current.country,
      cover: patch.cover !== undefined ? patch.cover : current.cover,
      tag: patch.tag !== undefined ? patch.tag : current.tag,
      transportKind: ticket.data.transportKind,
      carrier: ticket.data.carrier,
      code: ticket.data.code,
      departure: ticket.data.departure,
      arrival: ticket.data.arrival,
      departAt: ticket.data.departAt,
      arriveAt: ticket.data.arriveAt,
      gateway: ticket.data.gateway,
      logo: ticket.data.logo,
      ticketBackground: ticket.data.ticketBackground,
      departureCode: ticket.data.departureCode,
      arrivalCode: ticket.data.arrivalCode,
      boundArticleCategoryIds: ticket.data.boundArticleCategoryIds,
      boundEssayTopicIds: ticket.data.boundEssayTopicIds,
      boundTags: ticket.data.boundTags,
      startedOn,
      endedOn,
      summary: patch.summary !== undefined ? patch.summary : current.summary,
      content: patch.content !== undefined ? patch.content : current.content,
      sortOrder: patch.sortOrder ?? current.sortOrder,
      published: patch.published ?? current.published,
    })
    .where(eq(travelTracks.id, input.id))
    .returning();

  return ok(toRecordView(row));
}

export async function deleteTravelRecord(
  id: string,
): Promise<ActionResult<void>> {
  const [row] = await db
    .delete(travelTracks)
    .where(eq(travelTracks.id, id))
    .returning({ id: travelTracks.id });

  if (!row) return fail("NOT_FOUND", "旅迹不存在。");

  return ok();
}

/* 关联解析                                                                     */

/** 一条见证自动匹配最多返回几条关联内容。 */
export const MAX_WITNESS_MATCH_RESULTS = 10;

/** 见证目标的候选列表上限。 */
const WITNESS_TARGET_OPTION_LIMIT = 20;

/** 把正文首行压成标题（瞬息无标题列）。 */
function momentTitle(content: string): string {
  const [firstLine] = content.split("\n");
  const flat = (firstLine ?? "").trim();

  if (flat === "") return "一条瞬息";

  return flat.length <= 60 ? flat : `${flat.slice(0, 60)}…`;
}

function targetHref(
  kind: TravelWitnessTargetKind,
  id: string,
  slug: string | null,
): string {
  if (kind === "article") return `/posts/${slug ?? id}`;
  if (kind === "essay") return `/essays/${slug ?? id}`;
  return `/trice/${id}`;
}

function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/**
 * 解析见证显式关联的目标。
 *
 * 返回 map 的键是 `kind:id`。目标已被删除时 map 里无对应项，调用方把见证当作
 * 未关联处理 —— 见证本身保留。
 */
async function loadExplicitTargets(
  rows: readonly TravelWitness[],
  options: { publishedOnly: boolean },
): Promise<Map<string, TravelWitnessTarget>> {
  const byKind: Record<TravelWitnessTargetKind, string[]> = {
    article: [],
    essay: [],
    moment: [],
  };

  for (const row of rows) {
    if (row.targetKind === null || row.targetId === null) continue;
    byKind[row.targetKind].push(row.targetId);
  }

  const targets = new Map<string, TravelWitnessTarget>();
  const articleIds = [...new Set(byKind.article)];
  const essayIds = [...new Set(byKind.essay)];
  const momentIds = [...new Set(byKind.moment)];
  const withVisibility = <T>(condition: T | undefined): T | undefined =>
    options.publishedOnly ? condition : undefined;

  if (articleIds.length > 0) {
    const articleRows = await db
      .select({
        id: articles.id,
        title: articles.title,
        slug: articles.slug,
        publishedAt: articles.publishedAt,
        cover: media.url,
      })
      .from(articles)
      .leftJoin(media, eq(media.id, articles.coverMediaId))
      .where(
        and(
          inArray(articles.id, articleIds),
          withVisibility(
            and(
              eq(articles.status, "published"),
              sql`${articles.publishedAt} is not null`,
            ),
          ),
        ),
      );

    for (const row of articleRows) {
      targets.set(`article:${row.id}`, {
        kind: "article",
        id: row.id,
        title: row.title,
        href: targetHref("article", row.id, row.slug),
        cover: row.cover,
        publishedAt: isoOrNull(row.publishedAt),
      });
    }
  }

  if (essayIds.length > 0) {
    const essayRows = await db
      .select({
        id: essays.id,
        title: essays.title,
        slug: essays.slug,
      })
      .from(essays)
      .where(
        and(
          inArray(essays.id, essayIds),
          withVisibility(eq(essays.status, "published")),
        ),
      );

    for (const row of essayRows) {
      targets.set(`essay:${row.id}`, {
        kind: "essay",
        id: row.id,
        title: row.title,
        href: targetHref("essay", row.id, row.slug),
        cover: null,
        publishedAt: null,
      });
    }
  }

  if (momentIds.length > 0) {
    const momentRows = await db
      .select({
        id: moments.id,
        content: moments.content,
        publishedAt: moments.publishedAt,
      })
      .from(moments)
      .where(
        and(
          inArray(moments.id, momentIds),
          withVisibility(eq(moments.status, "published")),
        ),
      );

    for (const row of momentRows) {
      targets.set(`moment:${row.id}`, {
        kind: "moment",
        id: row.id,
        title: momentTitle(row.content),
        href: targetHref("moment", row.id, null),
        cover: null,
        publishedAt: isoOrNull(row.publishedAt),
      });
    }
  }

  return targets;
}

/** 把 matchTags 拆成关键词并统一小写；非法时返回一句给人看的话。 */
function parseMatchTags(
  raw: string | null | undefined,
): { ok: true; keywords: string[]; stored: string | null } | { ok: false; message: string } {
  if (raw === null || raw === undefined) return { ok: true, keywords: [], stored: null };

  const parts = raw
    .split(/[,，]/)
    .map((part) => part.trim())
    .filter((part) => part !== "");

  if (parts.length === 0) return { ok: true, keywords: [], stored: null };

  if (parts.length > MAX_WITNESS_MATCH_TAGS) {
    return {
      ok: false,
      message: `自动匹配关键词最多 ${MAX_WITNESS_MATCH_TAGS} 个。`,
    };
  }

  const tooLong = parts.find((part) => part.length > MAX_WITNESS_MATCH_TAG_LENGTH);

  if (tooLong !== undefined) {
    return {
      ok: false,
      message: `单个关键词最多 ${MAX_WITNESS_MATCH_TAG_LENGTH} 个字符。`,
    };
  }

  const unique = [...new Map(parts.map((part) => [part.toLowerCase(), part])).values()];

  return { ok: true, keywords: unique.map((part) => part.toLowerCase()), stored: unique.join(",") };
}

/**
 * 按 matchTags 自动匹配文章与随笔。
 *
 * 文章按标签名、随笔按专题名（随笔无独立标签，专题是其组织维度）做交集匹配：
 * 任一个关键词命中即计入；大小写不敏感、按完整词相等比较。结果去重、按发布时间倒序，
 * 每条见证最多 `MAX_WITNESS_MATCH_RESULTS` 条。
 */
async function loadAutoMatches(
  rows: readonly TravelWitness[],
  options: { publishedOnly: boolean },
): Promise<Map<string, TravelWitnessTarget[]>> {
  const result = new Map<string, TravelWitnessTarget[]>();
  const keywordSets = new Map<string, Set<string>>();

  for (const row of rows) {
    if (row.targetId !== null) continue;

    const parsed = parseMatchTags(row.matchTags);

    if (!parsed.ok || parsed.keywords.length === 0) continue;

    keywordSets.set(row.id, new Set(parsed.keywords));
  }

  if (keywordSets.size === 0) return result;

  const allKeywords = [
    ...new Set([...keywordSets.values()].flatMap((set) => [...set])),
  ];

  const tagRows = await db
    .select({ id: tags.id, name: tags.name })
    .from(tags)
    .where(inArray(sql`lower(${tags.name})`, allKeywords));

  const candidateArticles: { tagName: string; target: TravelWitnessTarget }[] = [];

  if (tagRows.length > 0) {
    const articleRows = await db
      .select({
        tagId: articleTags.tagId,
        id: articles.id,
        title: articles.title,
        slug: articles.slug,
        publishedAt: articles.publishedAt,
        cover: media.url,
        tagName: tags.name,
      })
      .from(articleTags)
      .innerJoin(tags, eq(tags.id, articleTags.tagId))
      .innerJoin(articles, eq(articles.id, articleTags.articleId))
      .leftJoin(media, eq(media.id, articles.coverMediaId))
      .where(
        and(
          inArray(
            articleTags.tagId,
            tagRows.map((row) => row.id),
          ),
          options.publishedOnly
            ? and(
                eq(articles.status, "published"),
                sql`${articles.publishedAt} is not null`,
              )
            : undefined,
        ),
      );

    for (const row of articleRows) {
      candidateArticles.push({
        tagName: row.tagName.toLowerCase(),
        target: {
          kind: "article",
          id: row.id,
          title: row.title,
          href: targetHref("article", row.id, row.slug),
          cover: row.cover,
          publishedAt: isoOrNull(row.publishedAt),
        },
      });
    }
  }

  const topicRows = await db
    .select({ id: essayTopics.id, name: essayTopics.name })
    .from(essayTopics)
    .where(inArray(sql`lower(${essayTopics.name})`, allKeywords));

  const candidateEssays: { topicName: string; target: TravelWitnessTarget }[] = [];

  if (topicRows.length > 0) {
    const essayRows = await db
      .select({
        id: essays.id,
        title: essays.title,
        slug: essays.slug,
        publishedAt: essays.publishedAt,
        topicName: essayTopics.name,
      })
      .from(essays)
      .innerJoin(essayTopics, eq(essayTopics.id, essays.topicId))
      .where(
        and(
          inArray(
            essays.topicId,
            topicRows.map((row) => row.id),
          ),
          options.publishedOnly ? eq(essays.status, "published") : undefined,
        ),
      );

    for (const row of essayRows) {
      candidateEssays.push({
        topicName: row.topicName.toLowerCase(),
        target: {
          kind: "essay",
          id: row.id,
          title: row.title,
          href: targetHref("essay", row.id, row.slug),
          cover: null,
          publishedAt: isoOrNull(row.publishedAt),
        },
      });
    }
  }

  for (const [witnessId, keywords] of keywordSets) {
    const seen = new Set<string>();
    const matches: TravelWitnessTarget[] = [];

    for (const candidate of candidateArticles) {
      if (!keywords.has(candidate.tagName)) continue;

      const key = `${candidate.target.kind}:${candidate.target.id}`;

      if (seen.has(key)) continue;

      seen.add(key);
      matches.push(candidate.target);
    }

    for (const candidate of candidateEssays) {
      if (!keywords.has(candidate.topicName)) continue;

      const key = `${candidate.target.kind}:${candidate.target.id}`;

      if (seen.has(key)) continue;

      seen.add(key);
      matches.push(candidate.target);
    }

    matches.sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
    result.set(witnessId, matches.slice(0, MAX_WITNESS_MATCH_RESULTS));
  }

  return result;
}

/** 把一批见证解析成带关联结果的形状。 */
async function resolveWitnesses(
  rows: readonly TravelWitness[],
  options: { publishedOnly: boolean },
): Promise<TravelWitnessResolved[]> {
  const [explicit, auto] = await Promise.all([
    loadExplicitTargets(rows, options),
    loadAutoMatches(rows, options),
  ]);

  return rows.map((row) => {
    const base = toWitnessView(row);
    const key =
      row.targetKind !== null && row.targetId !== null
        ? `${row.targetKind}:${row.targetId}`
        : null;

    return {
      ...base,
      related: key === null ? null : (explicit.get(key) ?? null),
      matches: key === null ? (auto.get(row.id) ?? []) : [],
    };
  });
}

/** 关联目标是否真实存在（不校验发布状态；发布过滤由解析侧负责）。 */
async function witnessTargetExists(
  kind: TravelWitnessTargetKind,
  id: string,
): Promise<boolean> {
  if (kind === "article") {
    const [row] = await db
      .select({ id: articles.id })
      .from(articles)
      .where(eq(articles.id, id))
      .limit(1);

    return row !== undefined;
  }

  if (kind === "essay") {
    const [row] = await db
      .select({ id: essays.id })
      .from(essays)
      .where(eq(essays.id, id))
      .limit(1);

    return row !== undefined;
  }

  const [row] = await db
    .select({ id: moments.id })
    .from(moments)
    .where(eq(moments.id, id))
    .limit(1);

  return row !== undefined;
}

type WitnessRelation = Pick<
  TravelWitnessView,
  "targetKind" | "targetId" | "matchTags"
>;

/**
 * 校验并归一化见证的关联字段。
 *
 * 规则：
 * - `targetKind` 与 `targetId` 必须成对；只给一个时分别报在缺失一侧。
 * - 显式关联的目标必须真实存在（发布状态不在此处限制，解析侧按场景过滤）。
 * - `matchTags` 按逗号拆分、去重，最多 20 个词、每词最多 30 字符。
 */
async function validateWitnessRelation(
  input: {
    targetKind?: TravelWitnessTargetKind | null;
    targetId?: string | null;
    matchTags?: string | null;
  },
  current?: TravelWitness,
): Promise<ActionResult<WitnessRelation>> {
  const rawTags =
    input.matchTags !== undefined ? input.matchTags : (current?.matchTags ?? null);
  const parsedTags = parseMatchTags(rawTags);

  if (!parsedTags.ok) {
    return fail("VALIDATION", parsedTags.message, {
      matchTags: [parsedTags.message],
    });
  }

  const targetKind =
    input.targetKind !== undefined
      ? input.targetKind
      : (current?.targetKind ?? null);
  const targetId =
    input.targetId !== undefined ? input.targetId : (current?.targetId ?? null);

  if (targetId !== null && targetKind === null) {
    return fail("VALIDATION", "请选择关联内容的类型。", {
      targetKind: ["请选择关联内容的类型。"],
    });
  }

  if (targetKind !== null && targetId === null) {
    return fail("VALIDATION", "请选择要关联的内容。", {
      targetId: ["请选择要关联的内容。"],
    });
  }

  if (targetKind !== null && targetId !== null) {
    if (!(await witnessTargetExists(targetKind, targetId))) {
      return fail("VALIDATION", "关联的内容不存在。", {
        targetId: ["关联的内容不存在。"],
      });
    }
  }

  return ok({
    targetKind,
    targetId,
    matchTags: parsedTags.stored,
  });
}

/** 票券字段的归一化结果（时间是 Date，写库用）。 */
type WitnessTicket = {
  transportKind: TravelTransportKind | null;
  carrier: string | null;
  code: string | null;
  departure: string | null;
  arrival: string | null;
  departAt: Date | null;
  arriveAt: Date | null;
  gateway: string | null;
  logo: string | null;
  ticketBackground: string | null;
};

/** 合并 patch 与当前行：`undefined` 表示不改，`null` 表示清空。 */
function mergedTicket<T>(
  patchValue: T | null | undefined,
  currentValue: T | null,
): T | null {
  return patchValue !== undefined ? patchValue : currentValue;
}

/**
 * 校验并归一化票券字段。
 *
 * 规则：票券字段中任一字段出现时，`transportKind` 与 `code` 至少一项非空；否则
 * 见闻有票面信息却无法识别是哪一趟车/航班。时间顺序不强制：跨天、时区与
 * 补录场景容易让两个时间看起来颠倒，写入侧不做拒绝。
 */
function validateWitnessTicket(
  input: {
    transportKind?: TravelTransportKind | null;
    carrier?: string | null;
    code?: string | null;
    departure?: string | null;
    arrival?: string | null;
    departAt?: string | null;
    arriveAt?: string | null;
    gateway?: string | null;
    logo?: string | null;
    ticketBackground?: string | null;
  },
  current?: TravelWitness,
): ActionResult<WitnessTicket> {
  const transportKind = mergedTicket(
    input.transportKind,
    current?.transportKind ?? null,
  );
  const carrier = mergedTicket(input.carrier, current?.carrier ?? null);
  const code = mergedTicket(input.code, current?.code ?? null);
  const departure = mergedTicket(input.departure, current?.departure ?? null);
  const arrival = mergedTicket(input.arrival, current?.arrival ?? null);
  const departAtRaw = mergedTicket(
    input.departAt,
    current?.departAt === null || current === undefined
      ? null
      : current.departAt.toISOString(),
  );
  const arriveAtRaw = mergedTicket(
    input.arriveAt,
    current?.arriveAt === null || current === undefined
      ? null
      : current.arriveAt.toISOString(),
  );
  const gateway = mergedTicket(input.gateway, current?.gateway ?? null);
  const logo = mergedTicket(input.logo, current?.logo ?? null);
  const ticketBackground = mergedTicket(
    input.ticketBackground,
    current?.ticketBackground ?? null,
  );

  const filled = [
    transportKind,
    carrier,
    code,
    departure,
    arrival,
    departAtRaw,
    arriveAtRaw,
    gateway,
    logo,
    ticketBackground,
  ].some((value) => value !== null);

  if (filled && transportKind === null && (code === null || code === "")) {
    return fail("VALIDATION", "票券至少需要交通类型或车次 / 航班号。", {
      code: ["票券至少需要交通类型或车次 / 航班号。"],
    });
  }

  return ok({
    transportKind,
    carrier,
    code,
    departure,
    arrival,
    departAt: departAtRaw === null ? null : new Date(departAtRaw),
    arriveAt: arriveAtRaw === null ? null : new Date(arriveAtRaw),
    gateway,
    logo,
    ticketBackground,
  });
}

/* 见证                                                                        */

/**
 * 后台列表：全部见证，可按旅迹过滤。
 *
 * 返回带解析结果的形状：`related` 是显式关联解析出的目标（目标已删则为 null），
 * `matches` 是 matchTags 自动匹配到的文章与随笔。
 */
export async function listTravelWitnesses(input?: {
  forTrackId?: string;
}): Promise<TravelWitnessResolved[]> {
  const rows = await db
    .select()
    .from(travelWitnesses)
    .where(
      input?.forTrackId
        ? eq(travelWitnesses.trackId, input.forTrackId)
        : undefined,
    )
    .orderBy(asc(travelWitnesses.sortOrder), desc(travelWitnesses.updatedAt));

  return resolveWitnesses(rows, { publishedOnly: false });
}

/**
 * 前台：属于某次旅迹的见证（按顺序）。
 *
 * @deprecated 旅闻前台已改为「旅迹票券 + 设置绑定的文章/随笔」，本函数仅为数据兼容
 * 保留；本仓已无前台调用方。新代码请用 `getPublishedTravelRecord()`。
 *
 * 先确认旅迹已发布：见证本身无发布状态，只有属于已发布旅迹时才对访客可见。
 * 未发布或不存在的旅迹返回空数组，与「无见证」同一个对外表现。
 */
export async function listPublishedTravelWitnesses(input: {
  forTrackId: string;
}): Promise<TravelWitnessResolved[]> {
  const [track] = await db
    .select({ id: travelTracks.id })
    .from(travelTracks)
    .where(
      and(
        eq(travelTracks.id, input.forTrackId),
        eq(travelTracks.published, true),
      ),
    )
    .limit(1);

  if (!track) return [];

  const rows = await db
    .select()
    .from(travelWitnesses)
    .where(eq(travelWitnesses.trackId, input.forTrackId))
    .orderBy(asc(travelWitnesses.sortOrder), asc(travelWitnesses.id));

  return resolveWitnesses(rows, { publishedOnly: true });
}

/**
 * 编辑器的「关联对象选择器」候选列表。
 *
 * 只返回已发布内容（可见性优先：选中草稿会让前台关联块指向 404）。
 * 每个条目带服务层拼好的前台地址，调用方不要重拼。
 */
export async function listWitnessTargets(input: {
  in: TravelWitnessTargetKind;
  matching?: string;
  limit?: number;
}): Promise<
  Array<{
    kind: TravelWitnessTargetKind;
    id: string;
    title: string;
    href: string;
    /** 封面地址；无封面时为 null。 */
    cover: string | null;
    publishedAt: string | null;
  }>
> {
  const limit = Math.min(Math.max(input.limit ?? WITNESS_TARGET_OPTION_LIMIT, 1), 50);
  const keyword = input.matching?.trim();

  if (input.in === "article") {
    const rows = await db
      .select({
        id: articles.id,
        title: articles.title,
        slug: articles.slug,
        publishedAt: articles.publishedAt,
        cover: media.url,
      })
      .from(articles)
      .leftJoin(media, eq(media.id, articles.coverMediaId))
      .where(
        and(
          eq(articles.status, "published"),
          sql`${articles.publishedAt} is not null`,
          keyword ? ilike(articles.title, `%${keyword}%`) : undefined,
        ),
      )
      .orderBy(desc(articles.publishedAt))
      .limit(limit);

    return rows.map((row) => ({
      kind: "article" as const,
      id: row.id,
      title: row.title,
      href: targetHref("article", row.id, row.slug),
      cover: row.cover,
      publishedAt: isoOrNull(row.publishedAt),
    }));
  }

  if (input.in === "essay") {
    const rows = await db
      .select({
        id: essays.id,
        title: essays.title,
        slug: essays.slug,
        publishedAt: essays.publishedAt,
      })
      .from(essays)
      .where(
        and(
          eq(essays.status, "published"),
          keyword ? ilike(essays.title, `%${keyword}%`) : undefined,
        ),
      )
      .orderBy(desc(essays.updatedAt))
      .limit(limit);

    return rows.map((row) => ({
      kind: "essay" as const,
      id: row.id,
      title: row.title,
      href: targetHref("essay", row.id, row.slug),
      cover: null,
      publishedAt: isoOrNull(row.publishedAt),
    }));
  }

  const rows = await db
    .select({
      id: moments.id,
      content: moments.content,
      publishedAt: moments.publishedAt,
    })
    .from(moments)
    .where(
      and(
        eq(moments.status, "published"),
        keyword ? ilike(moments.content, `%${keyword}%`) : undefined,
      ),
    )
    .orderBy(desc(moments.publishedAt))
    .limit(limit);

  return rows.map((row) => ({
    kind: "moment" as const,
    id: row.id,
    title: momentTitle(row.content),
    href: targetHref("moment", row.id, null),
    cover: null,
    publishedAt: isoOrNull(row.publishedAt),
  }));
}

export async function createTravelWitness(
  draft: TravelWitnessDraft,
): Promise<ActionResult<TravelWitnessView>> {
  const parsed = witnessDraftSchema.safeParse(draft);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;

  const relation = await validateWitnessRelation(data);

  if (!relation.ok) return relation;

  const ticket = validateWitnessTicket(data);

  if (!ticket.ok) return ticket;

  try {
    const [row] = await db
      .insert(travelWitnesses)
      .values({
        trackId: data.trackId ?? null,
        targetKind: relation.data.targetKind,
        targetId: relation.data.targetId,
        matchTags: relation.data.matchTags,
        transportKind: ticket.data.transportKind,
        carrier: ticket.data.carrier,
        code: ticket.data.code,
        departure: ticket.data.departure,
        arrival: ticket.data.arrival,
        departAt: ticket.data.departAt,
        arriveAt: ticket.data.arriveAt,
        gateway: ticket.data.gateway,
        logo: ticket.data.logo,
        ticketBackground: ticket.data.ticketBackground,
        title: data.title,
        content: data.content ?? null,
        mediaUrl: data.mediaUrl ?? null,
        occurredOn: data.occurredOn ?? null,
        sortOrder: data.sortOrder,
      })
      .returning();

    return ok(toWitnessView(row));
  } catch (error) {
    /*
      外键指向一条已经不存在的旅迹。属业务拒绝（用户挑了一个被删掉的
      旅迹），不是一个程序错误 —— 返回字段级失败，而不是让其变成 500。判据用
      `violatedConstraint` 而不是匹配错误字符串，理由见 `lib/errors.ts`。
    */
    if (violatedConstraint(error)?.includes("travel_witnesses_track_id")) {
      return fail("VALIDATION", "所选旅迹不存在。", {
        trackId: ["所选旅迹不存在。"],
      });
    }

    throw error;
  }
}

export async function updateTravelWitness(input: {
  id: string;
  patch: Partial<TravelWitnessDraft>;
}): Promise<ActionResult<TravelWitnessView>> {
  const parsed = witnessPatchSchema.safeParse(input.patch);
  if (!parsed.success) return validationFailure(parsed.error);

  const [current] = await db
    .select()
    .from(travelWitnesses)
    .where(eq(travelWitnesses.id, input.id))
    .limit(1);

  if (!current) return fail("NOT_FOUND", "见证不存在。");

  const patch = parsed.data;

  const relation = await validateWitnessRelation(patch, current);

  if (!relation.ok) return relation;

  const ticket = validateWitnessTicket(patch, current);

  if (!ticket.ok) return ticket;

  try {
    const [row] = await db
      .update(travelWitnesses)
      .set({
        trackId: patch.trackId !== undefined ? patch.trackId : current.trackId,
        targetKind: relation.data.targetKind,
        targetId: relation.data.targetId,
        matchTags: relation.data.matchTags,
        transportKind: ticket.data.transportKind,
        carrier: ticket.data.carrier,
        code: ticket.data.code,
        departure: ticket.data.departure,
        arrival: ticket.data.arrival,
        departAt: ticket.data.departAt,
        arriveAt: ticket.data.arriveAt,
        gateway: ticket.data.gateway,
        logo: ticket.data.logo,
        ticketBackground: ticket.data.ticketBackground,
        title: patch.title ?? current.title,
        content: patch.content !== undefined ? patch.content : current.content,
        mediaUrl: patch.mediaUrl !== undefined ? patch.mediaUrl : current.mediaUrl,
        occurredOn:
          patch.occurredOn !== undefined ? patch.occurredOn : current.occurredOn,
        sortOrder: patch.sortOrder ?? current.sortOrder,
      })
      .where(eq(travelWitnesses.id, input.id))
      .returning();

    return ok(toWitnessView(row));
  } catch (error) {
    if (violatedConstraint(error)?.includes("travel_witnesses_track_id")) {
      return fail("VALIDATION", "所选旅迹不存在。", {
        trackId: ["所选旅迹不存在。"],
      });
    }

    throw error;
  }
}

export async function deleteTravelWitness(
  id: string,
): Promise<ActionResult<void>> {
  const [row] = await db
    .delete(travelWitnesses)
    .where(eq(travelWitnesses.id, id))
    .returning({ id: travelWitnesses.id });

  if (!row) return fail("NOT_FOUND", "见证不存在。");

  return ok();
}

/* 批量操作                                                                     */

/** 批量发布 / 撤回旅迹（全量 id 校验，事务）。 */
export async function setTravelRecordsPublished(input: {
  ids: readonly string[];
  published: boolean;
}): Promise<ActionResult<{ updated: number }>> {
  const existing = await db.select({ id: travelTracks.id }).from(travelTracks);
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
        .update(travelTracks)
        .set({ published: input.published })
        .where(eq(travelTracks.id, id));
    }
  });

  return ok({ updated: incoming.length });
}

/** 批量删除旅迹（全量 id 校验，事务）。 */
export async function deleteTravelRecords(input: {
  ids: readonly string[];
}): Promise<ActionResult<{ updated: number }>> {
  const existing = await db.select({ id: travelTracks.id }).from(travelTracks);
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
      await tx.delete(travelTracks).where(eq(travelTracks.id, id));
    }
  });

  return ok({ updated: incoming.length });
}
