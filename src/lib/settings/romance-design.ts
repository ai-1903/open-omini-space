/**
 * 浪漫绮绘「页面设计」设置。
 *
 * 上述值不进设置页，只供 App 内 `/dashboard/romance/design` 页面消费：页面标题、
 * 眉题、三个类型的导语与整体主题。默认值就是 0.36 版本前台的文案。
 */

export type RomanceDesignTheme = "modern" | "isekai" | "world";

export const ROMANCE_DESIGN_THEMES = ["modern", "isekai", "world"] as const;

export type RomanceDesignSettings = {
  /** 页面标题。 */
  title: string;
  /** 副标题；空串表示不显示。 */
  subtitle: string;
  /** 眉题（标题上方的小字）。 */
  eyebrow: string;
  /** 影视区导语。 */
  copyMovies: string;
  /** 小说区导语。 */
  copyBooks: string;
  /** 动漫区导语。 */
  copyAnime: string;
  /** 游戏区导语。 */
  copyGames: string;
  /** 整体主题。 */
  theme: RomanceDesignTheme;
};

export const DEFAULT_ROMANCE_DESIGN: RomanceDesignSettings = {
  title: "浪漫绮绘",
  subtitle: "",
  eyebrow: "文娱志 MEDIA LOG",
  copyMovies: "光影、声音与银幕上留下的记录。",
  copyBooks: "读过的书，以及留在页边的句子。",
  copyAnime: "画面与声音的连载收藏。",
  copyGames: "按键与屏幕之间，留下来的通关记忆。",
  theme: "modern",
};

/** 设置键。集中一份，注册表与读取侧共用。 */
export const ROMANCE_DESIGN_KEYS = {
  title: "apps.romance.designTitle",
  subtitle: "apps.romance.designSubtitle",
  eyebrow: "apps.romance.designEyebrow",
  copyMovies: "apps.romance.designCopyMovies",
  copyBooks: "apps.romance.designCopyBooks",
  copyAnime: "apps.romance.designCopyAnime",
  copyGames: "apps.romance.designCopyGames",
  theme: "apps.romance.designTheme",
} as const;
