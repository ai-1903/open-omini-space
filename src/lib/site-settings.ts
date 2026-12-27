import "server-only";

import { DEFAULT_HOMEPAGE, HOMEPAGE_KEY } from "@/lib/settings/homepage";
import { parseHomepage } from "@/lib/validation/homepage";

import { cache } from "react";

import {
  DEFAULT_FOOTER,
  DEFAULT_NAV,
  DEFAULT_SITE_ICONS,
  DEFAULT_SOCIAL,
  type Footer,
  type Nav,
  type SiteIcons,
  type Social,
} from "@/lib/settings/chrome";
import {
  coverPlaceholderModeValue,
  coverPresetValues,
  type CoverPlaceholderMode,
} from "@/lib/settings/covers";
import { DEFAULT_HERO, type Hero } from "@/lib/settings/hero";
import { DEFAULT_HOME_MODULES, type HomeModule } from "@/lib/settings/home-modules";
import { DEFAULT_PROFILE, type SiteProfile } from "@/lib/settings/profile";
import { publicKeys } from "@/lib/settings/registry";
import { getPublicSettings } from "@/lib/services/settings";
import { site } from "@/lib/site";
import { resolveTimeZone, type TimeContext } from "@/lib/time";
import { parseBackground, type Background } from "@/lib/validation/background";
import { parseFooter } from "@/lib/validation/footer";
import { parseHero } from "@/lib/validation/hero";
import { parseHomeModules } from "@/lib/validation/home-modules";
import { parseNav } from "@/lib/validation/nav";
import { parseProfile } from "@/lib/validation/profile";
import { parseSiteIcons } from "@/lib/validation/site-icons";
import { parseSocial } from "@/lib/validation/social";

/**
 * Reads the public site settings the pages render.
 *
 * Values are validated on the way out as well as on the way in — a row could
 * have been written before a schema tightened, or edited directly in the
 * database. Anything that fails validation falls back to the constant in
 * `lib/site.ts`, so a bad value degrades the page instead of breaking it.
 */

/**
 * Every public key, derived from the registry.
 *
 * This used to be a hand-maintained list, which meant adding a setting meant
 * remembering to add it here too — and forgetting failed silently, with the
 * page just rendering its fallback forever.
 */
const PUBLIC_KEYS = publicKeys();

/** The background key is read on its own; see `getBackground`. */
const BACKGROUND_KEY = "appearance.background";

