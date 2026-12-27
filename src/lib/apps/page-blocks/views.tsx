import "server-only";

import { createElement, type ReactNode } from "react";

import { AggregateBlockView } from "./aggregate-block-view";
import type { PageBlock } from "./contract";
import { CtaBlockView } from "./cta-block";
import { FeaturedPhotoBlockView } from "./featured-photo-view";
import {
  CalloutBlockView,
  DividerBlockView,
  FaqBlockView,
  LinkGridBlockView,
  MediaBlockView,
} from "./general-blocks-view";
import {
  GalleryBlockView,
  HeadingBlockView,
  HeroBlockView,
  LiveTextBlockView,
  MomentsBlockView,
  ProfileBlockView,
  UpdateFrequencyBlockView,
} from "./home-blocks-view";
import { HtmlBlockView } from "./html-block";
import { IconBlockView } from "./icon-block";
import { IframeBlockView } from "./iframe-block";
import { MomentBlockView } from "./moment-block-view";
import {
  BannerBlockView,
  MarqueeBlockView,
  ShowcaseStripBlockView,
} from "./showcase-blocks-view";
import { SiteStatsBlockView } from "./site-stats-view";
import { TextBlockView } from "./text-block-view";
import { TimelineBlockView } from "./timeline-block";

/** 前台块视图的中央分派（服务端 `server-only`）。 */
export function PageBlockView({ block }: { block: PageBlock }): ReactNode {
  switch (block.type) {
    case "text":
      return createElement(TextBlockView, { block });
    case "iframe":
      return createElement(IframeBlockView, { block });
    case "html":
      return createElement(HtmlBlockView, { block });
    case "timeline":
      return createElement(TimelineBlockView, { block });
    case "icon":
      return createElement(IconBlockView, { block });
    case "aggregate":
      return createElement(AggregateBlockView, { block });
    case "moment":
      return createElement(MomentBlockView, { block });
    case "cta":
      return createElement(CtaBlockView, { block });
    case "hero":
      return createElement(HeroBlockView, { block });
    case "profile":
      return createElement(ProfileBlockView, { block });
    case "heading":
      return createElement(HeadingBlockView, { block });
    case "liveText":
      return createElement(LiveTextBlockView, { block });
    case "gallery":
      return createElement(GalleryBlockView, { block });
    case "moments":
      return createElement(MomentsBlockView, { block });
    case "updateFrequency":
      return createElement(UpdateFrequencyBlockView, { block });
    case "siteStats":
      return createElement(SiteStatsBlockView, { block });
    case "featuredPhoto":
      return createElement(FeaturedPhotoBlockView, { block });
    case "divider":
      return createElement(DividerBlockView, { block });
    case "media":
      return createElement(MediaBlockView, { block });
    case "linkGrid":
      return createElement(LinkGridBlockView, { block });
    case "callout":
      return createElement(CalloutBlockView, { block });
    case "faq":
      return createElement(FaqBlockView, { block });
    case "banner":
      return createElement(BannerBlockView, { block });
    case "marquee":
      return createElement(MarqueeBlockView, { block });
    case "showcaseStrip":
      return createElement(ShowcaseStripBlockView, { block });
  }
}
