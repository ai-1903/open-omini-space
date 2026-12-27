/**
 * 块页面的块数据契约（纯类型与常量，零 React、零服务端依赖）。
 *
 * 一条页面块列表整体存放在 `pages.form_data` 的 `system.blocks` 键下，形状为
 * `{ blocks: PageBlock[] }`。本文件只定义「有哪些块、每块有哪些字段」，长度与业务
 * 上限由 `lib/apps/page-blocks/values.ts` 的校验负责，呈现与编辑由各块的模块负责。
 *
 * 每种块一个模块（同目录 `<type>-block.tsx`），约定导出：
 *
 *   export const TYPE: "<type>";                    // 与本文件的 type 字面量一致
 *   export function emptyBlock(): <Type>Block;      // 新增一块时的初始值
 *   export function <Type>BlockView(props: { block: <Type>Block }): ReactNode;
 *   export function <Type>BlockEditor(props: {
 *     block: <Type>Block;
 *     onChange: (next: <Type>Block) => void;
 *   }): ReactNode;
 *
 * 视图为服务端可渲染组件，编辑器为 "use client" 组件，可拆到独立文件后由主模块
 * 转导出。块数据的形状解析只在 `values.ts` 完成（零 React，Node 探针可直接加载）；
 * 块模块按需保留 `parseBlock` 作内部兜底，校验口径以 `values.ts` 为准。中央注册由
 * `index.ts` 负责，块模块不互相引用，也不写入其它块的字段。
 */

import type { Hero } from "@/lib/settings/hero";
import type { SiteProfile as Profile } from "@/lib/settings/profile";

/** 当前允许的块类型，顺序即后台「添加块」菜单中的顺序。 */
export const PAGE_BLOCK_TYPES = [
  "text",
  "iframe",
  "html",
  "timeline",
  "icon",
  "aggregate",
  "moment",
  "cta",
  "hero",
  "profile",
  "heading",
  "liveText",
  "gallery",
  "moments",
  "updateFrequency",
  "siteStats",
  "divider",
  "media",
  "featuredPhoto",
  "linkGrid",
  "callout",
  "faq",
  "banner",
  "marquee",
  "showcaseStrip",
] as const;

export type PageBlockType = (typeof PAGE_BLOCK_TYPES)[number];

/** 块类型的中文名称。后台菜单与校验消息共用，避免两处各写一份。 */
export const PAGE_BLOCK_TYPE_LABELS: Record<PageBlockType, string> = {
  text: "正文",
  iframe: "嵌入网页",
  html: "HTML",
  timeline: "时间线",
  icon: "图标",
  aggregate: "内容列表",
  moment: "瞬息",
  cta: "号召行动",
  hero: "首屏 Hero",
  profile: "站长名片",
  heading: "标题区",
  liveText: "一言",
  gallery: "相册",
  moments: "动态列表",
  siteStats: "更新统计",
  updateFrequency: "更新频率",
  divider: "分割线 / 留白",
  featuredPhoto: "高级照片",
  media: "图片 / 图集",
  linkGrid: "链接卡片网格",
  callout: "提示框 / 公告栏",
  faq: "折叠问答 / FAQ",
  banner: "通栏视觉横幅",
  marquee: "通栏滚动展示带",
  showcaseStrip: "通栏横向画廊",
};

export const PAGE_BLOCK_GROUPS = [
  { id: "home", label: "首页区块", types: ["hero", "profile", "heading", "liveText", "gallery", "moments", "updateFrequency", "siteStats"] },
  { id: "content", label: "内容与媒体", types: ["text", "timeline", "icon", "aggregate", "moment", "media", "featuredPhoto", "linkGrid", "callout", "faq"] },
  { id: "visual", label: "通栏视觉", types: ["banner", "marquee", "showcaseStrip"] },
  { id: "layout", label: "布局与工具", types: ["divider", "iframe", "html", "cta"] },
] as const satisfies ReadonlyArray<{ id: string; label: string; types: readonly PageBlockType[] }>;

