import "server-only";

import { cache } from "react";

import {
  DEFAULT_THEME,
  SEMANTIC_TOKENS,
  isForegroundMode,
  isHexColor,
  radiusIds,
  type ForegroundMode,
  type RadiusLevel,
  type SemanticToken,
  type ThemeInput,
} from "@/lib/settings/theme";
import {
  DEFAULT_LOADER_GLOW,
  DEFAULT_LOADER_STYLE,
  DEFAULT_QUOTE_MAX_LENGTH,
  clampGlow,
  clampQuoteLength,
  loaderStyleOr,
  type LoaderStyle,
} from "@/lib/settings/loading";
import { APPEARANCE_FONT_FIELDS } from "@/lib/settings/registry";
import { getPublicSettings, getSetting } from "@/lib/services/settings";
import {
  BACKDROP_OPACITY_MAX,
  BACKDROP_OPACITY_MIN,
  DEFAULT_BACKDROP,
  MASK_ANGLE_MAX,
  MASK_ANGLE_MIN,
  MASK_BLUR_MAX,
  MASK_BLUR_MIN,
  MASK_OPACITY_MAX,
  MASK_OPACITY_MIN,
  MASK_SATURATION_MAX,
  MASK_SATURATION_MIN,
  clampInRange,
  isBackdropMode,
  isMaskStyle,
  mediaSrcOr,
  type BackdropSettings,
} from "@/lib/settings/backdrop";
import {
  DEFAULT_NAV_STYLE,
  NAV_IMAGE_OPACITY_MAX,
  NAV_IMAGE_OPACITY_MIN,
  type NavStyleSettings,
} from "@/lib/settings/nav-style";
import {
  THEME_INTENSITY_DEFAULT,
  clampIntensity,
  isThemePresetId,
  type ThemePresetId,
} from "@/lib/theme/presets";

/**
 * The appearance settings, as the root layout needs them.
 *
 * Separate from `lib/site-settings.ts` because the requirement is different in
 * kind: the layout renders on **every** route, including at build time on a
 * machine that may have no database at all. So this reader is written to
 * degrade rather than throw — if the settings cannot be read, it returns the
 * defaults and the site renders with the stock theme instead of failing to
 * build.
 *
 * That tolerance is not extended to the rest of the settings: a page that
 * cannot read its own content should fail loudly, because a silently empty page
 * is worse than an error. Appearance is the one case where a fallback is
 * strictly better.
 */

const KEYS = [
  "appearance.themeMode",
  "appearance.latinFont",
  ...APPEARANCE_FONT_FIELDS.map(({ key }) => key),
  "appearance.monoFont",
  "appearance.blurEnabled",
  "appearance.theme",
  "appearance.themeIntensityLight",
  "appearance.themeIntensityDark",
  "appearance.backdropMode",
  "appearance.backdropImage",
  "appearance.backdropVideo",
  "appearance.backdropOpacity",
  "appearance.maskStyle",
  "appearance.maskColor",
  "appearance.maskOpacity",
  "appearance.maskAngle",
  "appearance.maskBlur",
  "appearance.maskSaturation",
  "appearance.navBackground",
  "appearance.navForeground",
  "appearance.navHoverBackground",
  "appearance.navHoverForeground",
  "appearance.navImage",
  "appearance.navImageOpacity",
  "appearance.skeletonEnabled",
  "appearance.loaderStyle",
  "appearance.loadingBar",
  "appearance.loadingQuote",
  "appearance.loadingQuoteMaxLength",
  "appearance.loadingBrandColor",
  "appearance.loadingGlow",
  "appearance.radius",
  "appearance.brandLight",
  "appearance.brandDark",
  "appearance.brandLinked",
  "appearance.foregroundLight",
  "appearance.foregroundDark",
  ...SEMANTIC_TOKENS.map(({ key }) => key),
] as const;

const THEME_MODES = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export type LatinFont = "lexend" | "system" | "inter" | "ibm-plex-sans" | "outfit";

const MONO_FONTS = ["default", "ibm-plex-mono"] as const;
export type MonoFont = (typeof MONO_FONTS)[number];

function fontOr(value: unknown, fallback: LatinFont): LatinFont {
  return value === "lexend" ||
    value === "system" ||
    value === "inter" ||
    value === "ibm-plex-sans" ||
    value === "outfit"
    ? value
    : fallback;
}