export type SiteConfig = {
  title: string;
  tagline: string;
  description: string;
  postsPerPage: number;
  showExcerpts: boolean;
  /** 文章页的封面是在最上方，还是在标题与提示之下、正文之前。 */
  coverOnTop: boolean;
  /** 站点对外的完整地址，用作 `metadataBase` 与规范链接的前缀。 */
  url: string;
  /** 写进 `<html lang>` 的值。 */
  language: string;
  /** 逗号分隔的关键词。空串表示不输出。 */
  keywords: string;
  /** 社交预览图地址。空串表示没有，此时退化成只有文字的卡片。 */
  shareImage: string;
  /** 社交预览卡片样式。 */
  cardType: "summary" | "summary_large_image";
  /** 是否允许搜索引擎收录。false 时每页输出 noindex。 */
  indexable: boolean;
  /**
   * 站点时区，**已经解析过**：留空或填了非法值时这里是服务器时区。
   *
   * 存的是解析结果而不是原始设置值，是为了让每一个使用者都不必再判断一次「空的
   * 话该用哪个」—— 那种判断写第二遍就会有一处漏掉，而漏掉的表现是某个角落按 UTC
   * 显示、别处按站点时区，正是这次要消灭的东西。
   */
  timeZone: string;
  /** 时间的写法用 12 小时制。 */
  hour12: boolean;
  /** 前台在时刻后附上对应的 UTC 时间。 */
  showUtc: boolean;
  /** 前台文章列表：发布不足 `RELATIVE_DATE_DAYS` 天时显示相对时间。 */
  relativeDates: boolean;
  /** 前台文章列表：给新文章加「新」徽标。 */
  newBadge: boolean;
  /** 列表页标题上方的短标签。**空串是一个合法值**，表示不要这个眉标。 */
  listEyebrow: string;
  /** 列表页的标题，同时用作浏览器标签页标题。 */
  listTitle: string;
  /** 列表页没有已发布文章时的文案。 */
  listEmptyText: string;
  /** 空列表文案下方那个链接的文字。 */
  listEmptyLink: string;
  /** 列表页标题下方那段话。空串表示不要它。 */
  listDescription: string;
  /** 「新」徽标排在时间之后（true）还是之前。 */
  newBadgeTrailing: boolean;
  /**
   * 瞬息的时间流（`/trice`）。
   *
   * 与文章列表那几项并排而不是另起一个类型：它们是同一类东西（一个内容流的呈现
   * 参数），消费它们的方式也一样（页面在服务端读一次）。分开放只会让
   * `getSiteConfig` 多出一次返回，而调用方要 import 两个东西。
   */
  tricePerPage: number;
  /** 瞬息页标题上方的短标签。空串是合法值，表示不要它。 */
  triceEyebrow: string;
  /** 瞬息页的标题，同时用作浏览器标签页标题。 */
  triceTitle: string;
  /** 瞬息页标题下方那段话。空串表示不要它。 */
  triceDescription: string;
  /** 一条已发布的瞬息都没有时的文案。 */
  triceEmptyText: string;
  /**
   * 随笔（`/essays`）。
   *
   * 与上面瞬息那几项并列的理由相同：同一个内容流的呈现参数，消费它们的方式也一样
   *（页面在服务端读一次）。
   */
  essayPerPage: number;
  /** 随笔页标题上方的短标签。空串是合法值，表示不要它。 */
  essayEyebrow: string;
  /** 随笔页的标题，同时用作浏览器标签页标题。 */
  essayTitle: string;
  /** 随笔页标题下方那段话。空串表示不要它。 */
  essayDescription: string;
  /** 一条已发布的随笔都没有时的文案。 */
  essayEmptyText: string;
  /** 随笔详情页要不要显示心情。 */
  essayShowMood: boolean;
  /** 同上，天气。 */
  essayShowWeather: boolean;
  /** 同上，书签。 */
  essayShowBookmark: boolean;
  /** 随笔的条目与详情页要不要显示它所属的专题。 */
  essayShowTopics: boolean;
  /** 文章没有封面时，列表左侧呈现什么。 */
  coverPlaceholderMode: CoverPlaceholderMode;
  /** 「使用预设图」时从中取一张。已收敛：只含非空字符串，且不超过上限。 */
  coverPresets: string[];
};

/** 社交预览卡片样式，schema 里那份选项的运行时副本。 */
const CARD_TYPES = ["summary", "summary_large_image"] as const;

/**
 * 一个 BCP 47 形状的语言标签。
 *
 * 不做完整性校验（那需要一整张语言子标签表），只保证它是一串「字母，后面跟着若干
 * `-` 分隔的小段」—— 足以挡住把一个任意字符串塞进 `lang` 属性的情况。React 会转义
 * 属性值，所以这不是 XSS 面，纯粹是不想让一个坏值静默生效。
 */
const LANGUAGE_PATTERN = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

/**
 * Falls back to the static defaults whenever a value is unusable.
 *
 * Wrapped in React's `cache()` because the header, the footer, and the page
 * each call this independently within a single request — without it that is
 * three identical queries. This is per-request deduplication only; it does not
 * outlive the request, so it cannot go stale.
 */
