import type {
  PageCtaColor,
  PageCtaCustom,
  PageCtaFontWeight,
  PageCtaStyle,
  PageCtaTextSize,
} from "./contract";

/**
 * 号召行动块的纯样式层：预设风格的预览色、自定义样式的初始值与颜色解析。
 *
 * 零 React：前台视图、后台编辑器与纹理层共用同一份取值口径。只回答「一个颜色
 * 项在浅色与深色主题下分别是什么」，不区分标题、边框与按钮的用途。
 */

/** 天文预设的固定配色，各风格的渲染与色卡共用。 */
export const CTA_PRESET_COLORS = {
  corona: {
    background: "linear-gradient(135deg, #FFF4E2 0%, #FFE7C4 52%, #FFD9AE 100%)",
    halo: "radial-gradient(circle, rgba(255,255,255,0.95) 0%, rgba(255,240,214,0.55) 45%, rgba(255,224,176,0) 72%)",
    title: "#2B1A08",
    description: "#6B4B22",
    buttons: {
      primary: { background: "#7C2D12", color: "#FFF7ED" },
      secondary: { background: "rgba(124,45,18,0.1)", color: "#7C2D12" },
    },
  },
  tidal: {
    background: "linear-gradient(160deg, #08243D 0%, #0B3F5C 50%, #0D5F72 100%)",
    waveFill: "rgba(255,255,255,0.05)",
    waveStroke: "rgba(190,235,245,0.35)",
    title: "#EAF8FC",
    description: "#A8CFDD",
    buttons: {
      primary: { background: "#EAF8FC", color: "#08243D" },
      secondary: {
        background: "transparent",
        color: "#EAF8FC",
        border: "1px solid rgba(234,248,252,0.5)",
      },
    },
  },
  ring: {
    swatch: "radial-gradient(circle at 50% 45%, #1B2440 0%, #0B1020 60%, #070A14 100%)",
    background: "radial-gradient(ellipse at 50% 45%, #1B2440 0%, #0B1020 55%, #070A14 100%)",
    title: "#EDF1FF",
    description: "#A3AFCE",
    buttons: {
      primary: { background: "#B9C6F2", color: "#0B1020" },
      secondary: {
        background: "transparent",
        color: "#EDF1FF",
        border: "1px solid rgba(185,198,242,0.45)",
      },
    },
    ringColor: "#9EB2EC",
  },
  aurora: {
    background: "linear-gradient(120deg, #FF414D 0%, #8E61FF 50%, #11A0CC 100%)",
  },
  pulsar: {
    swatch: "radial-gradient(circle at 50% 40%, #1B2A4A 0%, #05060A 72%)",
    background: "radial-gradient(ellipse at 50% 42%, #16233D 0%, #0A0F1C 55%, #05060A 100%)",
    innerPulse: "rgba(125,211,252,0.4)",
    outerPulse: "rgba(125,211,252,0.24)",
    glow: "radial-gradient(circle, rgba(125,211,252,0.28) 0%, rgba(125,211,252,0) 70%)",
    title: "#F2F7FF",
    description: "#9DB0D6",
    buttons: {
      primary: { background: "#7DD3FC", color: "#04121F" },
      secondary: {
        background: "transparent",
        color: "#CFE9FF",
        border: "1px solid rgba(125,211,252,0.5)",
      },
    },
  },
  nebula: {
    swatch: "radial-gradient(circle at 28% 18%, #6C2BD9 0%, #090713 70%)",
    background: "#090713",
    violetCloud: "rgba(108,43,217,0.55)",
    pinkCloud: "rgba(219,39,119,0.32)",
    blueCloud: "rgba(37,99,235,0.42)",
    stars: "radial-gradient(1px 1px at 12% 22%, rgba(255,255,255,0.65) 50%, transparent 51%), radial-gradient(1px 1px at 38% 64%, rgba(255,255,255,0.5) 50%, transparent 51%), radial-gradient(1px 1px at 64% 18%, rgba(255,255,255,0.45) 50%, transparent 51%), radial-gradient(1px 1px at 84% 72%, rgba(255,255,255,0.55) 50%, transparent 51%), radial-gradient(1px 1px at 52% 88%, rgba(255,255,255,0.4) 50%, transparent 51%)",
    title: "#F4F0FF",
    description: "#B9AEDA",
    buttons: {
      primary: { background: "#E9DDFF", color: "#140B28" },
      secondary: {
        background: "transparent",
        color: "#F4F0FF",
        border: "1px solid rgba(233,221,255,0.4)",
      },
    },
  },
};

