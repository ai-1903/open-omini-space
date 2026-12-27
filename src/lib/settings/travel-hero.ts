/**
 * 旅闻纪行列表页顶部卡片的可配置文案与显隐。
 *
 * 与首页 Hero（`settings/hero.ts`）不同，此处默认值即当前前台文案 ——
 * 站主不动设置时页面与 0.40 之前完全一致。`{year}` / `{daysPassed}` / `{daysLeft}`
 * 是渲染期占位符，由前台替换；服务层只负责把设置原样读出来。
 */

export type TravelHeroSettings = {
  /** 眉题模板，例如 `Trailblaze · {year}`。 */
  eyebrow: string;
  /** 主标题。 */
  title: string;
  /** 说明模板，例如「今年已过 {daysPassed} 天」。 */
  description: string;
  /** 顶部背景图地址；空串表示不设置。 */
  background: string;
  /** 统计看板的标签。 */
  boardLabel: string;
  /** 统计看板的副标题。 */
  boardCaption: string;
  /** 统计看板的尾注。 */
  boardNote: string;
  /** 「段旅程」标签。 */
  statTicketsLabel: string;
  /** 「个地区」标签。 */
  statRegionsLabel: string;
  /** 「个国家或地区」标签。 */
  statCountriesLabel: string;
  /** 「银轨铺设」标签与数值。 */
  trackLabel: string;
  trackValue: string;
  /** 「已解锁星球」标题与标签组（逗号分隔的字符串）。 */
  planetsLabel: string;
  planets: string;
  /** 统计看板是否显示。 */
  showBoard: boolean;
  /** 年份进度条与天数说明是否显示。 */
  showProgress: boolean;
  /** 票数、地区、国家三组数值是否显示。 */
  showStats: boolean;
};

/** 当前前台文案的默认值。 */
export const DEFAULT_TRAVEL_HERO: TravelHeroSettings = {
  eyebrow: "Trailblaze · {year}",
  title: "愿此行，终抵群星。",
  description: "今年已过 {daysPassed} 天，距开拓历新年还有 {daysLeft} 天。",
  background: "",
  boardLabel: "拓星旅迹",
  boardCaption: "Where is next?",
  boardNote: "列车启程，向着下一目标跃迁中。",
  statTicketsLabel: "段旅程 已记录",
  statRegionsLabel: "个地区 已抵达",
  statCountriesLabel: "个国家或地区 已出票",
  trackLabel: "银轨铺设",
  trackValue: "23,500km",
  planetsLabel: "已解锁星球",
  planets: "",
  showBoard: true,
  showProgress: true,
  showStats: true,
};

/** 设置键。集中一份，注册表与读取侧共用，避免两边写错字符串。 */
export const TRAVEL_HERO_KEYS = {
  eyebrow: "apps.travel.heroEyebrow",
  title: "apps.travel.heroTitle",
  description: "apps.travel.heroDescription",
  background: "apps.travel.heroBackground",
  boardLabel: "apps.travel.heroBoardLabel",
  boardCaption: "apps.travel.heroBoardCaption",
  boardNote: "apps.travel.heroBoardNote",
  statTicketsLabel: "apps.travel.heroStatTicketsLabel",
  statRegionsLabel: "apps.travel.heroStatRegionsLabel",
  statCountriesLabel: "apps.travel.heroStatCountriesLabel",
  trackLabel: "apps.travel.heroTrackLabel",
  trackValue: "apps.travel.heroTrackValue",
  planetsLabel: "apps.travel.heroPlanetsLabel",
  planets: "apps.travel.heroPlanets",
  showBoard: "apps.travel.heroShowBoard",
  showProgress: "apps.travel.heroShowProgress",
  showStats: "apps.travel.heroShowStats",
} as const;
