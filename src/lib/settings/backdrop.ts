/**
 * 「尘世」主题的全站背景与遮罩 —— 纯数据，与 `theme.ts`、`nav-layout.ts` 同一条约束：
 * 零依赖，客户端组件、服务端组件、种子脚本都能加载，不能 import `server-only` / zod / React。
 *
 * ── 此处放什么、不放什么 
 * 只放「有哪些档、默认是什么、怎么把存下来的值变成 CSS」。校验（Zod）在
 * `settings/schema.ts` 里由注册表派生；读取时的容错在 `lib/appearance.ts` 里做。
 *
 * ── 为什么背景与遮罩分开，而不是一个「背景样式」对象 
 * 背景是资源（图片或视频），遮罩是盖在该上面的一层膜，两者的可选值、生效条件、
 * 默认值都各自独立 —— 换一张背景图不应该顺带把遮罩颜色重置掉。分成两组设置项之后，
 * 后台里每项各有控件，库里也是各自的行，组合状态不需要「保存时合并」的约定。
 */

import { NEUTRAL_PRESET } from "./theme";

/* 背景                                                                        */

/**
 * 全站背景的填充方式。
 *
 * `none` 是默认值，也是「与空域一致」的档位：不铺背景资源，页面底色仍然由主题与
 * 外观设置决定。尘世主题的默认状态与空域一模一样，靠的就是此处的默认值。
 */
export const BACKDROP_MODES = [
  {
    id: "none",
    label: "无背景",
    description: "不铺资源，页面底色仍由主题与外观设置决定。",
  },
  {
    id: "image",
    label: "背景图片",
    description: "用一张图片铺满全站背景，按比例裁切。",
  },
  {
    id: "video",
    label: "背景视频",
    description: "循环、静音播放一段视频作为全站背景。",
  },
] as const;

export type BackdropMode = (typeof BACKDROP_MODES)[number]["id"];

export const backdropModeIds = BACKDROP_MODES.map((mode) => mode.id) as [
  BackdropMode,
  ...BackdropMode[],
];

/* 遮罩                                                                        */

/**
 * 背景遮罩的样式。
 *
 * · `none`    不覆盖内容。背景资源以原始亮度呈现。
 * · `solid`   一层纯色。颜色由「遮罩颜色」给，浓度由「遮罩透明度」给。
 * · `gradient` 从遮罩颜色渐变到透明，方向由「遮罩角度」给。与 `solid` 共用同一对
 *             颜色/透明度 —— 透明端由透明度换算出来，所以不存在「渐变两端颜色」此
 *             第二组颜色，也就不会出现「切换样式后颜色丢了」。
 */
export const MASK_STYLES = [
  { id: "none", label: "无遮罩", description: "背景资源直接呈现。" },
  {
    id: "solid",
    label: "纯色填充",
    description: "覆盖全部画面，浓度由透明度决定。",
  },
  {
    id: "gradient",
    label: "渐变",
    description: "按所选角度由颜色渐变到透明。",
  },
] as const;

export type MaskStyle = (typeof MASK_STYLES)[number]["id"];

export const maskStyleIds = MASK_STYLES.map((style) => style.id) as [
  MaskStyle,
  ...MaskStyle[],
];

/* 取值范围与默认值                                                             */

/** 背景资源透明度（百分数）。100 = 原样，0 = 完全看不见。 */
export const BACKDROP_OPACITY_MIN = 0;
export const BACKDROP_OPACITY_MAX = 100;

/** 遮罩浓度（百分数）。 */
export const MASK_OPACITY_MIN = 0;
export const MASK_OPACITY_MAX = 100;

/**
 * 渐变角度（度）。0 = 向上，顺时针增加 —— 与 CSS `linear-gradient` 的 `deg` 一致。
 */
export const MASK_ANGLE_MIN = 0;
export const MASK_ANGLE_MAX = 360;

/**
 * 叠层滤镜的取值范围。
 *
 * 高斯模糊与饱和度都是作用在背景资源本身上的（不是遮罩上的），所以「遮罩样式」
 * 选无遮罩时两组叠层选项仍然生效 —— 站主可能只想要一张糊掉的背景图，不需要遮罩。
 */
export const MASK_BLUR_MIN = 0;
export const MASK_BLUR_MAX = 30;
export const MASK_SATURATION_MIN = 0;
export const MASK_SATURATION_MAX = 200;

