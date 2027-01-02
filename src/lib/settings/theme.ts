/**
 * Turns the appearance settings into CSS custom properties.
 *
 * Pure functions over validated hex strings — no database, no React. The caller
 * (`app/layout.tsx`) reads the settings and hands them here; this module decides
 * what the variables should be. Keeping it separate means the colour maths is
 * testable and the layout stays a layout.
 *
 * The generated CSS is injected into a `<style>` tag, so **every value that
 * reaches this module must already be a validated hex colour**. Nothing here
 * sanitises; it trusts its input, and the registry's `color` control is what
 * guarantees the input deserves that trust.
 */

/* -------------------------------------------------------------------------- */
/* Colour maths                                                               */
/* -------------------------------------------------------------------------- */

export type Rgb = { r: number; g: number; b: number };

const HEX_PATTERN = /^#[0-9a-f]{6}$/i;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_PATTERN.test(value);
}

function toRgb(hex: string): Rgb {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

function toHex({ r, g, b }: Rgb): string {
  const channel = (value: number) =>
    Math.round(Math.min(255, Math.max(0, value)))
      .toString(16)
      .padStart(2, "0");

  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** WCAG relative luminance. */
function luminance({ r, g, b }: Rgb): number {
  const linear = (channel: number) => {
    const scaled = channel / 255;
    return scaled <= 0.03928
      ? scaled / 12.92
      : ((scaled + 0.055) / 1.055) ** 2.4;
  };

  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

const DARK_TEXT = "#0a0a0a";
const LIGHT_TEXT = "#ffffff";

/**
 * The luminance above which a background takes dark foreground text.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 它**不是**对比度比值最大的那个分界点（0.179），这是有意的
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 0.179 是「与白的对比度」等于「与黑的对比度」的精确交叉点 —— 数学上最省事,
 * 但**眼睛不这么看**。按它算，六个彩色预设里有四个（粉 / 红 / 橙 / 绿）都落在
 * 交叉点以上的浅侧，于是品牌按钮上是**黑字**：
 *
 *     粉 #f74e9e  亮度 0.276 → 黑      红 #e1383e  亮度 0.192 → 黑
 *     橙 #f68219  亮度 0.353 → 黑      绿 #62ba46  亮度 0.377 → 黑
 *
 * 对比度比值确实更高，但饱和色块上压黑字看着是「没调过的默认值」而不是
 * 「设计过的按钮」—— 站主 2026-09-13 报的正是这个（「明明该配浅色前景的
 * 依然太黑」）。Apple 与 Microsoft 在同类饱和色按钮上用的也都是白字。
 *
 * ── 0.5 是怎么来的 ──────────────────────────────────────────────────────
 * 它必须同时满足两端，中间有一大段余量：
 *
 *   下端：最浅的彩色预设「绿」= 0.377 → 要白字，所以阈值必须 > 0.377
 *   上端：「黑白」预设的深色态 #f2f2f7 = 0.895 → 要黑字，所以阈值 < 0.895
 *
 * ⚠️ 上端那条不能丢：**黑白预设的深色态是一个近白色**，阈值一旦高到 0.9 以上，
 * 黑底白字的按钮在深色模式下会变成白底白字。
 *
 * 📌 中间那些真正该配黑字的浅色（黄 #ffd60a 亮度 0.699、浅蓝 #a0d8ef 亮度 0.622）
 * 仍然拿到黑字 —— 这个阈值只把「饱和的中调色」翻成白字，没有把整条规则反过来。
 */
const FOREGROUND_LUMINANCE_THRESHOLD = 0.5;

/**
 * 背景色该配黑字还是白字。
 *
 * 五个语义色与品牌色共用它 —— 两者都是「一块饱和色上压字」，判断依据本就相同。
 */
export function contrastForeground(hex: string): string {
  return luminance(toRgb(hex)) > FOREGROUND_LUMINANCE_THRESHOLD
    ? DARK_TEXT
    : LIGHT_TEXT;
}

/** Mixes `hex` toward white. Used to derive dark-mode shades. */
export function lighten(hex: string, amount: number): string {
  const { r, g, b } = toRgb(hex);
  return toHex({
    r: r + (255 - r) * amount,
    g: g + (255 - g) * amount,
    b: b + (255 - b) * amount,
  });
}

/**
 * How much lighter a dark-mode shade is than its light-mode original.
 *
 * Only the brand colour exposes a dark variant for editing; the five semantic
 * colours each store one value and derive their dark shade from it. Exposing
 * ten colour fields for a distinction most people never make would be worse
 * than deriving a reasonable one.
 */
export const DARK_MODE_LIGHTEN = 0.22;

/* -------------------------------------------------------------------------- */
/* Brand presets                                                              */
/* -------------------------------------------------------------------------- */

export type BrandPreset = {
  id: string;
  label: string;
  light: string;
  dark: string;
};

/**
 * The seven brand colours.
 *
 * Dark mode needs its own shade rather than reusing the light one: a colour
 * tuned to sit on white is too dark to read on near-black. Blue's dark shade is
 * specified exactly; the rest are derived by lightening the same hue, which
 * keeps them recognisably the same colour without hand-picking six more values.
 */
export const BRAND_PRESETS: readonly BrandPreset[] = [
  { id: "neutral", label: "黑白", light: "#1c1c1e", dark: "#f2f2f7" },
  { id: "omini-blue", label: "星海蓝", light: "#1e56db", dark: "#5684ff" },
  { id: "blue", label: "蓝", light: "#0066cc", dark: "#0071e3" },
  { id: "purple", label: "紫", light: "#953d96", dark: lighten("#953d96", 0.24) },
  { id: "pink", label: "粉", light: "#f74e9e", dark: lighten("#f74e9e", 0.16) },
  { id: "red", label: "红", light: "#e1383e", dark: lighten("#e1383e", 0.2) },
  { id: "orange", label: "橙", light: "#f68219", dark: lighten("#f68219", 0.14) },
  { id: "green", label: "绿", light: "#62ba46", dark: lighten("#62ba46", 0.16) },
];

export const NEUTRAL_PRESET = BRAND_PRESETS[0];
/** OOBE 与新站默认品牌色：星海蓝（对应 oklch(0.4854 0.2042 264.24)）。 */
export const DEFAULT_BRAND_PRESET = BRAND_PRESETS[1];

/* -------------------------------------------------------------------------- */
/* 色卡：七个预设 + 一个「彩虹」                                                 */
/* -------------------------------------------------------------------------- */

/**
 * 「彩虹」那一格的 id。
 *
 * ⚠️ 它**不是一个颜色**，是「自定义」的入口 —— 选中它意味着「当前品牌色不属于任何
 * 预设」。所以它没有 light / dark 两个值，判定方式也与其他七格相反：那七格是
 * 「颜色等于预设值」，它是「颜色不等于任何一个预设」。
 *
 * 站主 2026-09-13 的原话是「彩虹」，指的就是 iOS 里那个彩色圆环。
 */
export const RAINBOW_ID = "rainbow";

export type BrandSwatch =
  | {
      kind: "preset";
      id: string;
      label: string;
      /** 选中它时**同时**写进浅色与深色两个品牌色。 */
      light: string;
      dark: string;
    }
  | { kind: "custom"; id: typeof RAINBOW_ID; label: string };

/**
 * 色卡上那一行。
 *
 * ⚠️ 预设是**成对**的：点一下同时写浅色与深色两个值。站主 2026-09-13 定的规矩 ——
 * 「前七个自动应用对应的深色色卡」。所以预设不是一个「颜色」，是一对颜色。
 * 只有选到「彩虹」才展开两个取色器让人自己调。
 */
export const BRAND_SWATCHES: readonly BrandSwatch[] = [
  ...BRAND_PRESETS.map(
    (preset): BrandSwatch => ({
      kind: "preset",
      id: preset.id,
      label: preset.label,
      light: preset.light,
      dark: preset.dark,
    }),
  ),
  { kind: "custom", id: RAINBOW_ID, label: "彩虹" },
];

/**
 * 当前这一对品牌色对应哪一格色卡。
 *
 * ⚠️ **浅色与深色都要匹配**才算选中某个预设。只比浅色的话，用户把深色单独调过之后，
 * 色卡会仍然显示那个预设被选中 —— 而它其实已经不再是那个预设了，界面在说谎。
 * 两处都不匹配 → 返回 `null` → 界面上是「彩虹」被选中。
 */
export function presetForBrand(
  light: string,
  dark: string,
): (typeof BRAND_PRESETS)[number] | null {
  const wanted = `${light.toLowerCase()}/${dark.toLowerCase()}`;

  return (
    BRAND_PRESETS.find(
      (preset) =>
        `${preset.light.toLowerCase()}/${preset.dark.toLowerCase()}` === wanted,
    ) ?? null
  );
}

/* -------------------------------------------------------------------------- */
/* 前景色                                                                      */
/* -------------------------------------------------------------------------- */

export type ForegroundMode = "auto" | "light" | "dark";

/**
 * 品牌色作背景时，前景取什么颜色。
 *
 * ⚠️ **只作用于品牌色**（`--primary-foreground` 与侧边栏那两个）。语义色的前景、以及
 * 全站的深浅模式本身，仍然一律由 `contrastForeground()` 自动决定 —— 站主 2026-09-13
 * 划的边界就是这一条：他要在品牌色上做主，不想把整套对比度规则都接管过去。
 *
 * 非法的值一律当 `auto`（读完设置再校验一遍的既有约定，见 `lib/site-settings.ts`）。
 */
export const FOREGROUND_MODES: readonly {
  value: ForegroundMode;
  label: string;
  description: string;
}[] = [
  {
    value: "auto",
    label: "自动",
    description: "按背景的亮度选用黑字或白字。",
  },
  { value: "light", label: "浅色", description: "始终使用白色前景。" },
  { value: "dark", label: "深色", description: "始终使用黑色前景。" },
];

export function isForegroundMode(value: unknown): value is ForegroundMode {
  return value === "auto" || value === "light" || value === "dark";
}

/** 按模式取前景色。`auto` 走 `contrastForeground()`，另两个是明确指定。 */
export function foregroundFor(hex: string, mode: ForegroundMode): string {
  if (mode === "light") return LIGHT_TEXT;
  if (mode === "dark") return DARK_TEXT;

  return contrastForeground(hex);
}

/* -------------------------------------------------------------------------- */
/* Corner radius                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The five radius steps.
 *
 * `radius` is the base value for `--radius`; every other radius token in
 * `globals.css` is a multiple of it, so setting this one value re-scales the
 * whole system consistently.
 *
 * `pill` is the odd one out and deliberately so: it keeps a large but finite
 * base radius for ordinary surfaces (cards, inputs, panels) **and** turns
 * buttons and menus fully round. Making everything a pill would make cards and
 * input fields look like lozenges; making nothing a pill would not be the
 * "rounded" look people mean. The data attribute on `<html>` is what the extra
 * rule in `globals.css` keys off.
 */
export const RADIUS_LEVELS = [
  { id: "square", label: "直角", radius: "0" },
  { id: "small", label: "小型", radius: "0.375rem" },
  { id: "medium", label: "中等", radius: "0.625rem" },
  { id: "large", label: "大型", radius: "1rem" },
  { id: "pill", label: "圆角", radius: "1.25rem" },
] as const;

export type RadiusLevel = (typeof RADIUS_LEVELS)[number]["id"];

export const radiusIds = RADIUS_LEVELS.map(
  (level) => level.id,
) as [RadiusLevel, ...RadiusLevel[]];

export function radiusValue(level: RadiusLevel): string {
  return (
    RADIUS_LEVELS.find((candidate) => candidate.id === level)?.radius ??
    "0.625rem"
  );
}

/* -------------------------------------------------------------------------- */
/* Semantic colours                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The six semantic roles.
 *
 * Each entry carries its own registry key, label, description, and default,
 * because the six settings are otherwise identical — six colour fields in a
 * row. Writing them out in the registry as well would just create six more
 * places for a key to disagree with the token it belongs to, so the registry
 * generates them from this list instead.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 默认值是 **GitHub 的提示框配色**，站主 2026-09-13 明确要求保留
 * ══════════════════════════════════════════════════════════════════════════
 * 六个角色的色相是定死的，不是随手挑的：
 *
 *     note     #0969da  蓝      一般性补充说明
 *     success  #1a7f37  绿      操作已完成
 *     warning  #9a6700  黄      可能出问题，但还不是错误
 *     caution  #cf222e  红      危险 / 错误
 *     important #8250df 紫      需要记住，但不是错误
 *     neutral  #656d76  灰      次要信息，不值得着色
 *
 * `warning` 与 `caution` **必须分属黄、红两色**：早先 `warning` 在映射表里被
 * 指向了 `caution` 的变量，于是「警告」和「危险」在页面上都是红的 ——
 * 读者分不出「该留意」与「别按下去」。这条规则现在由
 * `scripts/probe-semantic-colors.ts` 钉住。
 *
 * ⚠️ token 叫 `neutral` 而**不是** `secondary`：`--secondary` 已经被 shadcn
 * 占作中性**面板**色（`bg-secondary`、次级按钮的底色），语义色会往同一个名字上
 * 写，一覆盖全站的次级底色就跟着变。界面上的标签仍然写「次要 Secondary」。
 */
export const SEMANTIC_TOKENS = [
  {
    token: "note",
    key: "appearance.semanticNote",
    label: "提示 Note",
    description: "一般性补充说明。",
    default: "#0969da",
  },
  {
    token: "success",
    key: "appearance.semanticSuccess",
    label: "成功 Success",
    description: "操作已完成的提示。",
    default: "#1a7f37",
  },
  {
    token: "warning",
    key: "appearance.semanticWarning",
    label: "警告 Warning",
    description: "可能导致问题，但尚未构成错误。",
    default: "#9a6700",
  },
  {
    token: "caution",
    key: "appearance.semanticCaution",
    label: "注意 Caution",
    description: "危险操作或已经发生的错误。",
    default: "#cf222e",
  },
  {
    token: "important",
    key: "appearance.semanticImportant",
    label: "重要 Important",
    description: "需要读者记住，但不属于错误。",
    default: "#8250df",
  },
  {
    token: "neutral",
    key: "appearance.semanticNeutral",
    label: "次要 Secondary",
    description: "不值得着色的次要信息。",
    default: "#656d76",
  },
] as const;

export type SemanticToken = (typeof SEMANTIC_TOKENS)[number]["token"];

/* -------------------------------------------------------------------------- */
/* CSS generation                                                             */
/* -------------------------------------------------------------------------- */

export type ThemeInput = {
  /** The brand colour for light mode. */
  brandLight: string;
  /** The brand colour for dark mode. */
  brandDark: string;
  /** `token` → the configured colour. Dark-mode shades are derived. */
  semantic: Record<SemanticToken, string>;
  /** 品牌色作背景时，浅色模式下的前景策略。 */
  foregroundLight: ForegroundMode;
  /** 同上，深色模式。 */
  foregroundDark: ForegroundMode;
  /** How round components are. Not theme-dependent, so emitted once. */
  radius: RadiusLevel;
};

/**
 * Custom properties for one mode.
 *
 * The brand colour drives `--primary` (buttons, links), `--ring` (focus), and
 * the sidebar's matching tokens. It deliberately does NOT drive `--accent`:
 * that is the subtle hover wash used across the whole interface, and tinting it
 * turns every hover state in the app the brand colour — loud, and impossible to
 * back out of per-component.
 */
function variablesFor(
  brand: string,
  semantic: Record<SemanticToken, string>,
  mode: "light" | "dark",
  foregroundMode: ForegroundMode,
): Record<string, string> {
  /*
    ⚠️ 品牌色的前景**可以**被设置覆盖，语义色的**不可以**。
    这是站主 2026-09-13 划的边界：他要在品牌按钮的配色上做主，但不想顺手把整站的
    对比度规则都接管过去。下面那个循环里的 `contrastForeground` 是刻意保留的。
  */
  const foreground = foregroundFor(brand, foregroundMode);

  const variables: Record<string, string> = {
    "--primary": brand,
    "--primary-foreground": foreground,
    "--ring": brand,
    "--sidebar-primary": brand,
    "--sidebar-primary-foreground": foreground,
    "--sidebar-ring": brand,
  };

  for (const { token } of SEMANTIC_TOKENS) {
    const configured = semantic[token];
    if (!isHexColor(configured)) continue;

    const colour =
      mode === "dark" ? lighten(configured, DARK_MODE_LIGHTEN) : configured;

    variables[`--${token}`] = colour;
    variables[`--${token}-foreground`] = contrastForeground(colour);
  }

  return variables;
}

function block(selector: string, variables: Record<string, string>): string {
  const body = Object.entries(variables)
    .map(([name, value]) => `${name}:${value}`)
    .join(";");

  return `${selector}{${body}}`;
}

/**
 * The stylesheet that overrides `globals.css`.
 *
 * `:root:root` and `.dark.dark` look redundant and are not: both selectors
 * repeat a simple selector to reach specificity 0-2-0, which beats the 0-1-0 of
 * the `:root` and `.dark` blocks in `globals.css`. Relying on source order
 * instead would make this depend on where Next decides to place the tag
 * relative to the stylesheet link — correct today, silently wrong after an
 * upgrade.
 */
export function themeCss(input: ThemeInput): string {
  return (
    block(":root:root", {
      // Not mode-dependent, so it goes in the light block only. Every other
      // radius token is a multiple of this one, so they all follow.
      "--radius": radiusValue(input.radius),
      ...variablesFor(
        input.brandLight,
        input.semantic,
        "light",
        input.foregroundLight,
      ),
    }) +
    block(
      ".dark.dark",
      variablesFor(input.brandDark, input.semantic, "dark", input.foregroundDark),
    )
  );
}

/** Fallback used when the settings cannot be read at all (e.g. no database). */
export const DEFAULT_THEME: ThemeInput = {
  brandLight: DEFAULT_BRAND_PRESET.light,
  brandDark: DEFAULT_BRAND_PRESET.dark,
  foregroundLight: "auto",
  foregroundDark: "auto",
  radius: "medium",
  semantic: Object.fromEntries(
    SEMANTIC_TOKENS.map(({ token, default: colour }) => [token, colour]),
  ) as Record<SemanticToken, string>,
};
