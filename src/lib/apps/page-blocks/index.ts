import { createElement, type ReactNode } from "react";

import * as aggregateBlock from "./aggregate-block";
import {
  PAGE_BLOCK_TYPE_LABELS,
  PAGE_BLOCK_TYPES,
  type PageBlock,
  type PageBlockType,
} from "./contract";
import * as ctaBlock from "./cta-block";
import {
  emptyFeaturedPhotoBlock,
  FeaturedPhotoBlockEditor,
} from "./featured-photo-editor";
import {
  CalloutBlockEditor,
  DividerBlockEditor,
  FaqBlockEditor,
  LinkGridBlockEditor,
  MediaBlockEditor,
  emptyCalloutBlock,
  emptyDividerBlock,
  emptyFaqBlock,
  emptyLinkGridBlock,
  emptyMediaBlock,
} from "./general-blocks-editor";
import {
  GalleryBlockEditor,
  HeadingBlockEditor,
  HeroBlockEditor,
  LiveTextBlockEditor,
  MomentsBlockEditor,
  ProfileBlockEditor,
  UpdateFrequencyBlockEditor,
  emptyGalleryBlock,
  emptyHeadingBlock,
  emptyHeroBlock,
  emptyLiveTextBlock,
  emptyMomentsBlock,
  emptyProfileBlock,
  emptyUpdateFrequencyBlock,
} from "./home-blocks-editor";
import * as htmlBlock from "./html-block";
import * as iconBlock from "./icon-block";
import * as iframeBlock from "./iframe-block";
import * as momentBlock from "./moment-block";
import {
  BannerBlockEditor,
  MarqueeBlockEditor,
  ShowcaseStripBlockEditor,
  emptyBannerBlock,
  emptyMarqueeBlock,
  emptyShowcaseStripBlock,
} from "./showcase-blocks-editor";
import {
  emptySiteStatsBlock,
  SiteStatsBlockEditor,
} from "./site-stats-editor";
import * as textBlock from "./text-block";
import { TextBlockEditor } from "./text-block-editor";
import * as timelineBlock from "./timeline-block";
import { parsePageBlock } from "./values";

/**
 * 页面块的中央注册表（编辑侧与共用数据，客户端可加载）。
 */

export type PageBlockModule<TBlock extends PageBlock> = {
  TYPE: TBlock["type"];
  emptyBlock(): TBlock;
  parseBlock(value: unknown): TBlock | null;
  BlockEditor: (props: {
    block: TBlock;
    onChange: (next: TBlock) => void;
  }) => ReactNode;
};

type BlockOf<T extends PageBlockType> = Extract<PageBlock, { type: T }>;

function parseTyped<T extends PageBlockType>(
  type: T,
  value: unknown,
): BlockOf<T> | null {
  const parsed = parsePageBlock(value);
  return parsed && parsed.type === type ? (parsed as BlockOf<T>) : null;
}