/**
 * 后台风格选择器的预览底色。
 *
 * 与前台预设的实际配色来自同一份取值：编辑器里看到的色带就是块的颜色构成，不是
 * 另画的一套示意图。改配色时两处一起变。
 */
export const CTA_STYLE_SWATCHES: Record<PageCtaStyle, string> = {
  corona: CTA_PRESET_COLORS.corona.background,
  tidal: CTA_PRESET_COLORS.tidal.background,
  ring: CTA_PRESET_COLORS.ring.swatch,
  aurora: CTA_PRESET_COLORS.aurora.background,
  pulsar: CTA_PRESET_COLORS.pulsar.swatch,
  nebula: CTA_PRESET_COLORS.nebula.swatch,
  custom: "var(--muted)",
};

/** 风格选择器里的一句说明，讲清预设的视觉特征。 */
export const CTA_STYLE_HINTS: Record<PageCtaStyle, string> = {
  corona: "暖色块与日晕，无描边。",
  tidal: "深海渐变与波纹。",
  ring: "深空与同心环带。",
  aurora: "三色渐变描边、渐变标题与空心按钮。",
  pulsar: "脉冲光环与冷色文字。",
  nebula: "星云色块与散点星尘。",
  custom: "颜色、背景图、纹理与按钮全部可调。",
};

/* 档位 */

export const CTA_TEXT_SIZE_LABELS: Record<PageCtaTextSize, string> = {
  sm: "小",
  md: "中",
  lg: "大",
};

export const CTA_FONT_WEIGHT_LABELS: Record<PageCtaFontWeight, string> = {
  normal: "常规",
  medium: "中等",
  semibold: "半粗",
};

/** 标题字号。页面档标题为 30 / 38，块内提供三档。 */
export const CTA_TITLE_SIZE_CLASSES: Record<PageCtaTextSize, string> = {
  sm: "text-[20px] leading-[1.5]",
  md: "text-[24px] leading-[1.4]",
  lg: "text-[30px] leading-[1.3]",
};

export const CTA_SUBTITLE_SIZE_CLASSES: Record<PageCtaTextSize, string> = {
  sm: "text-[13px] leading-[1.7]",
  md: "text-[15px] leading-[1.7]",
  lg: "text-[17px] leading-[1.6]",
};

export const CTA_BUTTON_SIZE_CLASSES: Record<PageCtaTextSize, string> = {
  sm: "h-9 px-4 text-[13px]",
  md: "h-11 px-5 text-sm",
  lg: "h-12 px-6 text-[15px]",
};

export const CTA_FONT_WEIGHT_CLASSES: Record<PageCtaFontWeight, string> = {
  normal: "font-normal",
  medium: "font-medium",
  semibold: "font-semibold",
};

/* 颜色 */

/** 颜色项回退用的站点语义令牌，以及缺少令牌时使用的固定色。 */
type CtaColorSlotDefault = {
  /** useDefault 为真时使用的 CSS 值。站点主题负责深浅切换。 */
  token: string;
  /** 自定义值缺失或格式不对时的浅色回退。 */
  light: string;
  /** 自定义值缺失或格式不对时的深色回退。 */
  dark: string;
};

const COLOR_SLOT_DEFAULTS = {
  border: { token: "var(--border)", light: "#d4d4d8", dark: "#3f3f46" },
  surface: { token: "var(--card)", light: "#ffffff", dark: "#18181b" },
  title: { token: "var(--foreground)", light: "#18181b", dark: "#fafafa" },
  subtitle: {
    token: "var(--muted-foreground)",
    light: "#52525b",
    dark: "#a1a1aa",
  },
  accent: { token: "var(--primary)", light: "#18181b", dark: "#fafafa" },
  accentText: {
    token: "var(--primary-foreground)",
    light: "#fafafa",
    dark: "#18181b",
  },
  texture: { token: "var(--foreground)", light: "#18181b", dark: "#fafafa" },
} satisfies Record<string, CtaColorSlotDefault>;