export function resolveAppearanceFonts(values: Record<string, unknown>) {
  const latinFont = fontOr(values["appearance.latinFont"], "lexend");
  return {
    latinFont,
    headingFont: fontOr(values["appearance.headingFont"], latinFont),
    bodyFont: fontOr(values["appearance.bodyFont"], latinFont),
    dashboardFont: fontOr(values["appearance.dashboardFont"], latinFont),
  };
}

/** 控制台使用设置工作副本，前台布局读取已发布值。 */
export async function getDashboardFont(): Promise<LatinFont> {
  const [dashboard, legacy] = await Promise.all([
    getSetting("appearance.dashboardFont"),
    getSetting("appearance.latinFont"),
  ]);
  return fontOr(dashboard?.value, fontOr(legacy?.value, DEFAULT_APPEARANCE.latinFont));
}

/**
 * 主题那几项的折算结果。
 *
 * 预设**已经查过一次**：`presetId` 一定是注册表里认得的一个。下游（`layout.tsx`、
 * 设置页那张预览卡）不必再判一次，也不必处理「主题不认识」这条分支 ——
 * 那正是把 `void` 也放进注册表换来的东西。
 */
export type AppearanceTint = {
  presetId: ThemePresetId;
  /** 浅色档的综合强度（0–`THEME_INTENSITY_MAX`）。 */
  intensityLight: number;
  intensityDark: number;
};

export type Appearance = {
  themeMode: ThemeMode;
  /** 英文（拉丁字母与西文标点）字族。中文与等宽字体不受该项影响。 */
  latinFont: LatinFont;
  headingFont: LatinFont;
  bodyFont: LatinFont;
  dashboardFont: LatinFont;
  monoFont: MonoFont;
  blurEnabled: boolean;
  /** 主题。决定页面有没有颜色、以及有多少。见 `lib/theme/presets.ts`。 */
  tint: AppearanceTint;
  /**
   * 尘世主题的全站背景与遮罩。见 `lib/settings/backdrop.ts`。
   *
   * 默认值（无背景、无遮罩）就是「与空域一致」的档位；选中尘世而未改动设置时，
   * 该项不改变画面。
   */
  backdrop: BackdropSettings;
  /** 尘世主题的前台导航栏外观。见 `lib/settings/nav-style.ts`。 */
  navStyle: NavStyleSettings;
  skeletonEnabled: boolean;
  /** 加载动画的样式。见 `lib/settings/loading.ts`。 */
  loaderStyle: LoaderStyle;
  /** 加载态要不要那一条进度条。 */
  loadingBar: boolean;
  /** 加载态要不要那一句一言。关掉时显示一句固定的。 */
  loadingQuote: boolean;
  /** 那一句一言的**正文**上限（汉字个数，不含出处）。 */
  loadingQuoteMaxLength: number;
  /** 加载动画用不用品牌色。关掉是黑白。 */
  loadingBrandColor: boolean;
  /** 动画底下那层光晕的浓度（百分数，不带单位）。 */
  loadingGlow: number;
  radius: RadiusLevel;
  theme: ThemeInput;
};

const DEFAULT_APPEARANCE: Appearance = {
  themeMode: "system",
  ...resolveAppearanceFonts({}),
  monoFont: "default",
  blurEnabled: true,
  tint: {
    presetId: "void",
    intensityLight: THEME_INTENSITY_DEFAULT.light,
    intensityDark: THEME_INTENSITY_DEFAULT.dark,
  },
  backdrop: DEFAULT_BACKDROP,
  navStyle: DEFAULT_NAV_STYLE,
  skeletonEnabled: true,
  loaderStyle: DEFAULT_LOADER_STYLE,
  loadingBar: true,
  loadingQuote: true,
  loadingQuoteMaxLength: DEFAULT_QUOTE_MAX_LENGTH,
  loadingBrandColor: true,
  loadingGlow: DEFAULT_LOADER_GLOW,
  radius: DEFAULT_THEME.radius,
  theme: DEFAULT_THEME,
};