export const getSiteConfig = cache(async (): Promise<SiteConfig> => {
  let values: Record<string, unknown>;

  try {
    values = await getPublicSettings(PUBLIC_KEYS);
  } catch {
    /*
     * Degrade rather than throw, on the same principle as `lib/appearance.ts`:
     * this feeds the header and the footer, which are chrome. Chrome should
     * render with defaults when the database cannot be reached — most visibly
     * on the `/_not-found` page, which Next prerenders at build time on a
     * machine that has no database at all.
     *
     * Content is a different matter and still fails loudly. A page whose own
     * articles cannot be read should error; a page that renders its chrome with
     * a default site name has not lost anything.
     */
    values = {};
  }

  const str = (key: string, fallback: string): string => {
    const value = values[key];
    return typeof value === "string" && value.trim() !== "" ? value : fallback;
  };

  /**
   * 一个**允许为空**的字符串设置。
   *
   * 与 `str` 只差一点，但那一点很关键：`str` 把空串当成「没填」并回退到默认值，于是
   * 站主清空「列表眉标」之后，前台会重新显示出「写作」—— 一个删不掉的字段。对这类
   * 「不想要它就留空」的文案，空串本身就是那个明确的选择。
   *
   * 与 `optionalImage` 是同一条思路（那个函数的注释写着「空串是**合法值**」），只是
   * 这里存的是纯文本，不需要地址校验。
   */
  const optionalStr = (key: string, fallback: string): string => {
    const value = values[key];
    return typeof value === "string" ? value : fallback;
  };

  const num = (key: string, fallback: number): number => {
    const value = values[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return Math.floor(value);
    }
    return fallback;
  };

  const bool = (key: string, fallback: boolean): boolean =>
    typeof values[key] === "boolean" ? (values[key] as boolean) : fallback;

  /**
   * 一个必须是绝对 http(s) 地址的值。
   *
   * 这里**必须**挡一道，因为 `site.url` 直接喂给 `metadataBase`，而 Next 拿到一个
   * 解析不了的地址会抛错 —— 一个填错的设置项不该让整个站点无法构建。校验用 `URL`
   * 而不是只有正则：正则漏掉的情况（空格、非法端口）由它兜住。
   */
  const absoluteUrl = (key: string, fallback: string): string => {
    const value = values[key];
    if (typeof value !== "string") return fallback;

    const trimmed = value.trim();
    if (!/^https?:\/\//i.test(trimmed)) return fallback;

    try {
      new URL(trimmed);
      return trimmed;
    } catch {
      return fallback;
    }
  };

  /**
   * 一个图片地址：空串是**合法值**，表示明确地「没有这张图」。
   *
   * 与 `str` 的区别就在这儿 —— `str` 把空串当成缺省，会回退到站点常量里的默认值；
   * 而「分享预览图」根本没有一个可以回退的默认图，空串就是它的正常状态。
   */
  const optionalImage = (key: string): string => {
    const value = values[key];
    if (typeof value !== "string") return "";

    const trimmed = value.trim();
    if (trimmed === "") return "";

    // 只可能进 `<meta property="og:image">`，不会被执行，但仍不该让一个
    // `javascript:` 出现在那里。
    return trimmed.startsWith("/") || /^https?:\/\//i.test(trimmed)
      ? trimmed
      : "";
  };

  const cardType = (): SiteConfig["cardType"] => {
    const value = values["seo.cardType"];
    return typeof value === "string" &&
      (CARD_TYPES as readonly string[]).includes(value)
      ? (value as SiteConfig["cardType"])
      : "summary_large_image";
  };

  const language = (): string => {
    const value = values["site.language"];
    return typeof value === "string" && LANGUAGE_PATTERN.test(value.trim())
      ? value.trim()
      : "zh-CN";
  };

  return {
    title: str("site.title", site.name),
    tagline: str("site.tagline", "Building things, mostly on the web."),
    description: str("site.description", site.description),
    postsPerPage: Math.min(num("posts.perPage", 10), 50),
    showExcerpts: bool("posts.showExcerpts", true),
    coverOnTop: bool("posts.coverOnTop", false),
    // 回退到 `lib/site.ts` 那个常量，它本来就是为本地开发准备的地址。
    url: absoluteUrl("site.url", site.url),
    language: language(),
    keywords: str("site.keywords", ""),
    shareImage: optionalImage("seo.shareImage"),
    cardType: cardType(),
    indexable: bool("seo.indexable", true),
    /*
      留空是这个设置的正常状态（「跟随服务器时区」），`resolveTimeZone` 把它收成
      服务器时区。非法值走同一条路，理由见那个函数：库里可能存着旧版本写坏的字符串，
      而一个坏值不该让整站的时间显示全崩。
    */
    timeZone: resolveTimeZone(values["site.timezone"]),
    hour12: bool("site.hour12", false),
    showUtc: bool("site.showUtc", false),
    relativeDates: bool("posts.relativeDates", true),
    newBadge: bool("posts.newBadge", false),
    // 眉标用 `optionalStr`：清空它是一个明确的选择，不该回退成默认的「写作」。
    listEyebrow: optionalStr("posts.listEyebrow", "写作"),
    listTitle: str("posts.listTitle", "文章"),
    listEmptyText: optionalStr("posts.listEmptyText", "还没有已发布的文章。"),
    listEmptyLink: str("posts.listEmptyLink", "打开管理面板"),
    /*
      用 `optionalStr`：清空它是一个明确的选择（不要那段话），而 `str` 会把空串当成
      缺省并回退到默认值 —— 于是站主永远删不掉它。与「列表眉标」同一条理由。
    */
    listDescription: optionalStr(
      "posts.listDescription",
      "A personal corner of the internet — notes, pictures, and the occasional experiment.",
    ),
    newBadgeTrailing: bool("posts.newBadgeTrailing", true),
    tricePerPage: Math.min(num("trice.perPage", 20), 50),
    /*
      `optionalStr` 还是 `str`，判据是**「留空」在这句话上有没有意义**：

        眉标、页面说明   留空 = 「不要这一段」      → `optionalStr`
        空列表文案       留空 = 「什么都别说」      → `optionalStr`
        页面标题         留空 = 「忘填了」          → `str`（回退到「瞬息」）

      一页不能没有标题（`<h1>` 空着、标签页也没有名字），所以那一个是回退而不是留空。
      其余三个用 `str` 的话，站主清空之后那句话会自己长回来 —— 一个删不掉的字段。
    */
    triceEyebrow: optionalStr("trice.eyebrow", ""),
    triceTitle: str("trice.title", "瞬息"),
    triceDescription: optionalStr("trice.description", ""),
    triceEmptyText: optionalStr("trice.emptyText", "还没有公开的瞬息。"),
    /*
      随笔。读法与上面瞬息那几项完全一样：标题用 `str`（一页不能没有标题，所以
      回退而不是留空），另外三个文案用 `optionalStr`（空串是站主明确的选择，
      用 `str` 的话清空之后那句话会自己长回来）。

      页数那个 `Math.min` 与瞬息同一条：约束里的上限是给界面用的，读取这一侧不
      假定值一定合规 —— 一个被手改过的设置不该让页面渲染出五千条。
    */
    essayPerPage: Math.min(num("essay.perPage", 10), 50),
    essayEyebrow: optionalStr("essay.eyebrow", ""),
    essayTitle: str("essay.title", "随笔"),
    essayDescription: optionalStr("essay.description", ""),
    essayEmptyText: optionalStr("essay.emptyText", "还没有公开的随笔。"),
    /*
      四个开关默认都是 true —— 与它们出现之前的行为一致：那三样元数据此前是
      「有值就渲染」，专题也一直显示着。默认关掉会让升级之后前台的随笔页面
      悄悄变样，而站主并没有改过任何设置。
    */
    essayShowMood: bool("essay.showMood", true),
    essayShowWeather: bool("essay.showWeather", true),
    essayShowBookmark: bool("essay.showBookmark", true),
    essayShowTopics: bool("essay.showTopics", true),
    coverPlaceholderMode: coverPlaceholderModeValue(
      values["posts.coverPlaceholderMode"],
    ),
    coverPresets: coverPresetValues(values["posts.coverPresets"]),
  };
});

/**
 * 格式化时间所需的那一份上下文。
 *
 * ── 为什么从 `getSiteConfig` 映射而不是自己读一次库 ────────────────────
 * `getSiteConfig` 本来就一次性读走全部公开设置（`PUBLIC_KEYS` 由注册表派生），这几个
 * 键都在里面。从它映射等于零额外查询；自己再读一次则是同一批行读两遍，还会多出一个
 * 「两处对同一个键的解释不一样」的机会。
 *
 * 本身也包一层 `cache()`：一次请求里页头、页脚、页面、各个面板都会要它。
 *
 * ── 服务端专用 ──────────────────────────────────────────────────────────
 * 客户端组件拿不到它（`site-settings.ts` 顶着 `server-only`），必须由服务端的父组件把
 * `TimeContext` 作为 prop 传下去。`TimeContext` 只含 string 与 boolean，可以安全序列化。
 */
export const getTimeContext = cache(async (): Promise<TimeContext> => {
  const config = await getSiteConfig();

  return {
    zone: config.timeZone,
    hour12: config.hour12,
    showUtc: config.showUtc,
    relativeDates: config.relativeDates,
    newBadge: config.newBadge,
  };
});

/**
 * 读取站点背景配置。
 *
 * 单独一个函数而不是并进 `getSiteConfig`：背景的形状比其他设置复杂得多，
 * 混在一起会让 `SiteConfig` 的每个使用者都被迫依赖 `Background` 的类型。
 *
 * 解析失败时回退到默认背景 —— 数据库里的值可能来自旧版本或被人手工改坏，
 * 那种情况不该让页面白屏。
 */
export const getBackground = cache(async (): Promise<Background> => {
  const values = await getPublicSettings([BACKGROUND_KEY]);
  return parseBackground(values[BACKGROUND_KEY]);
});

/* -------------------------------------------------------------------------- */
/* 站点外壳                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 一组结构化设置项的读取器。
 *
 * 与 `getBackground` 不同，这些会**吞掉数据库错误**并回退到默认值。差别在于谁在读：
 * 背景只有后台登录页读，那个页面必然已经在用数据库了；而这些喂的是页头、页脚与首页
 * 首屏，`/_not-found` 会在构建期预渲染它们 —— 那时机器上根本没有数据库。让整个构建
 * 因为读不到一个页脚而失败，是明显错误的取舍。
 *
 * 正文仍然报错。页面读不到自己的文章是另一回事：一个静默空白的正文比一个错误页更糟。
 * 这条分界在 `getSiteConfig` 上面已经写过一次，这里沿用。
 *
 * 分界依据是**谁在读**，不是这个键在数据库里归哪个分类 —— 所以首页 Hero 也用它，
 * 尽管 Hero 是内容而不是每页都有的外壳。
 */
const SOCIAL_KEY = "appearance.social";
const FOOTER_KEY = "appearance.footer";
const NAV_KEY = "appearance.nav";
const HERO_KEY = "appearance.hero";
const PROFILE_KEY = "appearance.profile";
const HOME_MODULES_KEY = "appearance.homeModules";
const ICONS_KEY = "site.icons";

async function readStructuredSetting<T>(
  key: string,
  parse: (value: unknown) => T,
  fallback: T,
): Promise<T> {
  try {
    const values = await getPublicSettings([key]);
    // 键不存在时 `values[key]` 是 undefined，`parse` 会走它自己的回退分支。
    return parse(values[key]);
  } catch {
    return fallback;
  }
}

export const getHomepageConfig = cache(() =>
  readStructuredSetting(HOMEPAGE_KEY, parseHomepage, DEFAULT_HOMEPAGE),
);

/** 社交链接清单。页脚显示全部，菜单栏从中挑一个。 */
export const getSocial = cache(
  async (): Promise<Social> =>
    readStructuredSetting(SOCIAL_KEY, parseSocial, DEFAULT_SOCIAL),
);

/** 首页那张站长名片的内容。 */
export const getProfile = cache(
  async (): Promise<SiteProfile> =>
    readStructuredSetting(PROFILE_KEY, parseProfile, DEFAULT_PROFILE),
);

/**
 * 首页多功能区的有序模块列表。
 *
 * 未配置时回退到默认顺序（标题、文章、相册标题、相册），前台因此与改动前一致。
 */
export const getHomeModules = cache(
  async (): Promise<HomeModule[]> =>
    readStructuredSetting(HOME_MODULES_KEY, parseHomeModules, DEFAULT_HOME_MODULES),
);

/** 页脚的站名、描述、链接与版权文案。 */
export const getFooter = cache(
  async (): Promise<Footer> =>
    readStructuredSetting(FOOTER_KEY, parseFooter, DEFAULT_FOOTER),
);

/** 菜单栏的链接、滚动行为与顶栏社交入口。 */
export const getNav = cache(
  async (): Promise<Nav> =>
    readStructuredSetting(NAV_KEY, parseNav, DEFAULT_NAV),
);

/** 首页 Hero 的形态、媒体与文字。 */
export const getHero = cache(
  async (): Promise<Hero> =>
    readStructuredSetting(HERO_KEY, parseHero, DEFAULT_HERO),
);

/**
 * 站点图标：两套配色 × 三个位置。
 *
 * 根布局的 `metadata`、页头、页脚三处都要读它。走 `readStructuredSetting` 而不是
 * 直连 `getPublicSettings`，理由在这里格外要紧 —— 根布局在每个路由上渲染，包括构建
 * 期预渲染 `/_not-found`，那时机器上根本没有数据库。读不到图标的正确表现是「用默认
 * 的小方块标记」，不是「构建失败」。
 */
export const getSiteIcons = cache(
  async (): Promise<SiteIcons> =>
    readStructuredSetting(ICONS_KEY, parseSiteIcons, DEFAULT_SITE_ICONS),
);
