"use client";

import { ArrowLeftIcon, ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { cn } from "@/lib/utils";

import type {
  PageBannerBlock,
  PageMarqueeBlock,
  PageShowcaseStripBlock,
} from "./contract";

/* 1. 通栏视觉横幅（Banner · g2-a 编辑画册风）                                   */

export function BannerBlockView({ block }: { block: PageBannerBlock }) {
  const isSurface = block.backgroundMode === "surface";
  const isImage = block.backgroundMode === "image" && block.image.trim() !== "";
  const isDarkSurface = !isSurface;

  const customGradient = block.gradient.trim();
  const bgStyle: React.CSSProperties | undefined =
    block.backgroundMode === "gradient" && customGradient !== ""
      ? { background: customGradient }
      : undefined;

  return (
    <section
      style={bgStyle}
      className={cn(
        "relative w-full overflow-hidden py-14 sm:py-20",
        isSurface
          ? "border-y border-border/70 bg-muted/40 text-foreground"
          : "bg-gradient-to-br from-neutral-950 via-neutral-900 to-neutral-800 text-white",
      )}
    >
      {isImage ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={block.image.trim()}
            alt=""
            className="absolute inset-0 size-full object-cover"
          />
          <div
            aria-hidden
            className="absolute inset-0 bg-black"
            style={{ opacity: Math.max(0, Math.min(0.9, block.overlayOpacity / 100)) }}
          />
        </>
      ) : null}

      <div className="relative z-10 mx-auto w-full max-w-[60.5rem] px-4 sm:px-6">
        {block.eyebrow.trim() ? (
          <p
            className={cn(
              "text-[11px] uppercase tracking-[0.14em]",
              isDarkSurface ? "text-white/70" : "text-muted-foreground",
            )}
          >
            {block.eyebrow.trim()}
          </p>
        ) : null}

        {block.title.trim() ? (
          <h2 className="mt-2 max-w-2xl text-balance text-2xl font-semibold tracking-tight sm:text-4xl">
            {block.title.trim()}
          </h2>
        ) : null}

        {block.description.trim() ? (
          <p
            className={cn(
              "mt-3 max-w-xl text-pretty text-sm leading-relaxed sm:text-base",
              isDarkSurface ? "text-white/80" : "text-muted-foreground",
            )}
          >
            {block.description.trim()}
          </p>
        ) : null}

        {block.buttons.length > 0 ? (
          <div className="mt-6 flex flex-wrap items-center gap-3">
            {block.buttons.map((btn) => {
              const href = btn.href.trim();
              if (!btn.label.trim() || !href) return null;

              const isExternal = /^https?:\/\//i.test(href);
              const cls = cn(
                "inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-sm font-medium transition-opacity hover:opacity-90",
                btn.variant === "primary"
                  ? isDarkSurface
                    ? "bg-white text-neutral-950"
                    : "bg-foreground text-background"
                  : isDarkSurface
                    ? "border border-white/30 text-white hover:bg-white/10"
                    : "border border-border bg-card text-foreground hover:bg-muted",
              );

              if (isExternal) {
                return (
                  <a
                    key={btn.id}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cls}
                  >
                    {btn.label}
                  </a>
                );
              }

              return (
                <Link key={btn.id} href={href} className={cls}>
                  {btn.label}
                </Link>
              );
            })}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/* 2. 通栏滚动展示带（Marquee · g2-a 细线白底胶囊）                              */

const SPEED_DURATION: Record<PageMarqueeBlock["speed"], string> = {
  slow: "44s",
  normal: "28s",
  fast: "16s",
};

export function MarqueeBlockView({ block }: { block: PageMarqueeBlock }) {
  if (block.items.length === 0) return null;

  const renderPill = (
    item: PageMarqueeBlock["items"][number],
    keySuffix: string,
  ) => {
    const inner = (
      <span className="inline-flex h-8 shrink-0 items-center gap-2 rounded-full border border-border/70 bg-card px-3.5 text-xs font-medium text-foreground">
        {item.image.trim() ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={item.image.trim()}
            alt=""
            className="size-4 rounded-full object-cover"
          />
        ) : null}
        <span>{item.label}</span>
      </span>
    );

    const href = item.href.trim();
    if (!href) {
      return <span key={`${item.id}-${keySuffix}`}>{inner}</span>;
    }

    if (/^https?:\/\//i.test(href)) {
      return (
        <a
          key={`${item.id}-${keySuffix}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="transition-opacity hover:opacity-80"
        >
          {inner}
        </a>
      );
    }

    return (
      <Link
        key={`${item.id}-${keySuffix}`}
        href={href}
        className="transition-opacity hover:opacity-80"
      >
        {inner}
      </Link>
    );
  };

  return (
    <div className="group w-full overflow-hidden border-y border-border/60 bg-muted/30 py-3.5">
      <style>{`
        @keyframes icerya-marquee-left {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        @keyframes icerya-marquee-right {
          0% { transform: translateX(-50%); }
          100% { transform: translateX(0); }
        }
      `}</style>
      <div
        className={cn(
          "flex w-max items-center gap-2.5 motion-reduce:w-full motion-reduce:flex-wrap motion-reduce:justify-center motion-reduce:px-4 motion-reduce:[animation:none!important]",
          block.pauseOnHover && "group-hover:[animation-play-state:paused]",
        )}
        style={{
          animation: `${block.direction === "right" ? "icerya-marquee-right" : "icerya-marquee-left"} ${SPEED_DURATION[block.speed]} linear infinite`,
        }}
      >
        {block.items.map((item) => renderPill(item, "a"))}
        <div
          aria-hidden
          className="flex items-center gap-2.5 motion-reduce:hidden"
        >
          {block.items.map((item) => renderPill(item, "b"))}
        </div>
      </div>
    </div>
  );
}

/* 3. 通栏横向画廊（ShowcaseStrip · 左缘对齐常规版心，右侧通栏，左滑直达视口左缘）  */

const ASPECT_CLASS: Record<PageShowcaseStripBlock["aspect"], string> = {
  landscape: "w-[280px] sm:w-[320px] aspect-[4/3]",
  square: "w-[240px] sm:w-[272px] aspect-square",
  portrait: "w-[220px] sm:w-[250px] aspect-[3/4]",
};

export function ShowcaseStripBlockView({
  block,
}: {
  block: PageShowcaseStripBlock;
}) {
  const trackRef = React.useRef<HTMLDivElement | null>(null);

  if (block.items.length === 0) return null;

  function scrollByStep(direction: -1 | 1): void {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * Math.max(280, Math.round(el.clientWidth * 0.55)),
      behavior: "smooth",
    });
  }

  return (
    <section className="w-full">
      <div className="mx-auto mb-4 flex w-full max-w-[60.5rem] items-end justify-between gap-4 px-4 sm:px-6">
        <div className="min-w-0">
          {block.title.trim() ? (
            <h3 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              {block.title.trim()}
            </h3>
          ) : null}
          {block.subtitle.trim() ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {block.subtitle.trim()}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="向左滚动画廊"
            onClick={() => scrollByStep(-1)}
            className="inline-flex size-8 items-center justify-center rounded-full border border-border/70 bg-card text-foreground transition-colors hover:bg-muted"
          >
            <ArrowLeftIcon className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="向右滚动画廊"
            onClick={() => scrollByStep(1)}
            className="inline-flex size-8 items-center justify-center rounded-full border border-border/70 bg-card text-foreground transition-colors hover:bg-muted"
          >
            <ArrowRightIcon className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      {/*
        关键几何：轨道铺满整个视口宽度（w-full overflow-x-auto），通过动态左内边距让
        scrollLeft=0 时首张卡片左缘与 60.5rem 常规版心左缘精确对齐；向右滚动查看右侧内容时，
        左侧卡片自然越过版心线直达视口最左边缘消失，不做居中对齐也不在版心左侧裁切。
      */}
      <div
        ref={trackRef}
        className="flex w-full gap-3.5 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{
          paddingInlineStart:
            "max(1rem, calc((100% - 60.5rem) / 2 + 1.5rem))",
          paddingInlineEnd: "1.5rem",
        }}
      >
        {block.items.map((item) => {
          const cardInner = (
            <figure
              className={cn(
                "group relative m-0 shrink-0 overflow-hidden rounded-xl border border-border/70 bg-muted/30",
                ASPECT_CLASS[block.aspect],
              )}
            >
              {item.image.trim() ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={item.image.trim()}
                  alt={item.title || "画廊图片"}
                  loading="lazy"
                  className="absolute inset-0 size-full object-cover transition-transform duration-(--duration-slower) ease-entrance group-hover:scale-[1.03] motion-reduce:transition-none"
                />
              ) : null}
              <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/10 to-transparent" />
              <figcaption className="absolute inset-x-0 bottom-0 p-4 text-white">
                {item.title.trim() ? (
                  <span className="block truncate text-sm font-semibold">
                    {item.title.trim()}
                  </span>
                ) : null}
                {item.subtitle.trim() ? (
                  <span className="mt-0.5 block truncate text-xs text-white/80">
                    {item.subtitle.trim()}
                  </span>
                ) : null}
              </figcaption>
            </figure>
          );

          const href = item.href.trim();
          if (!href) {
            return <div key={item.id}>{cardInner}</div>;
          }

          if (/^https?:\/\//i.test(href)) {
            return (
              <a
                key={item.id}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0"
              >
                {cardInner}
              </a>
            );
          }

          return (
            <Link key={item.id} href={href} className="shrink-0">
              {cardInner}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
