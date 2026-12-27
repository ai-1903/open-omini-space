/**
 * 站点外壳（导航栏、页脚、社交链接）的纯数据与默认值。
 *
 * ── 为什么与 zod schema 分开 ────────────────────────────────────────────
 * 这三个设置项的校验在 `lib/validation/` 下，那里 `import { z } from "zod"`。而
 * `lib/settings/registry.ts` 必须保持零依赖：它被三个完全不同的运行环境加载 ——
 * 纯 Node 的 seed 脚本、渲染表单控件的客户端组件、读默认值的服务端页面。把 zod
 * 拖进那条 import 链，就等于把它塞进客户端产物和 seed 脚本。
 *
 * 这正是 `theme.ts` 与 `schema.ts` 已经在用的分工：色板、圆角档位、语义色清单是
 * 纯数据，住在 `theme.ts`；由它们派生的 Zod schema 在 `settings/schema.ts`。这里
 * 照同样的规矩办 —— 纯数据这一半（平台清单、行为清单、默认值、纯函数）归本模块，
 * 加校验的那一半归 `lib/validation/`。
 *
 * 类型手写而不是 `z.infer`，同样是这条分界的结果。两边是否会走散由编译器看着：
 * `parseSocial` / `parseFooter` / `parseNav` 的返回位置都有一次赋值，schema 的产出
 * 必须能赋给这里手写的类型，否则 tsc 直接报错。
 */

/* -------------------------------------------------------------------------- */
/* 社交链接                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 内置平台。
 *
 * `label` 同时是顶栏按钮与页脚图标的无障碍名称（这些图标没有可见文字，`title`
 * 与 `aria-label` 是它们唯一的命名）。`hint` 只用于后台的输入提示。
 */
export const SOCIAL_PLATFORMS = [
  {
    id: "github",
    label: "GitHub",
    hint: "主页地址。格式：https://github.com/yourname",
  },
  {
    id: "x",
    label: "X / Twitter",
    hint: "主页地址。格式：https://x.com/yourname",
  },
  {
    id: "bilibili",
    label: "哔哩哔哩",
    hint: "空间地址。格式：https://space.bilibili.com/123456",
  },
  {
    id: "qq",
    label: "QQ",
    hint: "格式：https://wpa.qq.com/msgrd?v=3&uin=<UIN>，或 mailto: 链接",
  },
  {
    id: "discord",
    label: "Discord",
    hint: "邀请链接。格式：https://discord.gg/xxxxxx",
  },
  {
    id: "email",
    label: "邮箱",
    hint: "邮件地址。格式：mailto:me@example.com",
  },
  {
    id: "custom",
    label: "自定义",
    hint: "没有内置图标的平台。需另行指定图标图片地址。",
  },
] as const;

export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number]["id"];

export const socialPlatformIds = SOCIAL_PLATFORMS.map(
  (platform) => platform.id,
) as [SocialPlatform, ...SocialPlatform[]];

/** 需要用户自己提供图标的那个平台。 */
export const CUSTOM_PLATFORM = "custom" satisfies SocialPlatform;

/** 一份列表最多容纳多少项。编辑器与校验共用这个数。 */
export const MAX_SOCIAL_ENTRIES = 8;

/**
 * 一个社交项。
 *
 * `icon` 是**字符串 + 空串表示没有**，不是可选字段。存进 JSONB 之前会先过一遍
 * `z.json()`，而可选字段解析出来可能带着一个值为 `undefined` 的键 —— 那不是合法
 * JSON，会在写库那一步被拒。空串没有这个问题，往返也干净。
 */
export type SocialEntry = {
  platform: SocialPlatform;
  /** 链接地址。邮箱用 `mailto:`，其余用站内路径或 http(s)。 */
  href: string;
  /** 无障碍名称。留空则回退到平台名。 */
  label: string;
  /** 仅 `custom` 平台使用的图标图片地址；其余平台留空，有内置图标。 */
  icon: string;
};