export type CtaColorSlot = keyof typeof COLOR_SLOT_DEFAULTS;

/** 浅色中性白（与 CTA surface 的浅色回退同值），供其它块复用而不再写一份色值。 */
export const NEUTRAL_LIGHT_HEX = COLOR_SLOT_DEFAULTS.surface.light;

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** 只接受 3 位或 6 位十六进制色值；其它取值一律视为未设置。 */
export function normalizeHexColor(value: string): string | null {
  const color = value.trim();

  return HEX_COLOR.test(color) ? color.toLowerCase() : null;
}

/**
 * 把一个颜色项解析为可以直接写进内联样式的 CSS 值。
 *
 * 浅色与深色值用 `light-dark()` 合并成一个声明，颜色因此不需要再按主题渲染两份
 * DOM。站点由 next-themes 在 <html> 上维护 color-scheme，函数依赖该取值。
 * 自定义值不是合法十六进制时回退到该槽位的固定色，不把任意字符串交给浏览器。
 */
export function resolveCtaColor(
  color: PageCtaColor,
  slot: CtaColorSlot,
): string {
  const fallback = COLOR_SLOT_DEFAULTS[slot];

  if (color.useDefault) return fallback.token;

  const light = normalizeHexColor(color.light) ?? fallback.light;
  const dark = normalizeHexColor(color.dark) ?? fallback.dark;

  return `light-dark(${light}, ${dark})`;
}

/** 数值限定在给定区间；非有限值取回退值。 */
export function clampNumber(
  value: number,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!Number.isFinite(value)) return fallback;

  return Math.min(max, Math.max(min, value));
}

/**
 * 按钮链接只接受站内绝对路径与 https 完整地址。
 *
 * 与 values.ts 的保存校验同向，作为呈现前的第二道：坏数据不直接进入 href。
 * 站内路径拒绝双斜杠开头 —— 双斜杠开头为协议相对地址，实际会跳出本站。
 */
export function safeCtaHref(href: string): string | null {
  const value = href.trim();

  if (value === "" || value.startsWith("//")) return null;
  if (value.startsWith("/")) return value;

  if (!/^https:\/\//i.test(value)) return null;

  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/* 自定义样式初始值 */

function defaultCtaColor(slot: CtaColorSlot): PageCtaColor {
  const { light, dark } = COLOR_SLOT_DEFAULTS[slot];
  return { useDefault: true, light, dark };
}

/**
 * 自定义风格的初始值。
 *
 * 每次返回一份新对象：块数据会被编辑器整份替换，不能把同一个嵌套对象跨块共享。
 * 所有颜色默认 useDefault，初始外观因此跟随站点主题，风格选择「自定义」后不编辑
 * 也能得到与其它卡片一致的外观。
 */
export function defaultCtaCustom(): PageCtaCustom {
  return {
    border: {
      width: 1,
      radius: 24,
      color: defaultCtaColor("border"),
    },
    background: {
      color: defaultCtaColor("surface"),
      image: "",
      imageOpacity: 100,
      imageBlur: 0,
      imageSaturation: 100,
      mask: "none",
      texture: "none",
      textureColor: defaultCtaColor("texture"),
      textureOpacity: 12,
    },
    title: {
      color: defaultCtaColor("title"),
      size: "lg",
      weight: "semibold",
    },
    subtitle: {
      color: defaultCtaColor("subtitle"),
      size: "md",
      weight: "normal",
    },
    button: {
      borderColor: defaultCtaColor("border"),
      background: defaultCtaColor("accent"),
      textColor: defaultCtaColor("accentText"),
      borderWidth: 1,
      radius: 10,
      size: "md",
      weight: "medium",
    },
  };
}
