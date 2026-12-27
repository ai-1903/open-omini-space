/**
 * 页面块列表的数据形状与校验（零 React、零服务端依赖）。
 *
 * 值的整份形状由 contract.ts 定义，本文件负责块列表的解析、长度上限与「空值」
 * 判断。放在本文件而不是各块模块里：表单校验会被服务端模块与 Node 探针直接
 * 加载，而各块模块按契约把视图与编辑器一起导出，连带引入 React 组件与样式（正文块
 * 的渲染链还引入 KaTeX 的 CSS）。校验层不能依赖展示层。
 *
 * 各块模块的 parseBlock 服务渲染路径，只判本块字段的形状；本文件的
 * parsePageBlocks 是存储边界的判据，除形状与枚举外还要求块标识唯一。
 * 长度、协议与取值范围在 validatePageBlocks 里判，失败时只给一句给作者看的
 * 中文说明。
 */

import { z } from "zod";

import { parseHtmlVariables } from "./html-variables";

import { heroSchema } from "@/lib/validation/hero";
import { profileSchema } from "@/lib/validation/profile";

import {
  PAGE_BLOCK_SPACINGS,
  PAGE_BLOCK_WIDTHS,
  PAGE_AGGREGATE_LAYOUTS,
  PAGE_AGGREGATE_MODES,
  PAGE_AGGREGATE_SORTS,
  PAGE_AGGREGATE_SOURCES,
  PAGE_BLOCK_TYPE_LABELS,
  PAGE_CTA_MASKS,
  PAGE_CTA_STYLES,
  PAGE_CTA_TEXTURES,
  PAGE_FEATURED_PHOTO_ASPECTS,
  PAGE_HEADING_FONT_STYLES,
  PAGE_LINK_GRID_ICON_COLORS,
  PAGE_UPDATE_FREQUENCY_STYLES,
  SITE_STAT_METRICS,
  type PageAggregateBlock,
  type PageBlock,
  type PageBlocksValue,
  type PageCtaBlock,
  type PageCtaColor,
  type PageCtaCustom,
  type PageCtaFontWeight,
  type PageCtaMask,
  type PageCtaStyle,
  type PageCtaTexture,
  type PageCtaTextSize,
  type PageHtmlBlock,
  type PageIconBlock,
  type PageIconItem,
  type PageIframeBlock,
  type PageMomentBlock,
  type PageTextBlock,
  type PageTimelineBlock,
  type PageTimelineItem,
} from "./contract";

/* 上限                                                                      */

/** 一个页面的块数量上限。正常排布远低于该值，上限是防御性限制。 */
export const MAX_PAGE_BLOCKS = 300;

/** 块标识上限。 */
export const MAX_BLOCK_ID_LENGTH = 120;

/**
 * 整份块列表的字符上限。
 *
 * 页面服务对 `form_data` 整体另有一道 100000 字符的上限（services/pages.ts 的
 * MAX_FORM_DATA_LENGTH），块列表存在该字段里，因此实际可写量由整份 JSON 决定。
 * 本文件取同一量级并给出块级提示：超过时在本层就报「页面块内容过大」，而不是先
 * 通过表单校验、再由页面服务给一句笼统的「页面表单内容过大」。
 */
export const MAX_PAGE_BLOCKS_VALUE_LENGTH = 1_000_000;

/** 正文块内容的字符上限。受整份块列表上限约束，单块取一个留出余量的值。 */
export const MAX_TEXT_BLOCK_CONTENT = 200_000;

/** 嵌入网页块的地址上限。 */
export const MAX_IFRAME_BLOCK_SRC_LENGTH = 2048;

/** 嵌入网页块的高度范围（CSS 像素）。 */
export const MIN_IFRAME_BLOCK_HEIGHT = 80;
export const MAX_IFRAME_BLOCK_HEIGHT = 4000;

/**
 * 嵌入网页块 iframe 的固定 sandbox。
 *
 * 后台不提供编辑该项：嵌入的是第三方页面，放开 allow-same-origin 对第三方源
 * 是必要的（多数站点要读自身的 Cookie），而父页面与其跨源，拿不到本站的存储。
 * 写入与渲染都按该常量走，库里存到别的值也不会被前台采用。
 */
export const IFRAME_BLOCK_SANDBOX =
  "allow-scripts allow-same-origin allow-popups allow-forms";

/** HTML 块源码、样式、脚本与文件地址的数量与长度上限。 */
export const MAX_HTML_BLOCK_SOURCE = 50_000;
export const MAX_HTML_BLOCK_CSS = 20_000;
export const MAX_HTML_BLOCK_JS = 20_000;
export const MAX_HTML_BLOCK_FILES = 20;
export const MAX_RESOURCE_URL_LENGTH = 2048;

/** 时间线块的上限。 */
export const MAX_TIMELINE_BLOCK_ITEMS = 100;
export const MAX_TIMELINE_TIME_LENGTH = 120;
export const MAX_TIMELINE_TITLE_LENGTH = 200;
export const MAX_TIMELINE_CONTENT_LENGTH = 10_000;

/** 内容列表块的上限。 */
export const MIN_AGGREGATE_LIMIT = 1;
export const MAX_AGGREGATE_LIMIT = 20;
export const MAX_AGGREGATE_ITEM_IDS = 20;
export const MAX_AGGREGATE_CATEGORY_IDS = 20;
export const MAX_AGGREGATE_MORE_HREF_LENGTH = 2048;

/** 瞬息卡片块的上限。 */
export const MAX_MOMENT_ID_LENGTH = 120;