export type Social = SocialEntry[];

/**
 * 默认社交列表。
 *
 * 就是原先硬编码在顶栏的那个 GitHub 按钮 —— 连同它那个指向官网首页的占位地址
 * 一起搬过来，所以升级不会凭空丢掉一个入口。顶栏默认**不**显示它（见
 * `DEFAULT_NAV.headerSocial`），要显示得去导航栏设置里挑。
 */
export const DEFAULT_SOCIAL: Social = [
  { platform: "github", href: "https://github.com", label: "", icon: "" },
];

/* -------------------------------------------------------------------------- */
/* 页脚                                                                        */
/* -------------------------------------------------------------------------- */

export type FooterLink = { label: string; href: string };

/**
 * 页脚的显示模式。
 *
 *   compact    精简。一行版权、一行自定义区域，就是这一页现在长的那样。
 *   expanded   「更多空间」。左侧描述、右侧三列自定义链接、底下一行操作区与备案区。
 *
 * ⚠️ 两者**都**渲染 `legal` —— 备案区不是 expanded 独有的。差别只在它出现在哪一行。
 */
export type FooterMode = "compact" | "expanded";

/** 「更多空间」模式里的一列自定义链接。 */
export type FooterColumn = {
  /** 列标题。允许留空 —— 那就是一组没有小标题的链接。 */
  title: string;
  links: FooterLink[];
};

/**
 * 备案 / 自定义区域里的一条。
 *
 * ⚠️ **这一块不是「只能填备案号」**：它是页脚右下角那个自由区域，填备案号只是它最
 * 常见的用法。所以字段名是 `text` 而不是 `icp`。
 */
export type FooterLegalItem = {
  text: string;
  /** 地址。允许留空 —— 备案号通常不带链接。 */
  href: string;
  /** 图标（媒体地址，走媒体库）。允许留空。 */
  iconUrl: string;
};

/** 备案区最多几条。 */
export const FOOTER_LEGAL_MAX = 3;

/**
 * 显示模式的可选项。
 *
 * 它是**纯数据**，与设置注册表里那种 `SelectOption` 形状一致（`value` 加 `label`），
 * 所以后台那个单选控件能直接吃它 —— 放在这里而不是编辑器里，是为了让「有哪两种模式」
 * 只有一个出处。
 */
export const FOOTER_MODE_OPTIONS: readonly {
  value: FooterMode;
  label: string;
}[] = [
  { value: "compact", label: "精简" },
  { value: "expanded", label: "更多空间" },
];

/** 「更多空间」最多几列。 */
export const FOOTER_COLUMNS_MAX = 3;

export type Footer = {
  /** 是否显示站点图标与名称。 */
  showTitle: boolean;
  /** 站名下方的一句话，允许留空。 */
  description: string;
  /** 版权文案，支持 `{year}` 与 `{site_name}`。 */
  copyright: string;
  links: FooterLink[];
  /** 显示模式。 */
  mode: FooterMode;
  /** 「更多空间」那三列。精简模式下不渲染。 */
  columns: FooterColumn[];
  /**
   * 备案 / 自定义区域。两种模式都显示，最多 `FOOTER_LEGAL_MAX` 条。
   *
   * ⚠️ 它**取代了**原先那个 `site.footerNote` 设置项（一行纯文本，默认写着
   * 「Next.js · Base UI · Postgres」）。换掉的理由是那一行要能带链接与图标，
   * 而一行纯文本表达不了。**没有写数据迁移** —— 管理员 2026-09-18 明确当前没有
   * 运行中的老站点，直接取代即可。
   */
  legal: FooterLegalItem[];
};