export const PAGE_BLOCK_WIDTHS = ["compact", "regular", "wide", "full"] as const;
export type PageBlockWidth = (typeof PAGE_BLOCK_WIDTHS)[number];
export const PAGE_BLOCK_SPACINGS = ["none", "compact", "regular", "relaxed"] as const;
export type PageBlockSpacing = (typeof PAGE_BLOCK_SPACINGS)[number];

export type PageBlockCommon = {
  /** 缺省时遵循页面目录设置。 */
  showToc?: boolean;
  width?: PageBlockWidth;
  spacing?: PageBlockSpacing;
  anchor?: string;
  label?: string;
  /** Reserved for future custom JS/CSS binding; hidden in current UI. */
  binding?: string;
};

/** 全部块共有的字段。`id` 只用于列表排序、React key 与编辑定位，不参与呈现。 */
type PageBlockBase = {
  id: string;
  common?: PageBlockCommon;
};

/**
 * 正文块：一段与页面正文同一套编辑器的富文本。
 *
 * `content` 是 Lexical 的序列化 JSON 字符串，与 `pages.content` 的 lexical 格式同值；
 * 空串表示尚未填写。前台按 `ContentBody` 的既有链路渲染。
 */
export type PageTextBlock = PageBlockBase & {
  type: "text";
  content: string;
};

/**
 * 嵌入网页块：一个 https 地址的 iframe。
 *
 * `sandbox` 由后台按固定取值写入，不允许前台自由编辑。`height` 为 CSS 像素，
 * 不写时按默认高度渲染。
 */
export type PageIframeBlock = PageBlockBase & {
  type: "iframe";
  src: string;
  sandbox: string;
  height?: number;
};

/**
 * HTML 块：一块独立渲染的 HTML，可附带自定义 CSS 与 JS。
 *
 * 渲染在独立沙箱 iframe 内，块内内容不能访问页面其它区域。块内先加载自定义 CSS
 * 与 JS，再加载站内主样式：自定义规则是底稿，主样式可覆盖。
 *
 * 自定义资源两种写法都支持：
 *   - 直接填写源码：`html` / `css` / `js`；
 *   - 填写已上传文件地址：`cssFiles` / `jsFiles`（站内绝对路径或 https 地址，按填写
 *     顺序加载）。两边同时填写时，先按文件顺序加载，再内联源码。
 */
export type PageHtmlBlock = PageBlockBase & {
  type: "html";
  html: string;
  css: string;
  js: string;
  variables?: Record<string, string>;
  cssFiles: string[];
  jsFiles: string[];
  height?: number;
};

/** 时间线块的一个节点。左侧时间，右侧标题与 Markdown 正文，可带一张图片。 */
export type PageTimelineItem = {
  id: string;
  /** 时间文本，允许任意内容，例如 2026-10 或「大二」。 */
  time: string;
  title: string;
  /** Markdown 正文。 */
  content: string;
  /** 图片地址；空串表示该节点不含图片。 */
  image: string;
};

/** 时间线块：按数组顺序竖向排列，不折叠。 */
export type PageTimelineBlock = PageBlockBase & {
  type: "timeline";
  items: PageTimelineItem[];
};

/**
 * 图标块条目。
 *
 * 头像式与 App 图标式共用同一份条目字段：头像式把 `icon` 裁成圆形头像，并把同一张
 * 图以极浅透明度铺在块右侧作为背景；App 图标式在图标框内显示 `icon`，右侧为名称与
 * 说明。`href` 为空时不生成链接。
 */
export type PageIconItem = {
  id: string;
  icon: string;
  name: string;
  /** 副说明，例如「From ラブライブ！」或「浏览器」。 */
  description: string;
  href: string;
};

/** 图标块：标题、说明、形态、列数与条目列表。 */
export type PageIconBlock = PageBlockBase & {
  type: "icon";
  title: string;
  description: string;
  variant: "portrait" | "app";
  columns: 2 | 3 | 4;
  items: PageIconItem[];
};


/* 内容列表                                                                  */

/** 内容列表的数据源。文章用分类，随笔用话题，阅读用书架。 */
export const PAGE_AGGREGATE_SOURCES = ["article", "essay", "bookshelf"] as const;
export type PageAggregateSource = (typeof PAGE_AGGREGATE_SOURCES)[number];