/** 号召行动块的上限。 */
export const MAX_CTA_TITLE_LENGTH = 120;
export const MAX_CTA_DESCRIPTION_LENGTH = 600;
export const MAX_CTA_BUTTONS = 3;
export const MAX_CTA_BUTTON_LABEL_LENGTH = 40;
export const MAX_CTA_BORDER_WIDTH = 8;
export const MAX_CTA_RADIUS = 40;
export const MAX_CTA_IMAGE_BLUR = 40;
export const MAX_CTA_IMAGE_SATURATION = 200;

/** 图标块的上限。 */
export const MAX_ICON_BLOCK_ITEMS = 50;
export const MAX_ICON_BLOCK_TITLE_LENGTH = 120;
export const MAX_ICON_BLOCK_DESCRIPTION_LENGTH = 500;
export const MAX_ICON_ITEM_NAME_LENGTH = 120;
export const MAX_ICON_ITEM_DESCRIPTION_LENGTH = 300;

/* 形状判断                                                                  */

/** 校验结果。失败时只给一句给人看的话。 */
export type PageBlocksValidation =
  | { ok: true; value: PageBlocksValue }
  | { ok: false; message: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseId(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const id = value.trim();

  if (id === "" || id.length > MAX_BLOCK_ID_LENGTH) return null;

  return id;
}

function parseOptionalHeight(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value)) return null;

  return value;
}

function parseStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;

  const items: string[] = [];

  for (const entry of value) {
    if (typeof entry !== "string") return null;

    const trimmed = entry.trim();
    if (trimmed !== "") items.push(trimmed);
  }

  return items;
}

function parseTextBlock(
  value: Record<string, unknown>,
  id: string,
): PageTextBlock | null {
  if (typeof value.content !== "string") return null;

  return { id, type: "text", content: value.content };
}

function parseIframeBlock(
  value: Record<string, unknown>,
  id: string,
): PageIframeBlock | null {
  if (typeof value.src !== "string") return null;
  if (typeof value.sandbox !== "string" || value.sandbox.trim() === "") {
    return null;
  }

  const height = parseOptionalHeight(value.height);
  if (height === null) return null;

  return {
    id,
    type: "iframe",
    src: value.src.trim(),
    sandbox: value.sandbox.trim(),
    ...(height === undefined ? {} : { height }),
  };
}

function parseHtmlBlock(
  value: Record<string, unknown>,
  id: string,
): PageHtmlBlock | null {
  if (
    typeof value.html !== "string" ||
    typeof value.css !== "string" ||
    typeof value.js !== "string"
  ) {
    return null;
  }

  const variables = parseHtmlVariables(value.variables);
  if (variables === null) return null;

  const cssFiles = parseStringArray(value.cssFiles);
  const jsFiles = parseStringArray(value.jsFiles);
  if (cssFiles === null || jsFiles === null) return null;

  const height = parseOptionalHeight(value.height);
  if (height === null) return null;

  return {
    id,
    type: "html",
    html: value.html,
    css: value.css,
    js: value.js,
    ...(variables === undefined ? {} : { variables }),
    cssFiles,
    jsFiles,
    ...(height === undefined ? {} : { height }),
  };
}

function parseTimelineItem(value: unknown): PageTimelineItem | null {
  if (!isRecord(value)) return null;

  const id = parseId(value.id);
  if (id === null) return null;
  if (
    typeof value.time !== "string" ||
    typeof value.title !== "string" ||
    typeof value.content !== "string" ||
    typeof value.image !== "string"
  ) {
    return null;
  }

  return {
    id,
    time: value.time,
    title: value.title,
    content: value.content,
    image: value.image.trim(),
  };
}

function parseTimelineBlock(
  value: Record<string, unknown>,
  id: string,
): PageTimelineBlock | null {
  if (!Array.isArray(value.items)) return null;

  const items: PageTimelineItem[] = [];

  for (const raw of value.items) {
    const item = parseTimelineItem(raw);
    if (item === null) return null;
    items.push(item);
  }

  return { id, type: "timeline", items };
}

function parseIconItem(value: unknown): PageIconItem | null {
  if (!isRecord(value)) return null;

  const id = parseId(value.id);
  if (id === null) return null;
  if (
    typeof value.icon !== "string" ||
    typeof value.name !== "string" ||
    typeof value.description !== "string" ||
    typeof value.href !== "string"
  ) {
    return null;
  }

  return {
    id,
    icon: value.icon.trim(),
    name: value.name,
    description: value.description,
    href: value.href.trim(),
  };
}

function parseIconBlock(
  value: Record<string, unknown>,
  id: string,
): PageIconBlock | null {
  if (typeof value.title !== "string" || typeof value.description !== "string") {
    return null;
  }
  if (value.variant !== "portrait" && value.variant !== "app") return null;
  if (value.columns !== 2 && value.columns !== 3 && value.columns !== 4) {
    return null;
  }
  if (!Array.isArray(value.items)) return null;

  const items: PageIconItem[] = [];

  for (const raw of value.items) {
    const item = parseIconItem(raw);
    if (item === null) return null;
    items.push(item);
  }

  return {
    id,
    type: "icon",
    title: value.title,
    description: value.description,
    variant: value.variant,
    columns: value.columns,
    items,
  };
}