export const DEFAULT_FOOTER: Footer = {
  showTitle: true,
  description: "",
  copyright: "© {year} {site_name}",
  /**
   * 默认带一个「友情链接」入口（站主 2026-09-17 定）。
   *
   * 页脚原先默认的是「管理后台」。换成友情链接是因为页脚是**给读者看的地方**，
   * 而后台入口对读者没有意义 —— 站主自己知道地址。后台入口仍然可以在这里加回来，
   * 它只是一条普通的可编辑链接。
   *
   * ⚠️ `/links` 是**槽位驱动的地址**（见 `DEFAULT_NAV_LINKS` 里那段说明），
   * 站主可以改它；改了这里要跟着改一次。
   */
  links: [{ label: "友情链接", href: "/links" }],
  /**
   * 默认是精简 —— 它是这一页原本的样子，而「更多空间」是站主主动选的一种排布。
   * 默认值选「改动最小的那个」，这样一次升级不会让所有站点的页脚忽然变样。
   */
  mode: "compact",
  /** 默认没有列 —— 空的「更多空间」比一个摆着三列空标题的页脚好看。 */
  columns: [],
  /**
   * 默认给一条备案示例（管理员 2026-09-18 点名的那句）。
   *
   * 📌 它是**示例文案**：那串 0 是要站主自己去改的占位，不是真备案号。
   * 与它取代的那句「Next.js · Base UI · Postgres」一样，属于「先摆一个说得通的
   * 默认值，而不是留空」。
   */
  legal: [{ text: "京 ICP 备 00000000 号", href: "", iconUrl: "" }],
};

/**
 * 版权文案里可以用的模板变量。
 *
 * 只有这两个，且都是**服务端**展开的 —— 展开结果作为文本节点交给 React，会被自动
 * 转义。不引入通用模板引擎：那需要一个表达式求值器，而没有表达式的模板恰恰是这里
 * 不会出 XSS 的原因。
 */
export const FOOTER_TOKENS = ["{year}", "{site_name}"] as const;

/** 把 `{year}` 与 `{site_name}` 替换成实际值。 */
export function expandFooterText(
  text: string,
  values: { year: number; siteName: string },
): string {
  return text
    .replace(/\{year\}/g, String(values.year))
    .replace(/\{site_name\}/g, values.siteName);
}

/* -------------------------------------------------------------------------- */
/* 导航栏                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 滚动行为。
 *
 * `id` 会写进配置并被渲染层用来选实现，因此改名等于破坏已有数据；`label` 与
 * `description` 只用于后台的选择界面。
 *
 * 只有 `auto-hide` 需要客户端脚本（要判断滚动方向）；其余三种都是纯 className
 * 差异。
 */
export const NAV_BEHAVIORS = [
  {
    id: "sticky",
    label: "吸顶",
    description: "始终固定于页面顶部。",
  },
  {
    id: "auto-hide",
    label: "自动隐藏",
    description: "向下滚动时收起，向上滚动时重新出现。",
  },
  {
    id: "floating",
    label: "悬浮",
    description: "浮于内容之上，四周留出空隙。",
  },
  {
    id: "static",
    label: "静态",
    description: "随页面一同滚动。",
  },
] as const;

export type NavBehavior = (typeof NAV_BEHAVIORS)[number]["id"];

export const navBehaviorIds = NAV_BEHAVIORS.map(
  (behavior) => behavior.id,
) as [NavBehavior, ...NavBehavior[]];

export type NavLink = { label: string; href: string };

/**
 * 默认导航链接。
 *
 * 与原先硬编码在 `site-header.tsx` 里的那三个一致。「相册」与「关于」是首页内的
 * 锚点，写成 `/#…` 而不是 `#…`：顶栏现在也出现在 `/posts` 与文章页上，裸锚点从
 * 那些页面点过去不会有任何反应。
 */
