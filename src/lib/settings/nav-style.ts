/**
 * 「尘世」主题的前台导航栏外观 —— 纯数据，与 `nav-layout.ts`、`backdrop.ts` 同一条约束：
 * 零依赖，客户端与服务端组件都能加载。
 *
 * ── 为什么是四个独立颜色，而不是一个「导航栏样式」对象 
 * 「基础背景 / 前景 / hover 背景 / hover 前景」四者各自独立生效：站主可能只换背景色，
 * 也可能只想让 hover 时反色。合成一个对象之后，改其中一项就要把另外三项一起写回，
 * 而「该项没填」与「该项填成空」在 JSONB 里就分不开了。
 *
 * ── 空串 = 跟随主题默认 
 * 四个颜色都允许留空（`constraints.allowEmpty`）。留空不是「黑色」，是不覆盖：
 * 页面继续用主题自身的导航栏底色与前景。如此默认状态就是「与空域一致」，而站主一旦
 * 想自定义，填哪一项就只有哪一项变。
 */

/**
 * 导航栏四个可自定义的颜色位。
 *
 * `key` 是设置键的最后一段；键的完整名字只在 `registry.ts` 里拼一次。此处放短名是为了
 * 让渲染层可以按位遍历，而不是抄四遍几乎相同的代码。
 */
export const NAV_STYLE_SLOTS = [
  {
    id: "background",
    label: "基础背景",
    description: "导航栏常规状态下的底色。留空则跟随主题。",
  },
  {
    id: "foreground",
    label: "前景",
    description: "导航栏文字与图标的颜色。留空则跟随主题。",
  },
  {
    id: "hoverBackground",
    label: "Hover 背景",
    description: "鼠标悬停在导航项上时的底色。留空则跟随主题。",
  },
  {
    id: "hoverForeground",
    label: "Hover 前景",
    description: "鼠标悬停在导航项上时的文字与图标颜色。留空则跟随主题。",
  },
] as const;

export type NavStyleSlot = (typeof NAV_STYLE_SLOTS)[number]["id"];

/** 导航栏背景图透明度（百分数）。100 = 原样。 */
export const NAV_IMAGE_OPACITY_MIN = 0;
export const NAV_IMAGE_OPACITY_MAX = 100;

export type NavStyleSettings = {
  /** `null` = 跟随主题默认。`#rrggbb`（小写）= 覆盖。 */
  background: string | null;
  foreground: string | null;
  hoverBackground: string | null;
  hoverForeground: string | null;
  /** 导航栏里的背景图。`""` = 无。 */
  image: string;
  /** 背景图透明度，0–100。 */
  imageOpacity: number;
};

/** 默认状态 = 四个颜色都留空（跟随主题）、无背景图 —— 与空域一致的默认外观。 */
export const DEFAULT_NAV_STYLE: NavStyleSettings = {
  background: null,
  foreground: null,
  hoverBackground: null,
  hoverForeground: null,
  image: "",
  imageOpacity: 100,
};

/**
 * 导航栏外观要写的 CSS 自定义属性。
 *
 * 只给已设置的颜色写变量：留空的位不写，渲染层的 CSS 因此自然回退到主题默认值
 * 而不是回退到一个假的默认色（写一个具体值就意味着「覆盖了」，该正是留空要表达的
 * 反面）。变量名以 `--site-nav-` 开头，与既有的导航栏 token 分开。
 *
 *  颜色只可能在 `#rrggbb` 形态下被调用方接受（注册表与读取侧各判一次）；该函数
 * 不做校验，调用方必须先验。
 */
export function navStyleCss(style: NavStyleSettings): Record<string, string> {
  const variables: Record<string, string> = {
    "--site-nav-image-opacity": `${style.imageOpacity}%`,
  };

  if (style.background !== null) {
    variables["--site-nav-bg"] = style.background;
  }

  if (style.foreground !== null) {
    variables["--site-nav-fg"] = style.foreground;
  }

  if (style.hoverBackground !== null) {
    variables["--site-nav-hover-bg"] = style.hoverBackground;
  }

  if (style.hoverForeground !== null) {
    variables["--site-nav-hover-fg"] = style.hoverForeground;
  }

  return variables;
}
