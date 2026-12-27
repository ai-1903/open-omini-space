import type {
  RomanceEntrySummaryContract,
} from "@/lib/data/collections";
import {
  DEFAULT_ROMANCE_DESIGN,
  ROMANCE_DESIGN_THEMES,
  ROMANCE_DESIGN_KEYS,
} from "@/lib/settings/romance-design";
import type {
  RomanceDesignSettings,
  RomanceDesignTheme,
} from "@/lib/settings/romance-design";
import {
  ROMANCE_STATUS_OPTIONS_BY_KIND,
  romanceStatusLabel,
} from "@/lib/settings/romance-status";

/**
 * 浪漫绮绘的呈现模型：类型 / 评价 / 平台 / 规格的显示名与样式。
 *
 * 前台书架与控制台管理器共用同一份。键值只进库与接口，界面一律显示中文标签 ——
 * 与纪念日、音乐舱两处同一条约定。
 *
 * 平台与视频规格是数组字段，库里存的是稳定 id；图标由 `public/static/icons/`
 * 提供，只做一套、行内 `currentColor`，颜色随使用处的文字色。
 */

export const ROMANCE_KIND_ORDER = ["movie", "novel", "anime", "game"] as const;
export type RomanceKind = (typeof ROMANCE_KIND_ORDER)[number];

export const ROMANCE_RECOMMENDATION_ORDER = [
  "recommend",
  "neutral",
  "negative",
] as const;
export type RomanceRecommendation =
  (typeof ROMANCE_RECOMMENDATION_ORDER)[number];

export const ROMANCE_KIND_LABELS: Record<RomanceKind, string> = {
  movie: "影视",
  novel: "小说",
  anime: "动漫",
  game: "游戏",
};

/** 类型页头的英文小标。与中文标题同义，只作排版层级。 */
export const ROMANCE_KIND_ACCENTS: Record<RomanceKind, string> = {
  movie: "Cinema",
  novel: "Reading",
  anime: "Animation",
  game: "Games",
};

/** 类型页头下的一句说明。 */
export const ROMANCE_KIND_INTROS: Record<RomanceKind, string> = {
  movie: "光影、声音与银幕上留下的记录。",
  novel: "读过的书，以及留在页边的句子。",
  anime: "画面与声音的连载收藏。",
  game: "在虚拟世界里走过的路。",
};

export const ROMANCE_RECOMMENDATION_LABELS: Record<
  RomanceRecommendation,
  string
> = {
  recommend: "推荐",
  neutral: "中庸",
  negative: "不行",
};

/** 评价徽标的配色。语义色按推荐 / 中性 / 不行三档分工。 */
export const ROMANCE_RECOMMENDATION_STYLES: Record<
  RomanceRecommendation,
  string
> = {
  recommend: "bg-success/10 text-success",
  neutral: "bg-muted text-muted-foreground",
  negative: "bg-caution/10 text-caution",
};

/** 状态键、标签与按类型的建议值来自设置层，客户端可直接读。 */
export {
  ROMANCE_STATUS_LABELS,
  ROMANCE_STATUS_OPTIONS,
  ROMANCE_STATUS_OPTIONS_BY_KIND,
  romanceStatusLabel,
} from "@/lib/settings/romance-status";
export type {
  RomanceStatusKey,
  RomanceStatusOption,
} from "@/lib/settings/romance-status";

/** 前台状态筛选项：筛选键与显示标签分开。 */
export type RomanceStatusFilter = { key: string; label: string };

/**
 * 前台状态筛选项：当前类型的建议值在前，数据里出现的自定义值追加在后。
 *
 * 旧数据可能在状态列里直接存了标签文本，因此把已知标签也算作已覆盖，避免同一个
 * 状态在筛选条上出现两次。
 */