export const DEFAULT_NAV_LINKS: NavLink[] = [
  { label: "文章", href: "/posts" },
  /*
    ⚠️ 指向**真实的页面** `/gallery`，不是首页那个 `#gallery` 锚点（站主 2026-09-12）。

    首页上那一段仍然在（它显示最新的七张），但它是**入口的预览**，不是相册本身 ——
    相册现在是独立的一页，有自己的瀑布流与灯箱。菜单栏指向锚点的话，访客点进去
    看到的是首页上那一小段，然后就到头了。
  */
  { label: "相册", href: "/gallery" },
  { label: "瞬息", href: "/trice" },
  { label: "随笔", href: "/essays" },
  /*
    ⚠️ `/says` 与下面的 `/links` 不是固定路由 —— 它们是**槽位驱动的地址**
    （见 `lib/site-paths.ts` 的 `defaultPath`），站主可以在后台改。

    而导航项的 `href` 是**原样渲染**的（三个渲染处都不做解析），所以这里写的是
    **出厂时的默认地址**。站主改了那两个地址之后，这两条导航要跟着改一次。
    这是刻意的：让地址可配置，同时不让菜单栏替站主猜他在用哪个。
  */
  { label: "一言", href: "/says" },
];

export type Nav = {
  behavior: NavBehavior;
  links: NavLink[];
  /**
   * 顶栏右侧显示哪一个社交项，`null` 表示不显示。
   *
   * 存的是 `appearance.social` 里的 platform。那边有「同平台不重复」的约束，所以
   * 这个键能唯一指回一项 —— 不需要生成 id。默认 `null`：原先那个按钮是硬编码的，
   * 迁移之后不再默认占着顶栏，要用得自己去挑。
   *
   * 刻意**不**校验被引用的平台是否真的存在（那需要把两份配置一起读进来），渲染时
   * 找不到就当作不显示。一个悬空引用退化成「没配」，比让整份导航配置校验失败要好。
   */
  headerSocial: SocialPlatform | null;
};

export const DEFAULT_NAV: Nav = {
  behavior: "sticky",
  links: DEFAULT_NAV_LINKS,
  headerSocial: null,
};

/* -------------------------------------------------------------------------- */
/* 站点图标                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 两套配色。
 *
 * favicon 可以按 `prefers-color-scheme` 分成两份交给浏览器自己挑（`<link rel="icon"
 * media="…">`），导航栏与页脚则是我们自己按 `.dark` 类名选 —— 但两者要用户在同一个
 * 界面上传，所以归成同两套而不是各说各的。
 *
 * `id` 会写进配置，改名等于破坏已有数据。
 */
export const ICON_SCHEMES = [
  {
    id: "light",
    label: "浅色模式",
    hint: "浅色主题下使用。深色主题未单独配置时，亦使用此图。",
  },
  {
    id: "dark",
    label: "深色模式",
    hint: "深色主题下使用，取值通常为正片叠底版本。全部留空时，与浅色模式一致。",
  },
] as const;

export type IconScheme = (typeof ICON_SCHEMES)[number]["id"];

export const iconSchemeIds = ICON_SCHEMES.map((scheme) => scheme.id) as [
  IconScheme,
  ...IconScheme[],
];

/**
 * 图标出现的三个位置。
 *
 * 「浏览器标签页」与另外两个不是一回事 —— 它交给 `metadata.icons`，由 Next 渲染成
 * `<link>` 标签；另两个是我们自己在页头页脚里放 `<img>`。放在同一张表里，是因为它们
 * 对用户来说是同一件事的三处，分开成两个界面只会让人找不到。
 */
export const ICON_SLOTS = [
  {
    id: "favicon",
    label: "浏览器标签页",
    hint: "正方形，256×256 以上。浅色版本同时用作 iOS 主屏幕图标。",
  },
  {
    id: "header",
    label: "导航栏",
    hint: "呈现于站名左侧。正方形，约 24×24。",
  },
  {
    id: "footer",
    label: "页脚",
    hint: "呈现于页脚站名左侧。样式与导航栏一致，尺寸略小。",
  },
] as const;

export type IconSlot = (typeof ICON_SLOTS)[number]["id"];

export const iconSlotIds = ICON_SLOTS.map((slot) => slot.id) as [
  IconSlot,
  ...IconSlot[],
];