/** 内容标识一律是 uuid。非法标识会让 drizzle 在解析参数时抛 22P02，必须先在边界挡下。 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const aggregateFields = z.object({
  source: z.enum(PAGE_AGGREGATE_SOURCES),
  mode: z.enum(PAGE_AGGREGATE_MODES),
  sort: z.enum(PAGE_AGGREGATE_SORTS),
  layout: z.enum(PAGE_AGGREGATE_LAYOUTS),
  shelfIds: z.array(z.string().trim().regex(UUID_PATTERN)).max(MAX_AGGREGATE_CATEGORY_IDS).optional(),
  showBackdrop: z.boolean().optional(),
  show: z.object({
    cover: z.boolean(),
    excerpt: z.boolean(),
    date: z.boolean(),
    category: z.boolean(),
    likes: z.boolean(),
  }),
  moreHref: z.string().trim(),
});

function parseAggregateBlock(
  value: Record<string, unknown>,
  id: string,
): PageAggregateBlock | null {
  const fields = aggregateFields.safeParse(value);
  if (!fields.success) return null;

  const itemIds = parseStringArray(value.itemIds);
  const categoryIds = parseStringArray(value.categoryIds);
  if (itemIds === null || categoryIds === null) return null;
  if (typeof value.limit !== "number" || !Number.isInteger(value.limit)) return null;

  return { id, type: "aggregate", ...fields.data, itemIds, categoryIds, limit: value.limit };
}

function parseMomentBlock(
  value: Record<string, unknown>,
  id: string,
): PageMomentBlock | null {
  if (typeof value.momentId !== "string") return null;

  return { id, type: "moment", momentId: value.momentId.trim() };
}

function parseCtaColor(value: unknown): PageCtaColor | null {
  if (!isRecord(value)) return null;
  if (typeof value.useDefault !== "boolean") return null;
  if (typeof value.light !== "string" || typeof value.dark !== "string") {
    return null;
  }

  return {
    useDefault: value.useDefault,
    light: value.light.trim(),
    dark: value.dark.trim(),
  };
}

function parseCtaTextSize(value: unknown): PageCtaTextSize | null {
  return value === "sm" || value === "md" || value === "lg" ? value : null;
}

function parseCtaFontWeight(value: unknown): PageCtaFontWeight | null {
  return value === "normal" || value === "medium" || value === "semibold"
    ? value
    : null;
}

function parseCtaCustom(value: unknown): PageCtaCustom | null {
  if (!isRecord(value)) return null;

  const border = value.border;
  const background = value.background;
  const title = value.title;
  const subtitle = value.subtitle;
  const button = value.button;

  if (
    !isRecord(border) ||
    !isRecord(background) ||
    !isRecord(title) ||
    !isRecord(subtitle) ||
    !isRecord(button)
  ) {
    return null;
  }

  const borderColor = parseCtaColor(border.color);
  const backgroundColor = parseCtaColor(background.color);
  const textureColor = parseCtaColor(background.textureColor);
  const titleColor = parseCtaColor(title.color);
  const subtitleColor = parseCtaColor(subtitle.color);
  const buttonBorderColor = parseCtaColor(button.borderColor);
  const buttonBackground = parseCtaColor(button.background);
  const buttonTextColor = parseCtaColor(button.textColor);

  if (
    borderColor === null ||
    backgroundColor === null ||
    textureColor === null ||
    titleColor === null ||
    subtitleColor === null ||
    buttonBorderColor === null ||
    buttonBackground === null ||
    buttonTextColor === null
  ) {
    return null;
  }

  const titleSize = parseCtaTextSize(title.size);
  const titleWeight = parseCtaFontWeight(title.weight);
  const subtitleSize = parseCtaTextSize(subtitle.size);
  const subtitleWeight = parseCtaFontWeight(subtitle.weight);
  const buttonSize = parseCtaTextSize(button.size);
  const buttonWeight = parseCtaFontWeight(button.weight);

  if (
    titleSize === null ||
    titleWeight === null ||
    subtitleSize === null ||
    subtitleWeight === null ||
    buttonSize === null ||
    buttonWeight === null
  ) {
    return null;
  }

  if (!(PAGE_CTA_MASKS as readonly unknown[]).includes(background.mask)) {
    return null;
  }
  if (!(PAGE_CTA_TEXTURES as readonly unknown[]).includes(background.texture)) {
    return null;
  }
  if (typeof background.image !== "string") return null;

  const numbers = [
    border.width,
    border.radius,
    background.imageOpacity,
    background.imageBlur,
    background.imageSaturation,
    background.textureOpacity,
    button.borderWidth,
    button.radius,
  ];

  if (numbers.some((item) => typeof item !== "number" || !Number.isFinite(item))) {
    return null;
  }

  return {
    border: {
      width: border.width as number,
      radius: border.radius as number,
      color: borderColor,
    },
    background: {
      color: backgroundColor,
      image: background.image.trim(),
      imageOpacity: background.imageOpacity as number,
      imageBlur: background.imageBlur as number,
      imageSaturation: background.imageSaturation as number,
      mask: background.mask as PageCtaMask,
      texture: background.texture as PageCtaTexture,
      textureColor,
      textureOpacity: background.textureOpacity as number,
    },
    title: { color: titleColor, size: titleSize, weight: titleWeight },
    subtitle: {
      color: subtitleColor,
      size: subtitleSize,
      weight: subtitleWeight,
    },
    button: {
      borderColor: buttonBorderColor,
      background: buttonBackground,
      textColor: buttonTextColor,
      borderWidth: button.borderWidth as number,
      radius: button.radius as number,
      size: buttonSize,
      weight: buttonWeight,
    },
  };
}

function parseCtaButton(
  value: unknown,
): { id: string; label: string; href: string; variant: "primary" | "secondary" } | null {
  if (!isRecord(value)) return null;

  const id = parseId(value.id);
  if (id === null) return null;
  if (typeof value.label !== "string" || typeof value.href !== "string") {
    return null;
  }
  if (value.variant !== "primary" && value.variant !== "secondary") {
    return null;
  }

  return {
    id,
    label: value.label,
    href: value.href.trim(),
    variant: value.variant,
  };
}

function parseCtaBlock(
  value: Record<string, unknown>,
  id: string,
): PageCtaBlock | null {
  if (!(PAGE_CTA_STYLES as readonly unknown[]).includes(value.style)) {
    return null;
  }
  if (typeof value.title !== "string" || typeof value.description !== "string") {
    return null;
  }
  if (!Array.isArray(value.buttons)) return null;

  const buttons = [];

  for (const raw of value.buttons) {
    const button = parseCtaButton(raw);
    if (button === null) return null;
    buttons.push(button);
  }

  const custom = parseCtaCustom(value.custom);
  if (custom === null) return null;

  return {
    id,
    type: "cta",
    style: value.style as PageCtaStyle,
    title: value.title,
    description: value.description,
    buttons,
    custom,
  };
}

const anchorPattern = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const commonSchema = z.object({
  showToc: z.boolean().optional(),
  width: z.enum(PAGE_BLOCK_WIDTHS).optional(),
  spacing: z.enum(PAGE_BLOCK_SPACINGS).optional(),
  anchor: z.union([z.literal(""), z.string().regex(anchorPattern)]).optional(),
  label: z.string().max(40).optional(),
  binding: z.string().max(64).regex(/^[a-zA-Z0-9_-]*$/).optional(),
});

function isBlockUrl(value: string): boolean {
  if (value === "") return true;
  if (/[\\\s\p{Cc}]/u.test(value)) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  if (!/^https?:\/\/[^/]/i.test(value)) return false;
  return URL.canParse(value);
}

const blockUrl = z.string().trim().max(MAX_RESOURCE_URL_LENGTH).refine(isBlockUrl);
const gradientFunctions = new Set([
  "linear-gradient", "radial-gradient", "conic-gradient",
  "repeating-linear-gradient", "repeating-radial-gradient", "repeating-conic-gradient",
  "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color", "color-mix", "calc",
]);
const gradientValue = z.string().trim().max(300).refine((value) =>
  value === "" || (
    /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(value) &&
    /^[a-z0-9#%+., ()/-]+$/i.test(value) &&
    !value.includes("/*") &&
    [...value.matchAll(/([a-z-]+)\(/gi)].every((match) =>
      gradientFunctions.has(match[1].toLowerCase()),
    )
  ),
);
const blockId = z.string().trim().min(1).max(MAX_BLOCK_ID_LENGTH);
const headingText = {
  eyebrow: z.string().max(120),
  title: z.string().max(200),
  description: z.string().max(600),
};

const customHero = heroSchema.refine((hero) =>
  [hero.avatar, hero.media.src, hero.media.poster].every(
    (url) => url.length <= MAX_RESOURCE_URL_LENGTH && isBlockUrl(url),
  ),
);
const customProfile = profileSchema.refine((profile) =>
  [profile.avatar, ...profile.links.custom.map((link) => link.href)].every(
    (url) => url.length <= MAX_RESOURCE_URL_LENGTH && isBlockUrl(url),
  ),
);

const heroInset = z.number().min(0).max(320);
const heroPercent = z.number().min(0).max(100);
const heroLayer = z.object({
  id: blockId,
  kind: z.enum(["image", "video", "svg"]),
  src: blockUrl,
  svgCode: z.string().max(32_000).optional(),
  opacity: heroPercent,
  objectFit: z.enum(["cover", "contain"]),
  parallax: heroPercent,
  hoverScale: z.boolean(),
  visible: z.boolean().optional(),
});

function uniqueIds(items: { id: string }[]): boolean {
  return new Set(items.map((item) => item.id)).size === items.length;
}

const adaptiveTitle = z.object({
  direction: z.enum(["row", "column"]),
  justify: z.enum(["start", "center", "end", "between", "evenly"]),
  align: z.enum(["start", "center", "end"]),
  gap: z.number().nonnegative(),
  items: z.array(z.object({
    id: blockId,
    kind: z.enum(["text", "badge"]),
    text: headingText.description,
    fontSize: z.number().min(12).max(320),
    fontWeight: z.number().int().min(300).max(900),
    color: z.union([z.literal("auto"), z.string().regex(/^#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i)]),
  })).max(12).refine(uniqueIds),
});

const exifText = z.string().max(200).optional();

const newBlockSchema = z.discriminatedUnion("type", [
  z.object({
    id: blockId,
    type: z.literal("hero"),
    source: z.enum(["site", "custom"]),
    showLiveText: z.boolean(),
    custom: customHero.optional(),
    showSocialLinks: z.boolean().optional(),
    padding: z.object({
      top: heroInset,
      right: heroInset,
      bottom: heroInset,
      left: heroInset,
      lockMode: z.enum(["none", "axis", "all"]).optional(),
    }).optional(),
    backgroundKind: z.enum(["image", "video", "svg", "layers"]).optional(),
    videoUrl: blockUrl.optional(),
    useImageAsPoster: z.boolean().optional(),
    // 此处仅限制源码体积，渲染前仍须按 SVG 白名单清洗。
    svgCode: z.string().max(32_000).optional(),
    layers: z.array(heroLayer).max(8).refine(uniqueIds).optional(),
    surfaceMode: z.enum(["poster", "adaptiveTitle"]).optional(),
    adaptiveTitle: adaptiveTitle.optional(),
  }),
  z.object({
    id: blockId,
    type: z.literal("profile"),
    source: z.enum(["site", "custom"]),
    custom: customProfile.optional(),
  }),
  z.object({
    id: blockId,
    type: z.literal("heading"),
    ...headingText,
    align: z.enum(["left", "center"]),
    fontStyle: z.enum(PAGE_HEADING_FONT_STYLES).optional(),
  }),
  z.object({
    id: blockId,
    type: z.literal("liveText"),
    variant: z.enum(["banner", "capsule"]),
    limit: z.number().int().min(1).max(12),
  }),
  z.object({ id: blockId, type: z.literal("gallery"), limit: z.number().int().min(1).max(12) }),
  z.object({ id: blockId, type: z.literal("moments"), limit: z.number().int().min(1).max(10) }),
  z.object({
    id: blockId,
    type: z.literal("updateFrequency"),
    title: headingText.title,
    style: z.enum(PAGE_UPDATE_FREQUENCY_STYLES).optional(),
  }),
  z.object({
    id: blockId,
    type: z.literal("siteStats"),
    title: headingText.title,
    metrics: z.array(z.enum(SITE_STAT_METRICS)).max(SITE_STAT_METRICS.length)
      .refine((metrics) => new Set(metrics).size === metrics.length),
    includeBooks: z.boolean(),
  }),
  z.object({
    id: blockId,
    type: z.literal("featuredPhoto"),
    mediaUrl: blockUrl,
    photoId: z.string().trim().regex(UUID_PATTERN).optional(),
    alt: z.string().max(300).optional(),
    caption: z.string().max(600).optional(),
    aspectRatio: z.enum(PAGE_FEATURED_PHOTO_ASPECTS).optional(),
    showExif: z.boolean().optional(),
    enableLightbox: z.boolean().optional(),
    exifOverride: z.object({
      camera: exifText,
      focalLength: exifText,
      aperture: exifText,
      shutter: exifText,
      iso: exifText,
    }).optional(),
  }),
  z.object({
    id: blockId,
    type: z.literal("divider"),
    variant: z.enum(["line", "dashed", "space"]),
    size: z.enum(["sm", "md", "lg"]),
  }),
  z.object({
    id: blockId,
    type: z.literal("media"),
    layout: z.enum(["single", "grid", "masonry"]),
    items: z.array(z.object({
      id: blockId,
      src: blockUrl,
      alt: z.string().max(300),
      caption: z.string().max(600),
    })).max(50),
  }),
  z.object({
    id: blockId,
    type: z.literal("linkGrid"),
    columns: z.union([z.literal(2), z.literal(3), z.literal(4)]),
    items: z.array(z.object({
      id: blockId,
      title: headingText.title,
      description: headingText.description,
      href: blockUrl,
      icon: z.string().max(120),
      iconColor: z.enum(PAGE_LINK_GRID_ICON_COLORS),
      customIconUrl: blockUrl,
      openInNewTab: z.boolean(),
    })).max(50),
  }),
  z.object({
    id: blockId,
    type: z.literal("callout"),
    tone: z.enum(["note", "info", "tip", "warning", "danger"]),
    title: headingText.title,
    content: z.string().max(20_000),
  }),
  z.object({
    id: blockId,
    type: z.literal("faq"),
    defaultOpenFirst: z.boolean(),
    items: z.array(z.object({
      id: blockId,
      question: z.string().max(300),
      answer: z.string().max(10_000),
    })).max(50),
  }),
  z.object({
    id: blockId,
    type: z.literal("banner"),
    ...headingText,
    backgroundMode: z.enum(["image", "gradient", "surface"]),
    image: blockUrl,
    gradient: gradientValue,
    overlayOpacity: z.number().min(0).max(100),
    buttons: z.array(z.object({
      id: blockId,
      label: z.string().max(MAX_CTA_BUTTON_LABEL_LENGTH),
      href: blockUrl,
      variant: z.enum(["primary", "secondary"]),
    })).max(MAX_CTA_BUTTONS),
  }),
  z.object({
    id: blockId,
    type: z.literal("marquee"),
    direction: z.enum(["left", "right"]),
    speed: z.enum(["slow", "normal", "fast"]),
    pauseOnHover: z.boolean(),
    items: z.array(z.object({
      id: blockId,
      label: z.string().max(120),
      icon: z.string().max(120),
      image: blockUrl,
      href: blockUrl,
    })).max(50),
  }),
  z.object({
    id: blockId,
    type: z.literal("showcaseStrip"),
    title: headingText.title,
    subtitle: headingText.description,
    aspect: z.enum(["landscape", "square", "portrait"]),
    items: z.array(z.object({
      id: blockId,
      image: blockUrl,
      title: headingText.title,
      subtitle: headingText.description,
      href: blockUrl,
    })).max(50),
  }),
]);

export function parsePageBlock(value: unknown): PageBlock | null {
  if (!isRecord(value)) return null;

  const id = parseId(value.id);
  if (id === null) return null;

  const common = commonSchema.optional().safeParse(value.common);
  if (!common.success) return null;

  const block = parseBlockFields(value, id);
  return block && common.data ? { ...block, common: common.data } : block;
}

function parseBlockFields(value: Record<string, unknown>, id: string): PageBlock | null {
  switch (value.type) {
    case "text":
      return parseTextBlock(value, id);
    case "iframe":
      return parseIframeBlock(value, id);
    case "html":
      return parseHtmlBlock(value, id);
    case "timeline":
      return parseTimelineBlock(value, id);
    case "icon":
      return parseIconBlock(value, id);
    case "aggregate":
      return parseAggregateBlock(value, id);
    case "moment":
      return parseMomentBlock(value, id);
    case "cta":
      return parseCtaBlock(value, id);
    default:
      const parsed = newBlockSchema.safeParse({ ...value, id });
      return parsed.success ? parsed.data : null;
  }
}

/** 解析整份块列表。任何一块形状不对都判整份不可用，不跳过坏块。 */
export function parsePageBlocks(value: unknown): PageBlocksValue | null {
  if (!isRecord(value) || !Array.isArray(value.blocks)) return null;

  const blocks: PageBlock[] = [];

  for (const raw of value.blocks) {
    const block = parsePageBlock(raw);
    if (block === null) return null;

    blocks.push(block);
  }

  return { blocks };
}