export function romanceStatusFilters(
  kind: RomanceKind,
  present: readonly string[],
): RomanceStatusFilter[] {
  const options = ROMANCE_STATUS_OPTIONS_BY_KIND[kind] ?? [];
  const covered = new Set(options.flatMap((option) => [option.key, option.label]));

  const extras = [...new Set(present.map((value) => value.trim()).filter(
    (value) => value !== "",
  ))]
    .filter((value) => !covered.has(value))
    .map((value) => ({ key: value, label: romanceStatusLabel(value) ?? value }));

  return [
    ...options.map((option) => ({ key: option.key, label: option.label })),
    ...extras,
  ];
}

/** 一条记录是否命中某个状态筛选。键与旧标签两种写法都算命中。 */
export function romanceStatusMatches(
  stored: string | null,
  filterKey: string,
): boolean {
  const trimmed = stored?.trim() ?? "";
  if (trimmed === "") return false;
  if (trimmed === filterKey) return true;

  return romanceStatusLabel(trimmed) === romanceStatusLabel(filterKey);
}

/* 游戏平台                                                                    */

export const ROMANCE_PLATFORM_IDS = [
  "playstation",
  "xbox",
  "switch",
  "steam",
  "pc",
  "mobile",
  "macos",
  "ios",
] as const;
export type RomancePlatformId = (typeof ROMANCE_PLATFORM_IDS)[number];

export const ROMANCE_PLATFORM_LABELS: Record<RomancePlatformId, string> = {
  playstation: "PlayStation",
  xbox: "Xbox",
  switch: "Switch",
  steam: "Steam",
  pc: "PC",
  mobile: "安卓端",
  macos: "macOS",
  ios: "iOS",
};

/* 视频规格                                                                    */

export const ROMANCE_VIDEO_SPEC_IDS = [
  "4k",
  "hdr",
  "dolby-vision",
  "dolby-atmos",
  "3d",
] as const;
export type RomanceVideoSpecId = (typeof ROMANCE_VIDEO_SPEC_IDS)[number];

export const ROMANCE_VIDEO_SPEC_LABELS: Record<RomanceVideoSpecId, string> = {
  "4k": "4K",
  hdr: "HDR",
  "dolby-vision": "Dolby Vision",
  "dolby-atmos": "Dolby Atmos",
  "3d": "3D",
};

/** 图标文件的落点。文件名由 id 派生，未知 id 不会生成地址。 */
export function romancePlatformIconSrc(id: string): string | null {
  return isPlatformId(id) ? `/static/icons/platform-${id}.svg` : null;
}

export function romanceVideoSpecIconSrc(id: string): string | null {
  return isVideoSpecId(id) ? `/static/icons/spec-${id}.svg` : null;
}

function isPlatformId(value: string): value is RomancePlatformId {
  return (ROMANCE_PLATFORM_IDS as readonly string[]).includes(value);
}

function isVideoSpecId(value: string): value is RomanceVideoSpecId {
  return (ROMANCE_VIDEO_SPEC_IDS as readonly string[]).includes(value);
}

/**
 * 从一条记录里读平台或规格。
 *
 * 平台与规格由数据库文本数组承载；动作与契约的字段名固定，但类型落地有先后。
 * 此处按运行时形状取值：只接受字符串数组，其余情况按空数组处理，界面因此不会
 * 因过期字段名而崩溃。
 */
export function readRomanceExtras(
  record: object,
  key: "platforms" | "videoSpecs",
): string[] {
  const value = (record as Record<string, unknown>)[key];
  if (!Array.isArray(value)) return [];

  return value.filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
}

/** 平台 id 过滤为已知项，同时保留勾选顺序。 */
export function knownPlatforms(values: readonly string[]): RomancePlatformId[] {
  return values.filter(isPlatformId);
}

/** 规格 id 过滤为已知项，同时保留勾选顺序。 */
export function knownVideoSpecs(
  values: readonly string[],
): RomanceVideoSpecId[] {
  return values.filter(isVideoSpecId);
}

/* 小工具                                                                      */

/** 创作者与年份的同一行说明。 */
export function romanceMetaLine(entry: {
  creator: string | null;
  year: number | null;
}): string {
  return [entry.creator, entry.year === null ? null : String(entry.year)]
    .filter((part): part is string => part !== null && part.trim() !== "")
    .join(" · ");
}