/** 选择方式：手动选条目，或按分类/话题自动选入。两者互斥。 */
export const PAGE_AGGREGATE_MODES = ["manual", "category"] as const;
export type PageAggregateMode = (typeof PAGE_AGGREGATE_MODES)[number];

/** 排序。 */
export const PAGE_AGGREGATE_SORTS = ["newest", "oldest", "most-liked"] as const;
export type PageAggregateSort = (typeof PAGE_AGGREGATE_SORTS)[number];

/** 呈现形式。 */
export const PAGE_AGGREGATE_LAYOUTS = ["list", "card", "home-list"] as const;
export type PageAggregateLayout = (typeof PAGE_AGGREGATE_LAYOUTS)[number];

/** 逐项可关的显示字段。 */
export type PageAggregateShow = {
  cover: boolean;
  excerpt: boolean;
  date: boolean;
  category: boolean;
  likes: boolean;
};

/**
 * 内容列表块。
 *
 * `itemIds` 用于手动选择，`categoryIds` 用于按分类或话题自动选入，两者不混用。
 * `moreHref` 为空串时不渲染「查看更多」。
 */
export type PageAggregateBlock = PageBlockBase & {
  type: "aggregate";
  source: PageAggregateSource;
  mode: PageAggregateMode;
  itemIds: string[];
  /** 空数组表示不限分类或专题。 */
  categoryIds: string[];
  /** 缺省或空数组表示全部已上架书架。 */
  shelfIds?: string[];
  /** 书架渐变背景默认开启。 */
  showBackdrop?: boolean;
  sort: PageAggregateSort;
  limit: number;
  layout: PageAggregateLayout;
  show: PageAggregateShow;
  moreHref: string;
};

/** 瞬息卡片块。`momentId` 为空串表示取最新一条。 */
export type PageMomentBlock = PageBlockBase & {
  type: "moment";
  momentId: string;
};

/* 号召行动                                                                  */

/** 六个预设风格与自定义。 */
export const PAGE_CTA_STYLES = [
  "corona",
  "tidal",
  "ring",
  "aurora",
  "pulsar",
  "nebula",
  "custom",
] as const;
export type PageCtaStyle = (typeof PAGE_CTA_STYLES)[number];

/** 风格在后台与前台展示的中文名。只使用天文概念。 */
export const PAGE_CTA_STYLE_LABELS: Record<PageCtaStyle, string> = {
  corona: "日冕",
  tidal: "潮汐",
  ring: "环带",
  aurora: "极光",
  pulsar: "脉冲星",
  nebula: "星云",
  custom: "自定义",
};

export type PageCtaButton = {
  id: string;
  label: string;
  /** 站内绝对路径或 https 地址。 */
  href: string;
  variant: "primary" | "secondary";
};

/** 一个颜色项：可与风格默认相同，也可分别给浅色与深色值。 */
export type PageCtaColor = {
  useDefault: boolean;
  light: string;
  dark: string;
};

export const PAGE_CTA_TEXTURES = ["none", "contour", "particles", "grain"] as const;
export type PageCtaTexture = (typeof PAGE_CTA_TEXTURES)[number];

export const PAGE_CTA_MASKS = ["none", "fade", "vignette", "inset"] as const;
export type PageCtaMask = (typeof PAGE_CTA_MASKS)[number];

export type PageCtaTextSize = "sm" | "md" | "lg";
export type PageCtaFontWeight = "normal" | "medium" | "semibold";

/**
 * 自定义风格的样式。预设风格不使用本字段，读取时也忽略；后台只编辑 `custom`
 * 风格时开放。
 */
export type PageCtaCustom = {
  border: { width: number; radius: number; color: PageCtaColor };
  background: {
    color: PageCtaColor;
    image: string;
    imageOpacity: number;
    imageBlur: number;
    imageSaturation: number;
    mask: PageCtaMask;
    texture: PageCtaTexture;
    textureColor: PageCtaColor;
    textureOpacity: number;
  };
  title: { color: PageCtaColor; size: PageCtaTextSize; weight: PageCtaFontWeight };
  subtitle: { color: PageCtaColor; size: PageCtaTextSize; weight: PageCtaFontWeight };
  button: {
    borderColor: PageCtaColor;
    background: PageCtaColor;
    textColor: PageCtaColor;
    borderWidth: number;
    radius: number;
    size: PageCtaTextSize;
    weight: PageCtaFontWeight;
  };
};

