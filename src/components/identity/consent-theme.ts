/**
 * 授权页的三套主题。
 *
 * 为什么要单独一份 token，而不是把类名写进组件：
 *
 * 主题要求的是结构差别，不是换颜色。卡片形状、层级、按钮样式、字号节奏、留白五项
 * 里，前三项换了 DOM 的结构，因此组件要按主题走不同的分支。
 *
 * 把「哪个主题对应哪种结构」收在本文件，是为了让判据也能读到同一份事实：探针断言
 * 三套主题的结构取值两两不同，而组件按同一份取值渲染。两处各写一遍的话，改了一处
 * 不会报错，只会让界面与断言各说各话。
 *
 * 本文件不 import 任何服务端模块，因此客户端组件与 tsx 脚本都能读。
 */

/** 三套主题。取值与设置项 `identity.appearance.theme` 的可选项一一对应。 */
export const CONSENT_THEMES = [
  {
    id: "modern",
    label: "现代简约",
    description: "平台式居中卡片，扁平、留白均匀。",
  },
  {
    id: "classic",
    label: "经典",
    description: "直角卡片与横条表头，信息密集、层级靠线框。",
  },
  {
    id: "anime",
    label: "二次元",
    description: "大圆角与圆形徽记，胶囊按钮，留白宽松。",
  },
] as const;

export type ConsentTheme = (typeof CONSENT_THEMES)[number]["id"];

/** 校验用：把 URL 或数据库里的字符串收窄成主题 id。 */
export const consentThemeIds = CONSENT_THEMES.map((theme) => theme.id) as [
  ConsentTheme,
  ...ConsentTheme[],
];

export const DEFAULT_CONSENT_THEME: ConsentTheme = "modern";

export function isConsentTheme(value: unknown): value is ConsentTheme {
  return (
    typeof value === "string" &&
    (consentThemeIds as readonly string[]).includes(value)
  );
}

/**
 * 强调色只接受 `#rgb` 与 `#rrggbb`。
 *
 * 取值最终会进内联 `style`，而能拼进样式表的东西比能拼进文本的东西危险，因此按
 * 不可信输入处理：认不出来就当没配，回落到主题色。
 */
export function safeAccentColor(value: unknown): string | undefined {
  return typeof value === "string" &&
    /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)
    ? value
    : undefined;
}

/**
 * 图片地址只接受站内路径与 http(s)。
 *
 * 取值会进 `img` 的 `src`。半截字符串塞进去只会产生一条控制台 404，因此认不出来
 * 就当没配。
 */
export function safeImageSrc(value: unknown): string | undefined {
  return typeof value === "string" &&
    (value.startsWith("/") || /^https?:\/\//i.test(value))
    ? value
    : undefined;
}

/**
 * 授权页外观涉及的设置键。
 *
 * 与 resolveConsentAppearance() 放在一起：键名与收窄规则同源，两个页面都不写
 * 字面量。此前键名散在各页，改一处不会报错，症状是某一项设置静默失效。
 */
export const CONSENT_APPEARANCE_KEYS = [
  "identity.appearance.theme",
  "identity.appearance.layout",
  "identity.appearance.showBranding",
  "identity.appearance.accentColor",
  "identity.appearance.backgroundImage",
  "identity.appearance.footerNote",
  "identity.branding.logoUrl",
] as const;

/** 授权页外观的取值来源：一次批量读回来的设置。 */
export type ConsentAppearanceValues = ReadonlyMap<string, unknown>;

export type ConsentAppearance = {
  theme: ConsentTheme;
  layout: "centered" | "split";
  showBranding: boolean;
  accentColor?: string;
  footerNote?: string;
  backgroundImage?: string;
  logoUrl?: string;
};

/**
 * 把设置值收窄成授权页要的形状。
 *
 * 真同意页与预览页共用本函数，因此两条链的收窄规则只有一处。此前真页把 logoUrl
 * 原样传进 img，而预览页过了 safeImageSrc —— 同一件事两种说法，漏掉的一侧
 * 正是陌生 logo 进 img src 的入口。
 */
export function resolveConsentAppearance(
  values: ConsentAppearanceValues,
): ConsentAppearance {
  const theme = values.get("identity.appearance.theme");
  const footer = values.get("identity.appearance.footerNote");

  return {
    theme: isConsentTheme(theme) ? theme : DEFAULT_CONSENT_THEME,
    layout:
      values.get("identity.appearance.layout") === "split"
        ? "split"
        : "centered",
    showBranding: values.get("identity.appearance.showBranding") !== false,
    accentColor: safeAccentColor(
      values.get("identity.appearance.accentColor"),
    ),
    footerNote:
      typeof footer === "string" && footer.trim() !== "" ? footer : undefined,
    backgroundImage: safeImageSrc(
      values.get("identity.appearance.backgroundImage"),
    ),
    logoUrl: safeImageSrc(values.get("identity.branding.logoUrl")),
  };
}

/** 外链背景图。遮罩取自动，与登录屏的图片背景同一套处理。 */
export type ConsentImageBackground = {
  type: "image";
  src: string;
  mask: { mode: "auto" };
  blur: number;
  saturation: number;
};

export function consentBackground(
  image?: string,
): ConsentImageBackground | null {
  return image === undefined
    ? null
    : {
        type: "image",
        src: image,
        mask: { mode: "auto" },
        blur: 0,
        saturation: 100,
      };
}

/**
 * 品牌区结构。三项的 DOM 不同，不是同一段结构换类名。
 *
 * - `column` 竖排品牌块；分栏布局时整块移到左列。
 * - `bar` 横条表头，图标与名字同一行，占满卡片宽度。
 * - `hero` 大徽记，圆形图标压在一层渐变底上，名字在下方。
 */
export type ConsentBrandLayout = "column" | "bar" | "hero";

/** scope 列表结构。 */
export type ConsentScopeLayout = "cards" | "rows" | "chips";

export type ConsentThemeTokens = {
  /** 卡片外形：圆角、描边、阴影。 */
  card: string;
  /** 品牌区结构。 */
  brandLayout: ConsentBrandLayout;
  /** scope 列表结构。 */
  scopeLayout: ConsentScopeLayout;
  /** 按钮外形。 */
  button: string;
  /** 标题字号与字重。 */
  heading: string;
  /** 内容区内边距。 */
  spacing: string;
};

/**
 * 主题到 token。
 *
 * 判据：三套主题的 `brandLayout`、`scopeLayout`、`button` 三组取值两两不同 ——
 * 只改颜色或字号的主题不满足「结构性不同」该条要求。
 */
export function consentThemeTokens(theme: ConsentTheme): ConsentThemeTokens {
  switch (theme) {
    case "classic":
      return {
        card: "rounded-md border-2 border-border shadow-none",
        brandLayout: "bar",
        scopeLayout: "rows",
        button: "rounded-md",
        heading: "text-base font-bold",
        spacing: "px-5 py-6",
      };
    case "anime":
      return {
        card:
          "rounded-[28px] border-2 border-[color:var(--consent-accent,var(--primary))]/30 shadow-xl",
        brandLayout: "hero",
        scopeLayout: "chips",
        button: "rounded-full",
        heading: "text-xl font-extrabold tracking-wide",
        spacing: "px-8 py-10",
      };
    case "modern":
    default:
      return {
        card: "rounded-2xl border border-border/70 shadow-sm",
        brandLayout: "column",
        scopeLayout: "cards",
        button: "rounded-lg",
        heading: "text-lg font-semibold tracking-tight",
        spacing: "px-6 py-8",
      };
  }
}