/** 评分文本。评分范围是 1 到 10。 */
export function romanceRatingLabel(rating: number | null): string | null {
  return rating === null ? null : `${rating} / 10`;
}

/** 外部作品链接：只放行 http(s)，其余一律不呈现为链接。 */
export function isExternalWorkUrl(value: string | null): value is string {
  return value !== null && /^https?:\/\//i.test(value);
}

/** 题材输入：按中英文逗号、顿号与空白拆分，去重并限长。 */
export function parseGenreInput(text: string): string[] {
  const parts = text
    .split(/[,，、\s]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part.length <= 20);

  return [...new Set(parts)].slice(0, 20);
}

/** 题材输出：以顿号连接成一行，供编辑表单回填。 */
export function formatGenreInput(genres: readonly string[]): string {
  return genres.join("、");
}

/**
 * 一条记录在书架与详情里可用的卡片视图。
 *
 * 摘要契约给出卡片所需字段；平台与规格按扩展字段读取，因此下方只约定界面需要
 * 的形状，不复制契约。
 */
export type RomanceCard = RomanceEntrySummaryContract & {
  platforms: string[];
  videoSpecs: string[];
};

/** 把契约摘要与平台 / 规格合并成卡片视图。 */
export function toRomanceCard(
  entry: RomanceEntrySummaryContract,
): RomanceCard {
  return {
    ...entry,
    platforms: readRomanceExtras(entry, "platforms"),
    videoSpecs: readRomanceExtras(entry, "videoSpecs"),
  };
}

/* 展示与页面设计                                                              */

/** 前台书架与弹窗共用的展示开关。 */
export type RomanceShelfDisplay = {
  enabled: boolean;
  categories: RomanceKind[];
  showTags: boolean;
  showRating: boolean;
  showProgress: boolean;
};

/**
 * 页面设计。类型与默认值来自 `lib/settings/romance-design.ts`：注册表、服务层读取
 * 与该模块共用同一份，组件不再抄键名与默认文案。
 */
export type RomanceDesign = RomanceDesignSettings;
export type RomanceThemeId = RomanceDesignTheme;

/** 设计项与设置键的映射。设计页提交与前台读取共用注册表登记的值。 */
export const ROMANCE_DESIGN_SETTING_KEYS = ROMANCE_DESIGN_KEYS;

export { DEFAULT_ROMANCE_DESIGN };

export const ROMANCE_THEME_IDS = ROMANCE_DESIGN_THEMES;

/** 设计页三张主题卡的文案。名称与注册表选项一致。 */
export const ROMANCE_THEMES: readonly {
  id: RomanceThemeId;
  name: string;
  description: string;
}[] = [
  {
    id: "modern",
    name: "现代",
    description: "留白与轻描。书页安静地摊开，信息按行读下去。",
  },
  {
    id: "isekai",
    name: "异次元",
    description: "更浓的画面与描边，像从动画分镜里直接取下来的一页。",
  },
  {
    id: "world",
    name: "世界",
    description: "工业灰底、荧光黄高亮与磁贴排布，整块版面会动起来。",
  },
];

export function isRomanceThemeId(value: unknown): value is RomanceThemeId {
  return (
    typeof value === "string" &&
    (ROMANCE_THEME_IDS as readonly string[]).includes(value)
  );
}

/**
 * 某个类型的页头说明。
 *
 * 三段可编辑文案覆盖影视、小说、动漫三类；游戏沿用固定说明 —— 设计页未单列
 * 游戏文案，不为一种类型编造第四个字段。
 */
export function romanceKindCopy(
  kind: RomanceKind,
  design: RomanceDesign,
): string {
  switch (kind) {
    case "movie":
      return design.copyMovies.trim() || ROMANCE_KIND_INTROS.movie;
    case "novel":
      return design.copyBooks.trim() || ROMANCE_KIND_INTROS.novel;
    case "anime":
      return design.copyAnime.trim() || ROMANCE_KIND_INTROS.anime;
    case "game":
      return ROMANCE_KIND_INTROS.game;
  }
}