/** 号召行动块。按钮 1 到 3 个；标题与描述为空时对应元素不渲染。 */
export type PageCtaBlock = PageBlockBase & {
  type: "cta";
  style: PageCtaStyle;
  title: string;
  description: string;
  buttons: PageCtaButton[];
  custom: PageCtaCustom;
};

export type HeroCustomLayer = {
  id: string;
  kind: "image" | "video" | "svg";
  src: string;
  svgCode?: string;
  /** 不透明度与视差均按百分比计。 */
  opacity: number;
  objectFit: "cover" | "contain";
  parallax: number;
  hoverScale: boolean;
  visible?: boolean;
};

export type HeroAdaptiveTitleItem = {
  id: string;
  kind: "text" | "badge";
  text: string;
  fontSize: number;
  fontWeight: number;
  color: string;
};

export type HeroAdaptiveTitleConfig = {
  direction: "row" | "column";
  justify: "start" | "center" | "end" | "between" | "evenly";
  align: "start" | "center" | "end";
  gap: number;
  items: HeroAdaptiveTitleItem[];
};

export type PageHeroBlock = PageBlockBase & {
  type: "hero";
  source: "site" | "custom";
  showLiveText: boolean;
  custom?: Hero;
  /** 海报模式默认显示社交链接。 */
  showSocialLinks?: boolean;
  padding?: {
    top: number;
    right: number;
    bottom: number;
    left: number;
    lockMode?: "none" | "axis" | "all";
  };
  backgroundKind?: "image" | "video" | "svg" | "layers";
  videoUrl?: string;
  useImageAsPoster?: boolean;
  svgCode?: string;
  layers?: HeroCustomLayer[];
  surfaceMode?: "poster" | "adaptiveTitle";
  adaptiveTitle?: HeroAdaptiveTitleConfig;
};

export type PageProfileBlock = PageBlockBase & {
  type: "profile";
  source: "site" | "custom";
  custom?: Profile;
};

export const PAGE_HEADING_FONT_STYLES = ["sans", "serif"] as const;
export type PageHeadingFontStyle = (typeof PAGE_HEADING_FONT_STYLES)[number];

export type PageHeadingBlock = PageBlockBase & {
  type: "heading";
  /** 默认 sans。 */
  fontStyle?: PageHeadingFontStyle;
  eyebrow: string;
  title: string;
  description: string;
  align: "left" | "center";
};

export type PageLiveTextBlock = PageBlockBase & {
  type: "liveText";
  variant: "banner" | "capsule";
  limit: number;
};

export type PageGalleryBlock = PageBlockBase & {
  type: "gallery";
  limit: number;
};

export type PageMomentsBlock = PageBlockBase & {
  type: "moments";
  limit: number;
};

export const PAGE_UPDATE_FREQUENCY_STYLES = ["bars", "heatmap"] as const;
export type PageUpdateFrequencyStyle = (typeof PAGE_UPDATE_FREQUENCY_STYLES)[number];

export type PageUpdateFrequencyBlock = PageBlockBase & {
  type: "updateFrequency";
  /** 默认 bars。 */
  style?: PageUpdateFrequencyStyle;
  title: string;
};

export const SITE_STAT_METRICS = [
  "totalWords", "totalGalleries", "totalArticles", "siteAgeDays", "uptimeDays",
] as const;
export type SiteStatMetric = (typeof SITE_STAT_METRICS)[number];

export type PageSiteStatsBlock = PageBlockBase & {
  type: "siteStats";
  title: string;
  metrics: SiteStatMetric[];
  includeBooks: boolean;
};

export const PAGE_FEATURED_PHOTO_ASPECTS = ["auto", "16:9", "3:2", "4:3"] as const;
export type PageFeaturedPhotoAspect = (typeof PAGE_FEATURED_PHOTO_ASPECTS)[number];

export type PageFeaturedPhotoExifOverride = {
  camera?: string;
  focalLength?: string;
  aperture?: string;
  shutter?: string;
  iso?: string;
};