export const getAppearance = cache(async (): Promise<Appearance> => {
  let values: Record<string, unknown>;

  try {
    values = await getPublicSettings(KEYS);
  } catch {
    // See the note above: the layout has to render without a database.
    return DEFAULT_APPEARANCE;
  }

  const string = (key: string, fallback: string): string => {
    const value = values[key];
    return typeof value === "string" && value.trim() !== "" ? value : fallback;
  };

  const bool = (key: string, fallback: boolean): boolean =>
    typeof values[key] === "boolean" ? (values[key] as boolean) : fallback;

  const mode = string("appearance.themeMode", DEFAULT_APPEARANCE.themeMode);

  // The key comes from the token list rather than being rebuilt from the token
  // name — a second place that knows how a semantic key is spelled is a second
  // place that can disagree with the registry.
  const semantic = Object.fromEntries(
    SEMANTIC_TOKENS.map(({ token, key, default: fallback }) => {
      const configured = values[key];
      return [token, isHexColor(configured) ? configured : fallback];
    }),
  ) as Record<SemanticToken, string>;

  const radius = string("appearance.radius", DEFAULT_APPEARANCE.radius);

  const brandLight = pick(
    values["appearance.brandLight"],
    DEFAULT_THEME.brandLight,
  );

  /*
    ⚠️「同调品牌色」在**这里**兑现，不在 `theme.ts`。

    开关说的事是「深色模式跟随浅色」，那是一个**取数层**的折算：读出两个值、按开关
    选一个。写进主题引擎的话，`ThemeInput` 上会多出一个只有一处用得上的布尔，而
    CSS 生成那边还要再判一次 —— 同一个决定有两个地方知道，就有一个地方会忘记。

    折算之后 `theme.brandDark` 永远是「实际生效的深色品牌色」，下游（包括后台那张
    色卡）不必再关心这个开关。
  */
  const brandDark = bool("appearance.brandLinked", false)
    ? brandLight
    : pick(values["appearance.brandDark"], DEFAULT_THEME.brandDark);

  const foreground = (
    key: string,
    fallback: ForegroundMode,
  ): ForegroundMode => {
    const value = values[key];
    return isForegroundMode(value) ? value : fallback;
  };

  /*
    尘世主题相关项。

     每一项都独立容错：一个坏掉的数字不该把背景模式一起清掉。颜色用
    `hexOrNull` —— 留空表示「跟随主题默认」，与「填了非法值」都收成 `null`：
    前者是站主的意图，后者宁可跟随主题，也不要让一个来路不明的值进 `style` 标签。
  */
  const backdrop: BackdropSettings = {
    mode: isBackdropMode(values["appearance.backdropMode"])
      ? values["appearance.backdropMode"]
      : DEFAULT_BACKDROP.mode,
    image: mediaSrcOr(values["appearance.backdropImage"], DEFAULT_BACKDROP.image),
    video: mediaSrcOr(values["appearance.backdropVideo"], DEFAULT_BACKDROP.video),
    opacity: clampInRange(
      values["appearance.backdropOpacity"],
      BACKDROP_OPACITY_MIN,
      BACKDROP_OPACITY_MAX,
      DEFAULT_BACKDROP.opacity,
    ),
    maskStyle: isMaskStyle(values["appearance.maskStyle"])
      ? values["appearance.maskStyle"]
      : DEFAULT_BACKDROP.maskStyle,
    maskColor: pick(values["appearance.maskColor"], DEFAULT_BACKDROP.maskColor),
    maskOpacity: clampInRange(
      values["appearance.maskOpacity"],
      MASK_OPACITY_MIN,
      MASK_OPACITY_MAX,
      DEFAULT_BACKDROP.maskOpacity,
    ),
    maskAngle: clampInRange(
      values["appearance.maskAngle"],
      MASK_ANGLE_MIN,
      MASK_ANGLE_MAX,
      DEFAULT_BACKDROP.maskAngle,
    ),
    blur: clampInRange(
      values["appearance.maskBlur"],
      MASK_BLUR_MIN,
      MASK_BLUR_MAX,
      DEFAULT_BACKDROP.blur,
    ),
    saturation: clampInRange(
      values["appearance.maskSaturation"],
      MASK_SATURATION_MIN,
      MASK_SATURATION_MAX,
      DEFAULT_BACKDROP.saturation,
    ),
  };

  const navStyle: NavStyleSettings = {
    background: hexOrNull(values["appearance.navBackground"]),
    foreground: hexOrNull(values["appearance.navForeground"]),
    hoverBackground: hexOrNull(values["appearance.navHoverBackground"]),
    hoverForeground: hexOrNull(values["appearance.navHoverForeground"]),
    image: mediaSrcOr(values["appearance.navImage"], DEFAULT_NAV_STYLE.image),
    imageOpacity: clampInRange(
      values["appearance.navImageOpacity"],
      NAV_IMAGE_OPACITY_MIN,
      NAV_IMAGE_OPACITY_MAX,
      DEFAULT_NAV_STYLE.imageOpacity,
    ),
  };

  return {
    themeMode: THEME_MODES.includes(mode as ThemeMode)
      ? (mode as ThemeMode)
      : "system",
    ...resolveAppearanceFonts(values),
    monoFont:
      MONO_FONTS.find((font) => font === values["appearance.monoFont"]) ??
      DEFAULT_APPEARANCE.monoFont,
    blurEnabled: bool("appearance.blurEnabled", DEFAULT_APPEARANCE.blurEnabled),
    /*
      主题那一组。

      ⚠️ 三项各自独立地收：读到一个不认识的预设时退回 `void`，读到越界的强度时
      夹回 0–20。**不是「有一项不对就整组用默认」** —— 那样站主先选了「晨昏」、
      再手改库里一个强度数字，会把他的主题选择一起清掉，而那种事没有任何提示。
    */
    tint: {
      presetId: isThemePresetId(values["appearance.theme"])
        ? values["appearance.theme"]
        : DEFAULT_APPEARANCE.tint.presetId,
      intensityLight:
        clampIntensity(values["appearance.themeIntensityLight"]) ??
        DEFAULT_APPEARANCE.tint.intensityLight,
      intensityDark:
        clampIntensity(values["appearance.themeIntensityDark"]) ??
        DEFAULT_APPEARANCE.tint.intensityDark,
    },
    backdrop,
    navStyle,
    loaderStyle: loaderStyleOr(
      values["appearance.loaderStyle"],
      DEFAULT_APPEARANCE.loaderStyle,
    ),
    loadingBar: bool("appearance.loadingBar", DEFAULT_APPEARANCE.loadingBar),
    loadingQuote: bool("appearance.loadingQuote", DEFAULT_APPEARANCE.loadingQuote),
    loadingQuoteMaxLength: clampQuoteLength(
      values["appearance.loadingQuoteMaxLength"],
      DEFAULT_APPEARANCE.loadingQuoteMaxLength,
    ),
    loadingBrandColor: bool(
      "appearance.loadingBrandColor",
      DEFAULT_APPEARANCE.loadingBrandColor,
    ),
    loadingGlow: clampGlow(values["appearance.loadingGlow"]),
    skeletonEnabled: bool("appearance.skeletonEnabled", DEFAULT_APPEARANCE.skeletonEnabled),
    // Checked against the list rather than trusted: an unknown level would fall
    // through `radiusValue` to the default, but the data attribute would then
    // not match the CSS that was generated.
    radius: radiusIds.includes(radius as RadiusLevel)
      ? (radius as RadiusLevel)
      : DEFAULT_APPEARANCE.radius,
    theme: {
      brandLight,
      brandDark,
      foregroundLight: foreground(
        "appearance.foregroundLight",
        DEFAULT_THEME.foregroundLight,
      ),
      foregroundDark: foreground(
        "appearance.foregroundDark",
        DEFAULT_THEME.foregroundDark,
      ),
      radius: radiusIds.includes(radius as RadiusLevel)
        ? (radius as RadiusLevel)
        : DEFAULT_APPEARANCE.radius,
      semantic,
    },
  };
});

/**
 * A colour, or the fallback.
 *
 * Even though the registry validates on the way in, this checks again on the
 * way out: the value is written into a `<style>` tag, so a row edited directly
 * in the database must not be able to inject one. The registry is the first
 * line of defence, not the only one.
 */
function pick(value: unknown, fallback: string): string {
  return isHexColor(value) ? value : fallback;
}

/**
 * 可留空的颜色。`null` = 「跟随主题默认」，不是黑色。
 *
 * 统一小写，与注册表 `color` 控件的写法一致 —— 如此「填了 #FFFFFF」与「填了 #ffffff」
 * 落到 CSS 里是同一个值，色卡与输入框的比较也不会因为大小写而不同。
 */
function hexOrNull(value: unknown): string | null {
  return isHexColor(value) ? value.toLowerCase() : null;
}
