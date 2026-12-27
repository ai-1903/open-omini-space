/**
 * 主题预设。**纯数据** —— 与 `lib/apps.ts`、`lib/site-routes.ts` 同一条约束：
 * 客户端组件、服务端组件、探针都要加载它，所以不 import `server-only` / zod / React。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  主题是什么
 * ══════════════════════════════════════════════════════════════════════════
 * 一个主题决定页面**有没有颜色、有多少**。它不是一套配色方案 —— 品牌色与语义色
 * 归「外观 · 色彩」那一节。主题只回答一件事：底色要不要带一点色、卡片要不要
 * 从一个角散射下来一片很淡的彩光。
 *
 * ── 为什么「空域」也在表里 ──────────────────────────────────────────────
 * 它不是一个「没有主题」的缺省分支。把它排除在注册表之外的话，「主题」这个概念在
 * 代码里就有一半是空的，而每一处用到它的地方都要写一次 `if (!theme)` —— 那种分支
 * 会散在取数、渲染、设置页、探针四处，且没有任何东西保证它们判得一致。
 *
 * 📌 名字是**专有名词**，与 `APP_NAMES` 同一条规矩：这里叫「空域」，别的界面就不能
 * 写「默认主题」。要改就改这一个文件。
 */

export const THEME_PRESET_IDS = ["void", "morning", "mortal"] as const;

export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];

export type ThemePreset = {
  /** 标识符。写进设置、进子页地址 —— 与显示名无关，改名不动它。 */
  id: ThemePresetId;
  name: string;
  description: string;
  /**
   * 有没有配置子页。
   *
   * ⚠️ 没有的话那一张卡**不可点**，而不是「能点但点进去什么都没有」——
   * 后者是这类界面里最常见的一种坏体验。
   */
  configurable: boolean;
};

export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: "void",
    name: "空域",
    description: "",
    configurable: false,
  },
  {
    id: "morning",
    name: "晨昏",
    description: "",
    configurable: true,
  },
  {
    id: "mortal",
    name: "尘世",
    /*
      0.40 新增。初始外观沿用与空域一致的中性默认（无背景、无遮罩、导航不覆写）；
      主题描述由站主另行给出，暂为空。
    */
    description: "",
    configurable: true,
  },
];

export function themePreset(id: string): ThemePreset | undefined {
  return THEME_PRESETS.find((preset) => preset.id === id);
}

export function isThemePresetId(value: unknown): value is ThemePresetId {
  return (
    typeof value === "string" &&
    (THEME_PRESET_IDS as readonly string[]).includes(value)
  );
}

/* 主题在哪一面生效                                                             */

/** 两个界面面：前台网站，以及 iSpace 控制台（`/dashboard`）。 */
export type ThemeSurface = "site" | "dashboard";

/**
 * 某个主题在某个界面上要不要生效。
 *
 *  晨昏在控制台不生效（0.40 站主要求）。理由不是技术性的：控制台是站主改配色、
 * 看排版、审内容的工作界面，底色带色相与卡片辉光会干扰他对颜色和层次的判断 ——
 * 而且后台无「一言」此类需要辉光的组件，该效果在后台只有干扰。
 *
 * 该批数据属于行为约定，渲染层照着判，不要在组件里写 `presetId === "morning"` 的散写：
 * 将来再加一个「后台不生效」的主题时，漏改一处的表现是「后台看起来和前台一样」，
 * 而该要盯着才知道哪里不对。
 *
 * 「不生效」指主题色相与辉光；主题配置里该类确定性设置（背景、导航栏）不在此列，
 * 该批设置本来就只作用于前台。
 */
/**
 * 主题是否支持自定义全站背景、遮罩与导航栏外观。
 *
 * 尘世（mortal）为唯一支持的预设：选中后外观设置页才展示背景与导航一组配置。
 * 渲染层用该函数判断是否注入自定义外观，不在组件里散写主题 id。
 */
export function themeSupportsCustomSurface(presetId: ThemePresetId): boolean {
  return presetId === "mortal";
}

export function themeAppliesTo(
  presetId: ThemePresetId,
  surface: ThemeSurface,
): boolean {
  if (presetId === "morning" && surface === "dashboard") return false;

  return true;
}

/* -------------------------------------------------------------------------- */
/* 强度                                                                        */
/* -------------------------------------------------------------------------- */

/** 综合强度的上限（百分数）。管理员定的是 0–20%。 */
export const THEME_INTENSITY_MAX = 20;

/** 综合强度每动一格走多少。滑杆用得上，也是「存进去的值一定是这个数」的保证。 */
export const THEME_INTENSITY_STEP = 1;

/**
 * 两档的默认综合强度。
 *
 * ⚠️ **浅色与深色的基准不同，不是一个数乘个系数。** 同一份透明度在暗底上显得更重，
 * 所以深色那一档本来就要低 —— 而且低了不止一半。这两个数是管理员看过实效果之后
 * 定的（浅色从更淡的一版涨上来，深色只微调），改它们之前先看一眼真实页面。
 */
export const THEME_INTENSITY_DEFAULT = { light: 12, dark: 6 } as const;

/**
 * 综合强度怎么分到各处。
 *
 * 一个滑块管全部 —— 站主调的是「这个主题有多明显」，不是四个独立的数字。
 * 所以这里的分法是**先定的**，改它等于改这一整套的手感。
 *
 * ⚠️ **改这里要连带看 CSS。** 这些比例只在这一处定义，CSS 只负责按深浅两档取值
 * （见 `globals.css` 里 `--tint-*` 那一段），不重复一份。
 */
export const THEME_STRENGTH_SPLIT = {
  /** 背景上那一片辉光。最显眼的一处。 */
  glow: 0.6,
  /** 背景整体那一点点平铺。看不出来，但关掉会觉得页面变冷了。 */
  wash: 0.11,
  /**
   * 卡片的角散射。
   * 比背景淡一档 —— 一言卡片是主体，别的卡片是背景，不该一样抢眼。
   */
  card: 0.45,
  /** 浮层的角散射。与背景同档：它浮在页面上，不是嵌在页面里的。 */
  modal: 0.6,
} as const;

/** 一处强度的四种派生值，都是百分数（直接进 CSS 的 `oklch(... / N%)`）。 */
export type ThemeStrengths = {
  glow: number;
  wash: number;
  card: number;
  modal: number;
};

/** 把综合强度拆成各处要用的四个百分数。 */
export function themeStrengths(intensity: number): ThemeStrengths {
  const clamped = Math.min(Math.max(intensity, 0), THEME_INTENSITY_MAX);

  return {
    glow: clamped * THEME_STRENGTH_SPLIT.glow,
    wash: clamped * THEME_STRENGTH_SPLIT.wash,
    card: clamped * THEME_STRENGTH_SPLIT.card,
    modal: clamped * THEME_STRENGTH_SPLIT.modal,
  };
}

/** 把存进去的值收进合法范围。数据库里的一行可能是手改的。 */
export function clampIntensity(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;

  return Math.min(Math.max(Math.round(value), 0), THEME_INTENSITY_MAX);
}