export type PageFeaturedPhotoBlock = PageBlockBase & {
  type: "featuredPhoto";
  mediaUrl: string;
  photoId?: string;
  alt?: string;
  caption?: string;
  aspectRatio?: PageFeaturedPhotoAspect;
  showExif?: boolean;
  enableLightbox?: boolean;
  exifOverride?: PageFeaturedPhotoExifOverride;
};

export type PageDividerBlock = PageBlockBase & {
  type: "divider";
  variant: "line" | "dashed" | "space";
  size: "sm" | "md" | "lg";
};

export type PageMediaItem = {
  id: string;
  src: string;
  alt: string;
  caption: string;
};

export type PageMediaBlock = PageBlockBase & {
  type: "media";
  layout: "single" | "grid" | "masonry";
  items: PageMediaItem[];
};

export const PAGE_LINK_GRID_ICON_COLORS = [
  "default", "note", "success", "warning", "destructive", "important",
] as const;
export type PageLinkGridIconColor = (typeof PAGE_LINK_GRID_ICON_COLORS)[number];

export type PageLinkGridItem = {
  id: string;
  title: string;
  description: string;
  href: string;
  icon: string;
  iconColor: PageLinkGridIconColor;
  customIconUrl: string;
  openInNewTab: boolean;
};

export type PageLinkGridBlock = PageBlockBase & {
  type: "linkGrid";
  columns: 2 | 3 | 4;
  items: PageLinkGridItem[];
};

export type PageCalloutBlock = PageBlockBase & {
  type: "callout";
  tone: "note" | "info" | "tip" | "warning" | "danger";
  title: string;
  content: string;
};

export type PageFaqItem = {
  id: string;
  question: string;
  answer: string;
};

export type PageFaqBlock = PageBlockBase & {
  type: "faq";
  defaultOpenFirst: boolean;
  items: PageFaqItem[];
};

export type PageBannerBlock = PageBlockBase & {
  type: "banner";
  backgroundMode: "image" | "gradient" | "surface";
  image: string;
  gradient: string;
  overlayOpacity: number;
  eyebrow: string;
  title: string;
  description: string;
  buttons: PageCtaButton[];
};

export type PageMarqueeItem = {
  id: string;
  label: string;
  icon: string;
  image: string;
  href: string;
};

export type PageMarqueeBlock = PageBlockBase & {
  type: "marquee";
  direction: "left" | "right";
  speed: "slow" | "normal" | "fast";
  pauseOnHover: boolean;
  items: PageMarqueeItem[];
};

export type PageShowcaseStripItem = {
  id: string;
  image: string;
  title: string;
  subtitle: string;
  href: string;
};

export type PageShowcaseStripBlock = PageBlockBase & {
  type: "showcaseStrip";
  title: string;
  subtitle: string;
  aspect: "landscape" | "square" | "portrait";
  items: PageShowcaseStripItem[];
};

export type PageBlock =
  | PageTextBlock
  | PageIframeBlock
  | PageHtmlBlock
  | PageTimelineBlock
  | PageIconBlock
  | PageAggregateBlock
  | PageMomentBlock
  | PageCtaBlock
  | PageHeroBlock
  | PageProfileBlock
  | PageHeadingBlock
  | PageLiveTextBlock
  | PageGalleryBlock
  | PageMomentsBlock
  | PageUpdateFrequencyBlock
  | PageSiteStatsBlock
  | PageFeaturedPhotoBlock
  | PageDividerBlock
  | PageMediaBlock
  | PageLinkGridBlock
  | PageCalloutBlock
  | PageFaqBlock
  | PageBannerBlock
  | PageMarqueeBlock
  | PageShowcaseStripBlock;

/** 块列表表单的整份值。 */
export type PageBlocksValue = {
  blocks: PageBlock[];
};

/** 新增块时使用的稳定标识。浏览器与服务端均可运行。 */
export function newBlockId(): string {
  const maybeCrypto = globalThis.crypto as Crypto | undefined;

  if (typeof maybeCrypto?.randomUUID === "function") return maybeCrypto.randomUUID();

  return `block-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 新增条目时使用的稳定标识（时间线节点、图标条目）。 */
export function newItemId(): string {
  return newBlockId();
}