/** 一个配色下的三个位置。空串表示该位置没有图标 —— 理由同 `SocialEntry.icon`。 */
export type SiteIconSet = Record<IconSlot, string>;

export type SiteIcons = {
  light: SiteIconSet;
  dark: SiteIconSet;
  /**
   * 深色模式直接沿用浅色那一套。
   *
   * 打开之后 `dark` 里存的值**不会**被清掉，只是不再被读取 —— 关掉开关就等于原样
   * 恢复。这一点是刻意的：如果同步时把深色清空，那这个开关会变成一个不可逆的删除
   * 操作，而界面上它的措辞（「同步」）并不承诺任何东西会被删掉。
   */
  darkFollowsLight: boolean;
};

/**
 * 默认全空。
 *
 * 这不是「还没配」，而是一个明确的选择：页头页脚原先那个用 CSS 画出来的小方块标记
 * 一直被当作占位符，现在它成了**回退**。全新安装的站点因此看起来和升级前一模一样，
 * 而想要真图标的站主知道该去哪儿放。
 */
export const DEFAULT_SITE_ICONS: SiteIcons = {
  light: { favicon: "", header: "", footer: "" },
  dark: { favicon: "", header: "", footer: "" },
  /*
    默认关闭。

    打开它意味着「我只有一套图标」，那是一个需要用户自己声明的决定 —— 默认打开的话，
    深色那几个上传位会在第一次进入这个页面时就被藏起来，而它们上一轮才刚被建出来。
    默认关闭则保持两个配色都可编辑，开关是一个主动的简化动作。
  */
  darkFollowsLight: false,
};

/**
 * 某个位置实际要用的两张图，已经算过同步开关与两个方向的回退。
 *
 * 三件事收在这一处，因为有三张嘴要问同一个问题（根布局的 favicon、页头、页脚），
 * 而它们在「深色没配怎么办」上必须给出同一个答案。
 *
 *   1. **同步打开时深色就是浅色。** 没有别的解释 —— 这也是编辑器把深色那几个输入框
 *      藏起来的原因：它没有第二种可能的结果。
 *   2. **深色没配则回退浅色。** 只传了一张图的站主，在深色主题下该看到那张图，而不是
 *      看到一个因为「深色没配」而消失的图标。
 *   3. **反过来也补一次。** 只配了深色那一张时，浅色模式也该看到它 —— 两个方向都
 *      留下空白的唯一理由是两套都没有。
 */
export function iconSources(
  icons: SiteIcons,
  slot: IconSlot,
): { light: string; dark: string } {
  const light = icons.light[slot];
  const dark = icons.darkFollowsLight ? light : icons.dark[slot] || light;

  return { light: light || dark, dark: dark || light };
}

/* -------------------------------------------------------------------------- */
/* 展示辅助                                                                    */
/* -------------------------------------------------------------------------- */

/** 取某个平台的中文名。 */
export function platformLabel(platform: SocialPlatform): string {
  return (
    SOCIAL_PLATFORMS.find((candidate) => candidate.id === platform)?.label ??
    platform
  );
}

/** 某个社交项在界面上的名字：自己填的优先，否则用平台名。 */
export function socialEntryLabel(entry: SocialEntry): string {
  return entry.label.trim() !== "" ? entry.label : platformLabel(entry.platform);
}

/** 取某种滚动行为的元数据，用于后台的说明文字。 */
export function navBehaviorMeta(id: NavBehavior) {
  return NAV_BEHAVIORS.find((behavior) => behavior.id === id);
}

/**
 * 按平台取一项。
 *
 * 顶栏那个「挑一个显示」的引用就靠它解析。找不到返回 `null` —— 引用可能悬空
 * （社交列表被改过），那种情况退化成「不显示」而不是崩掉。
 */
export function findSocial(
  social: Social,
  platform: SocialPlatform | null,
): SocialEntry | null {
  if (!platform) return null;
  return social.find((entry) => entry.platform === platform) ?? null;
}