/**
 * 遮罩颜色的默认值。
 *
 *  取「黑白」品牌预设的浅色值，而不是再写一个 `#000000`：设置层里出现第二个「黑」
 * 就是第二个要跟着设计令牌走的地方，而 `check:colors` 也会把新写的十六进制字面量判成
 * 硬编码颜色。中性黑（`#1c1c1e`）压在背景图上比纯黑柔和，也是该设计语言自身的黑。
 */
export const DEFAULT_MASK_COLOR = NEUTRAL_PRESET.light;

/** 全站背景与遮罩的读取结果。`lib/appearance.ts` 读完设置后交出来的就是该。 */
export type BackdropSettings = {
  mode: BackdropMode;
  /** 背景图片地址。`""` = 无；只有 `mode === "image"` 时才被渲染。 */
  image: string;
  /** 背景视频地址。`""` = 无；只有 `mode === "video"` 时才被渲染。 */
  video: string;
  /** 背景资源透明度，0–100。 */
  opacity: number;
  maskStyle: MaskStyle;
  /** 遮罩颜色，`#rrggbb`（小写）。 */
  maskColor: string;
  /** 遮罩浓度，0–100。 */
  maskOpacity: number;
  /** 渐变角度，0–360。 */
  maskAngle: number;
  /** 背景资源的高斯模糊，单位 px。 */
  blur: number;
  /** 背景资源的饱和度，百分数。100 = 不变。 */
  saturation: number;
};

/**
 * 默认状态 = 「与空域一致」。
 *
 * 每一项都取「不改变画面」的该值：无背景、无遮罩、不模糊、饱和度不变。所以选中尘世
 * 主题后，在站主改动任一项之前，页面看起来与空域完全相同。
 */
export const DEFAULT_BACKDROP: BackdropSettings = {
  mode: "none",
  image: "",
  video: "",
  opacity: 100,
  maskStyle: "none",
  maskColor: DEFAULT_MASK_COLOR,
  maskOpacity: 50,
  maskAngle: 180,
  blur: 0,
  saturation: 100,
};

/* 读取容错                                                                     */

export function isBackdropMode(value: unknown): value is BackdropMode {
  return (
    typeof value === "string" &&
    (backdropModeIds as readonly string[]).includes(value)
  );
}

export function isMaskStyle(value: unknown): value is MaskStyle {
  return (
    typeof value === "string" &&
    (maskStyleIds as readonly string[]).includes(value)
  );
}

/** 把一个可能是手改过的数收进 `[min, max]`；不是数就取 `fallback`。 */
export function clampInRange(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;

  return Math.min(Math.max(Math.round(value), min), max);
}

/**
 * 背景资源地址是否安全。
 *
 * 口径与 `lib/validation/links.ts` 的 `mediaSrcSchema` 相同（站内路径或 http(s)），
 * 此处再判一次是读取侧的兜底 —— 库里的一行可能是旧版本写进去的、或者被手改过。
 * 地址不会进 `<style>`，而是进 `<img src>` / `<video src>`，所以该道防的是把
 * `javascript:`、`data:` 之类的协议塞进图片位，不是 CSS 注入。
 */
export function isSafeMediaSrc(value: unknown): value is string {
  if (typeof value !== "string") return false;

  const trimmed = value.trim();

  return trimmed.startsWith("/") || /^https?:\/\//i.test(trimmed);
}

/** 地址的读取容错：空串是合法值（明确地「无此张图/此段视频」）。 */
export function mediaSrcOr(value: unknown, fallback = ""): string {
  if (value === "") return "";
  if (!isSafeMediaSrc(value)) return fallback;

  return value.trim();
}

/* CSS                                                                         */

/**
 * 背景与遮罩要写的 CSS 自定义属性。
 *
 *  地址不进此处：图片与视频由渲染层用 `<img>` / `<video>` 呈现（要处理加载失败、
 * 视频属性与无障碍），不是一张 CSS `background-image`。此处只有数值与颜色。
 *
 *  颜色只可能在 `#rrggbb` 形态下被调用方接受（注册表的 `color` 控件与
 * `appearance.ts` 的读取侧各判一次）；该函数本身不做校验，调用方必须先验。
 */
export function backdropCss(settings: BackdropSettings): Record<string, string> {
  return {
    "--site-backdrop-opacity": `${settings.opacity}%`,
    "--site-mask-color": settings.maskColor,
    "--site-mask-opacity": `${settings.maskOpacity}%`,
    "--site-mask-angle": `${settings.maskAngle}deg`,
    "--site-mask-blur": `${settings.blur}px`,
    "--site-mask-saturation": `${settings.saturation}%`,
  };
}