export const PAGE_BLOCK_MODULES: {
  readonly [T in PageBlockType]: PageBlockModule<BlockOf<T>>;
} = {
  text: {
    TYPE: textBlock.TYPE,
    emptyBlock: textBlock.emptyBlock,
    parseBlock: textBlock.parseBlock,
    BlockEditor: TextBlockEditor,
  },
  iframe: {
    TYPE: iframeBlock.TYPE,
    emptyBlock: iframeBlock.emptyBlock,
    parseBlock: iframeBlock.parseBlock,
    BlockEditor: iframeBlock.IframeBlockEditor,
  },
  html: {
    TYPE: htmlBlock.TYPE,
    emptyBlock: htmlBlock.emptyBlock,
    parseBlock: htmlBlock.parseBlock,
    BlockEditor: htmlBlock.HtmlBlockEditor,
  },
  timeline: {
    TYPE: timelineBlock.TYPE,
    emptyBlock: timelineBlock.emptyBlock,
    parseBlock: timelineBlock.parseBlock,
    BlockEditor: timelineBlock.TimelineBlockEditor,
  },
  icon: {
    TYPE: iconBlock.TYPE,
    emptyBlock: iconBlock.emptyBlock,
    parseBlock: iconBlock.parseBlock,
    BlockEditor: iconBlock.IconBlockEditor,
  },
  aggregate: {
    TYPE: aggregateBlock.TYPE,
    emptyBlock: aggregateBlock.emptyBlock,
    parseBlock: aggregateBlock.parseBlock,
    BlockEditor: aggregateBlock.AggregateBlockEditor,
  },
  moment: {
    TYPE: momentBlock.TYPE,
    emptyBlock: momentBlock.emptyBlock,
    parseBlock: momentBlock.parseBlock,
    BlockEditor: momentBlock.MomentBlockEditor,
  },
  cta: {
    TYPE: ctaBlock.TYPE,
    emptyBlock: ctaBlock.emptyBlock,
    parseBlock: ctaBlock.parseBlock,
    BlockEditor: ctaBlock.CtaBlockEditor,
  },
  hero: {
    TYPE: "hero",
    emptyBlock: emptyHeroBlock,
    parseBlock: (v) => parseTyped("hero", v),
    BlockEditor: HeroBlockEditor,
  },
  profile: {
    TYPE: "profile",
    emptyBlock: emptyProfileBlock,
    parseBlock: (v) => parseTyped("profile", v),
    BlockEditor: ProfileBlockEditor,
  },
  heading: {
    TYPE: "heading",
    emptyBlock: emptyHeadingBlock,
    parseBlock: (v) => parseTyped("heading", v),
    BlockEditor: HeadingBlockEditor,
  },
  liveText: {
    TYPE: "liveText",
    emptyBlock: emptyLiveTextBlock,
    parseBlock: (v) => parseTyped("liveText", v),
    BlockEditor: LiveTextBlockEditor,
  },
  gallery: {
    TYPE: "gallery",
    emptyBlock: emptyGalleryBlock,
    parseBlock: (v) => parseTyped("gallery", v),
    BlockEditor: GalleryBlockEditor,
  },
  moments: {
    TYPE: "moments",
    emptyBlock: emptyMomentsBlock,
    parseBlock: (v) => parseTyped("moments", v),
    BlockEditor: MomentsBlockEditor,
  },
  updateFrequency: {
    TYPE: "updateFrequency",
    emptyBlock: emptyUpdateFrequencyBlock,
    parseBlock: (v) => parseTyped("updateFrequency", v),
    BlockEditor: UpdateFrequencyBlockEditor,
  },
  siteStats: {
    TYPE: "siteStats",
    emptyBlock: emptySiteStatsBlock,
    parseBlock: (v) => parseTyped("siteStats", v),
    BlockEditor: SiteStatsBlockEditor,
  },
  featuredPhoto: {
    TYPE: "featuredPhoto",
    emptyBlock: emptyFeaturedPhotoBlock,
    parseBlock: (v) => parseTyped("featuredPhoto", v),
    BlockEditor: FeaturedPhotoBlockEditor,
  },
  divider: {
    TYPE: "divider",
    emptyBlock: emptyDividerBlock,
    parseBlock: (v) => parseTyped("divider", v),
    BlockEditor: DividerBlockEditor,
  },
  media: {
    TYPE: "media",
    emptyBlock: emptyMediaBlock,
    parseBlock: (v) => parseTyped("media", v),
    BlockEditor: MediaBlockEditor,
  },
  linkGrid: {
    TYPE: "linkGrid",
    emptyBlock: emptyLinkGridBlock,
    parseBlock: (v) => parseTyped("linkGrid", v),
    BlockEditor: LinkGridBlockEditor,
  },
  callout: {
    TYPE: "callout",
    emptyBlock: emptyCalloutBlock,
    parseBlock: (v) => parseTyped("callout", v),
    BlockEditor: CalloutBlockEditor,
  },
  faq: {
    TYPE: "faq",
    emptyBlock: emptyFaqBlock,
    parseBlock: (v) => parseTyped("faq", v),
    BlockEditor: FaqBlockEditor,
  },
  banner: {
    TYPE: "banner",
    emptyBlock: emptyBannerBlock,
    parseBlock: (v) => parseTyped("banner", v),
    BlockEditor: BannerBlockEditor,
  },
  marquee: {
    TYPE: "marquee",
    emptyBlock: emptyMarqueeBlock,
    parseBlock: (v) => parseTyped("marquee", v),
    BlockEditor: MarqueeBlockEditor,
  },
  showcaseStrip: {
    TYPE: "showcaseStrip",
    emptyBlock: emptyShowcaseStripBlock,
    parseBlock: (v) => parseTyped("showcaseStrip", v),
    BlockEditor: ShowcaseStripBlockEditor,
  },
};