/** 空值：不含块。块列表为空时前台不渲染内容，模板按 empty: hidden 隐藏该节。 */
export function emptyPageBlocksValue(): PageBlocksValue {
  return { blocks: [] };
}

export function isEmptyPageBlocksValue(value: unknown): boolean {
  const parsed = parsePageBlocks(value);
  if (parsed === null) return true;

  return parsed.blocks.length === 0;
}

/* 协议与取值                                                                */

/** 十六进制颜色。与号召行动块的渲染侧同一形态：#rgb 或 #rrggbb。 */
const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function isHttpsUrl(value: string): boolean {
  if (!value.startsWith("https://")) return false;

  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * 站内静态资源或外站 https 地址。
 *
 * 站内路径必须单斜杠开头：双斜杠开头是协议相对地址，实际会跳出本站，不接受。
 */
function isPermittedResourceUrl(value: string): boolean {
  if (value.startsWith("/") && !value.startsWith("//")) return true;

  return isHttpsUrl(value);
}

/** 服务端保存与后台表单共用的校验。 */
export function validatePageBlocks(value: unknown): PageBlocksValidation {
  const parsed = parsePageBlocks(value);

  if (parsed === null) {
    return { ok: false, message: "页面块的数据格式无法识别。" };
  }

  if (parsed.blocks.length > MAX_PAGE_BLOCKS) {
    return {
      ok: false,
      message: `页面最多 ${MAX_PAGE_BLOCKS} 个块。`,
    };
  }

  const seen = new Set<string>();

  for (const [index, block] of parsed.blocks.entries()) {
    if (seen.has(block.id)) {
      return {
        ok: false,
        message: `第 ${index + 1} 个块的标识与前面的块重复，请删除后重新添加。`,
      };
    }

    seen.add(block.id);

    const problem = blockProblem(block, index);
    if (problem !== null) return { ok: false, message: problem };
  }

  const normalized: PageBlocksValue = {
    blocks: normalizeBlocks(parsed.blocks),
  };

  if (JSON.stringify(normalized).length > MAX_PAGE_BLOCKS_VALUE_LENGTH) {
    return { ok: false, message: "页面块内容过大，请删减块内文字或拆成多页。" };
  }

  return { ok: true, value: normalized };
}

/** 写入前归一：嵌入网页块的 sandbox 固定取常量，不采信提交上来的值。 */
function normalizeBlocks(blocks: PageBlock[]): PageBlock[] {
  return blocks.map((block) =>
    block.type === "iframe"
      ? { ...block, sandbox: IFRAME_BLOCK_SANDBOX }
      : block,
  );
}

function blockName(block: PageBlock, index: number): string {
  return `第 ${index + 1} 个块（${PAGE_BLOCK_TYPE_LABELS[block.type]}）`;
}

function blockProblem(block: PageBlock, index: number): string | null {
  const name = blockName(block, index);

  switch (block.type) {
    case "text":
      return block.content.length > MAX_TEXT_BLOCK_CONTENT
        ? `${name}的内容超过 ${MAX_TEXT_BLOCK_CONTENT} 个字符。`
        : null;

    case "iframe": {
      if (block.src.length > MAX_IFRAME_BLOCK_SRC_LENGTH) {
        return `${name}的地址超过 ${MAX_IFRAME_BLOCK_SRC_LENGTH} 个字符。`;
      }
      if (!isHttpsUrl(block.src)) {
        return `${name}的地址必须是 https 地址。`;
      }
      if (
        block.height !== undefined &&
        (block.height < MIN_IFRAME_BLOCK_HEIGHT ||
          block.height > MAX_IFRAME_BLOCK_HEIGHT)
      ) {
        return `${name}的高度需在 ${MIN_IFRAME_BLOCK_HEIGHT} 到 ${MAX_IFRAME_BLOCK_HEIGHT} 像素之间。`;
      }

      return null;
    }

    case "html":
      return htmlBlockProblem(block, name);

    case "timeline":
      return timelineBlockProblem(block, name);

    case "icon":
      return iconBlockProblem(block, name);

    case "aggregate":
      return aggregateBlockProblem(block, name);

    case "moment":
      return momentBlockProblem(block, name);

    case "cta":
      return ctaBlockProblem(block, name);

    default:
      return null;
  }
}

function htmlBlockProblem(block: PageHtmlBlock, name: string): string | null {
  if (block.html.length > MAX_HTML_BLOCK_SOURCE) {
    return `${name}的 HTML 超过 ${MAX_HTML_BLOCK_SOURCE} 个字符。`;
  }
  if (block.css.length > MAX_HTML_BLOCK_CSS) {
    return `${name}的 CSS 超过 ${MAX_HTML_BLOCK_CSS} 个字符。`;
  }
  if (block.js.length > MAX_HTML_BLOCK_JS) {
    return `${name}的 JS 超过 ${MAX_HTML_BLOCK_JS} 个字符。`;
  }

  for (const [label, files] of [
    ["CSS", block.cssFiles],
    ["JS", block.jsFiles],
  ] as const) {
    if (files.length > MAX_HTML_BLOCK_FILES) {
      return `${name}的 ${label} 文件最多 ${MAX_HTML_BLOCK_FILES} 个。`;
    }

    for (const file of files) {
      if (file.length > MAX_RESOURCE_URL_LENGTH) {
        return `${name}的 ${label} 文件地址超过 ${MAX_RESOURCE_URL_LENGTH} 个字符。`;
      }
      if (!isPermittedResourceUrl(file)) {
        return `${name}的 ${label} 文件地址只能是站内绝对路径或 https 地址。`;
      }
    }
  }

  if (
    block.height !== undefined &&
    (block.height < MIN_IFRAME_BLOCK_HEIGHT ||
      block.height > MAX_IFRAME_BLOCK_HEIGHT)
  ) {
    return `${name}的高度需在 ${MIN_IFRAME_BLOCK_HEIGHT} 到 ${MAX_IFRAME_BLOCK_HEIGHT} 像素之间。`;
  }

  return null;
}

function timelineBlockProblem(
  block: PageTimelineBlock,
  name: string,
): string | null {
  if (block.items.length > MAX_TIMELINE_BLOCK_ITEMS) {
    return `${name}最多 ${MAX_TIMELINE_BLOCK_ITEMS} 个时间节点。`;
  }

  for (const [index, item] of block.items.entries()) {
    const itemName = `${name}的第 ${index + 1} 个节点`;

    if (item.time.length > MAX_TIMELINE_TIME_LENGTH) {
      return `${itemName}的时间超过 ${MAX_TIMELINE_TIME_LENGTH} 个字符。`;
    }
    if (item.title.length > MAX_TIMELINE_TITLE_LENGTH) {
      return `${itemName}的标题超过 ${MAX_TIMELINE_TITLE_LENGTH} 个字符。`;
    }
    if (item.content.length > MAX_TIMELINE_CONTENT_LENGTH) {
      return `${itemName}的正文超过 ${MAX_TIMELINE_CONTENT_LENGTH} 个字符。`;
    }
    if (item.image.length > MAX_RESOURCE_URL_LENGTH) {
      return `${itemName}的图片地址超过 ${MAX_RESOURCE_URL_LENGTH} 个字符。`;
    }
    if (item.image !== "" && !isPermittedResourceUrl(item.image)) {
      return `${itemName}的图片地址只能是站内绝对路径或 https 地址。`;
    }
  }

  return null;
}

function iconBlockProblem(block: PageIconBlock, name: string): string | null {
  if (block.title.length > MAX_ICON_BLOCK_TITLE_LENGTH) {
    return `${name}的标题超过 ${MAX_ICON_BLOCK_TITLE_LENGTH} 个字符。`;
  }
  if (block.description.length > MAX_ICON_BLOCK_DESCRIPTION_LENGTH) {
    return `${name}的说明超过 ${MAX_ICON_BLOCK_DESCRIPTION_LENGTH} 个字符。`;
  }
  if (block.items.length > MAX_ICON_BLOCK_ITEMS) {
    return `${name}最多 ${MAX_ICON_BLOCK_ITEMS} 个条目。`;
  }

  for (const [index, item] of block.items.entries()) {
    const itemName = `${name}的第 ${index + 1} 个条目`;

    if (item.name.length > MAX_ICON_ITEM_NAME_LENGTH) {
      return `${itemName}的名称超过 ${MAX_ICON_ITEM_NAME_LENGTH} 个字符。`;
    }
    if (item.description.length > MAX_ICON_ITEM_DESCRIPTION_LENGTH) {
      return `${itemName}的说明超过 ${MAX_ICON_ITEM_DESCRIPTION_LENGTH} 个字符。`;
    }
    if (item.icon.length > MAX_RESOURCE_URL_LENGTH) {
      return `${itemName}的图标地址超过 ${MAX_RESOURCE_URL_LENGTH} 个字符。`;
    }
    if (item.icon === "" || !isPermittedResourceUrl(item.icon)) {
      return `${itemName}的图标地址只能是站内绝对路径或 https 地址。`;
    }
    if (item.href.length > MAX_RESOURCE_URL_LENGTH) {
      return `${itemName}的链接超过 ${MAX_RESOURCE_URL_LENGTH} 个字符。`;
    }
    if (item.href !== "" && !isPermittedResourceUrl(item.href)) {
      return `${itemName}的链接只能是站内绝对路径或 https 地址。`;
    }
  }

  return null;
}

function aggregateBlockProblem(
  block: PageAggregateBlock,
  name: string,
): string | null {
  const taxonomy = block.source === "article" ? "分类" : "专题";

  if (block.limit < MIN_AGGREGATE_LIMIT || block.limit > MAX_AGGREGATE_LIMIT) {
    return `${name}的显示数量需在 ${MIN_AGGREGATE_LIMIT} 到 ${MAX_AGGREGATE_LIMIT} 条之间。`;
  }

  if (block.mode === "manual") {
    if (block.categoryIds.length > 0) {
      return `${name}为手动选择时不能再同时选择${taxonomy}。`;
    }
    if (block.itemIds.length > MAX_AGGREGATE_ITEM_IDS) {
      return `${name}最多手动选择 ${MAX_AGGREGATE_ITEM_IDS} 条内容。`;
    }

    for (const itemId of block.itemIds) {
      if (!UUID_PATTERN.test(itemId)) {
        return `${name}的条目标识格式不正确，请重新选择内容。`;
      }
    }
  } else {
    if (block.itemIds.length > 0) {
      return `${name}为按${taxonomy}选择时不能再同时手动选择内容。`;
    }
    if (block.categoryIds.length > MAX_AGGREGATE_CATEGORY_IDS) {
      return `${name}最多选择 ${MAX_AGGREGATE_CATEGORY_IDS} 个${taxonomy}。`;
    }

    for (const categoryId of block.categoryIds) {
      if (!UUID_PATTERN.test(categoryId)) {
        return `${name}的${taxonomy}标识格式不正确，请重新选择。`;
      }
    }
  }

  if (block.moreHref.length > MAX_AGGREGATE_MORE_HREF_LENGTH) {
    return `${name}的查看更多链接超过 ${MAX_AGGREGATE_MORE_HREF_LENGTH} 个字符。`;
  }
  if (block.moreHref !== "" && !isPermittedResourceUrl(block.moreHref)) {
    return `${name}的查看更多链接只能是站内绝对路径或 https 地址。`;
  }

  return null;
}

function momentBlockProblem(block: PageMomentBlock, name: string): string | null {
  if (block.momentId === "") return null;

  if (block.momentId.length > MAX_MOMENT_ID_LENGTH) {
    return `${name}指定的瞬息标识超过 ${MAX_MOMENT_ID_LENGTH} 个字符。`;
  }
  if (!UUID_PATTERN.test(block.momentId)) {
    return `${name}指定的瞬息标识格式不正确，请重新选择瞬息。`;
  }

  return null;
}

function ctaColorProblem(color: PageCtaColor, label: string): string | null {
  if (color.useDefault) return null;

  if (
    !HEX_COLOR_PATTERN.test(color.light) ||
    !HEX_COLOR_PATTERN.test(color.dark)
  ) {
    return `${label}的颜色需要是十六进制色值。`;
  }

  return null;
}

function ctaNumberProblem(
  value: number,
  min: number,
  max: number,
  label: string,
  unit = "",
): string | null {
  if (value < min || value > max) {
    const range = unit === "" ? `${min} 到 ${max}` : `${min} 到 ${max} ${unit}`;

    return `${label}需在 ${range}之间。`;
  }

  return null;
}

function ctaBlockProblem(block: PageCtaBlock, name: string): string | null {
  if (block.title.length > MAX_CTA_TITLE_LENGTH) {
    return `${name}的标题超过 ${MAX_CTA_TITLE_LENGTH} 个字符。`;
  }
  if (block.description.length > MAX_CTA_DESCRIPTION_LENGTH) {
    return `${name}的描述超过 ${MAX_CTA_DESCRIPTION_LENGTH} 个字符。`;
  }
  if (block.buttons.length > MAX_CTA_BUTTONS) {
    return `${name}最多 ${MAX_CTA_BUTTONS} 个按钮。`;
  }

  for (const [index, button] of block.buttons.entries()) {
    const buttonName = `${name}的第 ${index + 1} 个按钮`;

    if (button.label.length > MAX_CTA_BUTTON_LABEL_LENGTH) {
      return `${buttonName}文字超过 ${MAX_CTA_BUTTON_LABEL_LENGTH} 个字符。`;
    }
    if (button.href.length > MAX_RESOURCE_URL_LENGTH) {
      return `${buttonName}的链接超过 ${MAX_RESOURCE_URL_LENGTH} 个字符。`;
    }
    if (button.href !== "" && !isPermittedResourceUrl(button.href)) {
      return `${buttonName}的链接只能是站内绝对路径或 https 地址。`;
    }
  }

  /*
    预设风格不使用 custom 字段（读取时忽略），因此只在自定义风格下校验。
    预设块里残留的默认色值不应拦住保存。
  */
  if (block.style !== "custom") return null;

  const { border, background, title, subtitle, button } = block.custom;

  return (
    ctaNumberProblem(
      border.width,
      0,
      MAX_CTA_BORDER_WIDTH,
      `${name}的边框宽度`,
      "像素",
    ) ??
    ctaNumberProblem(
      border.radius,
      0,
      MAX_CTA_RADIUS,
      `${name}的圆角`,
      "像素",
    ) ??
    ctaNumberProblem(
      button.borderWidth,
      0,
      MAX_CTA_BORDER_WIDTH,
      `${name}的按钮边框宽度`,
      "像素",
    ) ??
    ctaNumberProblem(
      button.radius,
      0,
      MAX_CTA_RADIUS,
      `${name}的按钮圆角`,
      "像素",
    ) ??
    ctaNumberProblem(
      background.imageOpacity,
      0,
      100,
      `${name}的背景图透明度`,
    ) ??
    ctaNumberProblem(
      background.textureOpacity,
      0,
      100,
      `${name}的纹理透明度`,
    ) ??
    ctaNumberProblem(
      background.imageBlur,
      0,
      MAX_CTA_IMAGE_BLUR,
      `${name}的背景图模糊`,
      "像素",
    ) ??
    ctaNumberProblem(
      background.imageSaturation,
      0,
      MAX_CTA_IMAGE_SATURATION,
      `${name}的背景图饱和度`,
    ) ??
    ctaColorProblem(border.color, `${name}的边框颜色`) ??
    ctaColorProblem(background.color, `${name}的背景颜色`) ??
    ctaColorProblem(background.textureColor, `${name}的纹理颜色`) ??
    ctaColorProblem(title.color, `${name}的标题颜色`) ??
    ctaColorProblem(subtitle.color, `${name}的副标题颜色`) ??
    ctaColorProblem(button.borderColor, `${name}的按钮边框颜色`) ??
    ctaColorProblem(button.background, `${name}的按钮背景颜色`) ??
    ctaColorProblem(button.textColor, `${name}的按钮文字颜色`) ??
    (background.image.length > MAX_RESOURCE_URL_LENGTH
      ? `${name}的背景图地址超过 ${MAX_RESOURCE_URL_LENGTH} 个字符。`
      : background.image !== "" && !isPermittedResourceUrl(background.image)
        ? `${name}的背景图地址只能是站内绝对路径或 https 地址。`
        : null)
  );
}