export function pageBlockLabel(type: PageBlockType): string {
  return PAGE_BLOCK_TYPE_LABELS[type];
}

export function emptyPageBlock(type: PageBlockType): PageBlock {
  return PAGE_BLOCK_MODULES[type].emptyBlock();
}

export function PageBlockEditor({
  block,
  onChange,
}: {
  block: PageBlock;
  onChange: (next: PageBlock) => void;
}): ReactNode {
  switch (block.type) {
    case "text":
      return createElement(TextBlockEditor, { block, onChange });
    case "iframe":
      return createElement(iframeBlock.IframeBlockEditor, { block, onChange });
    case "html":
      return createElement(htmlBlock.HtmlBlockEditor, { block, onChange });
    case "timeline":
      return createElement(timelineBlock.TimelineBlockEditor, {
        block,
        onChange,
      });
    case "icon":
      return createElement(iconBlock.IconBlockEditor, { block, onChange });
    case "aggregate":
      return createElement(aggregateBlock.AggregateBlockEditor, {
        block,
        onChange,
      });
    case "moment":
      return createElement(momentBlock.MomentBlockEditor, { block, onChange });
    case "cta":
      return createElement(ctaBlock.CtaBlockEditor, { block, onChange });
    case "hero":
      return createElement(HeroBlockEditor, { block, onChange });
    case "profile":
      return createElement(ProfileBlockEditor, { block, onChange });
    case "heading":
      return createElement(HeadingBlockEditor, { block, onChange });
    case "liveText":
      return createElement(LiveTextBlockEditor, { block, onChange });
    case "gallery":
      return createElement(GalleryBlockEditor, { block, onChange });
    case "moments":
      return createElement(MomentsBlockEditor, { block, onChange });
    case "updateFrequency":
      return createElement(UpdateFrequencyBlockEditor, { block, onChange });
    case "siteStats":
      return createElement(SiteStatsBlockEditor, { block, onChange });
    case "featuredPhoto":
      return createElement(FeaturedPhotoBlockEditor, { block, onChange });
    case "divider":
      return createElement(DividerBlockEditor, { block, onChange });
    case "media":
      return createElement(MediaBlockEditor, { block, onChange });
    case "linkGrid":
      return createElement(LinkGridBlockEditor, { block, onChange });
    case "callout":
      return createElement(CalloutBlockEditor, { block, onChange });
    case "faq":
      return createElement(FaqBlockEditor, { block, onChange });
    case "banner":
      return createElement(BannerBlockEditor, { block, onChange });
    case "marquee":
      return createElement(MarqueeBlockEditor, { block, onChange });
    case "showcaseStrip":
      return createElement(ShowcaseStripBlockEditor, { block, onChange });
  }
}

export const PAGE_BLOCK_ADD_OPTIONS = PAGE_BLOCK_TYPES.map((type) => ({
  type,
  label: PAGE_BLOCK_TYPE_LABELS[type],
}));
