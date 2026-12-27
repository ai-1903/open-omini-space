"use client";

import * as React from "react";

import { useMediaUrl } from "@/lib/media/url";
import { cn } from "@/lib/utils";

import type {
  HeroAdaptiveTitleConfig,
  HeroCustomLayer,
  PageHeroBlock,
} from "./contract";

/**
 * 将相对 1440px 设计基准宽的像素值转换为全屏一致视觉比例的 CSS `clamp + cqi` 表达式。
 * 例如 v=64 映射为 clamp(16px, 4.444cqi, 96px)，桌面与移动端留白比例协调。
 */
export function responsivePaddingCss(v: number): string {
  const safe = Math.max(0, Math.min(320, Number.isFinite(v) ? v : 0));
  if (safe === 0) return "0px";
  const minPx = Math.round(safe * 0.35);
  const cqi = (safe / 14.4).toFixed(3);
  const maxPx = Math.round(safe * 1.25);
  return `clamp(${minPx}px, ${cqi}cqi, ${maxPx}px)`;
}

/**
 * 自适应标题无级字号映射：
 * - 基于 1440px 基准宽等比映射 `fontSize / 14.4 * 1cqi`；
 * - 大屏与小笔记本屏保持严格等比；
 * - 更窄屏幕结合字符数上限保护与 `whitespace-nowrap`，防止意外换行或横向溢出。
 */
export function responsiveTitleFontCss(
  fontSize: number,
  charLength: number,
): string {
  const safe = Math.max(12, Math.min(320, Number.isFinite(fontSize) ? fontSize : 48));
  const cqi = (safe / 14.4).toFixed(3);
  const effectiveChars = Math.max(2, charLength);
  // 粗略按单字符占宽约 0.85em 估算窄屏安全字号上限，确保不换行也不撑破容器
  const fitCqi = (88 / effectiveChars).toFixed(3);
  return `min(${cqi}cqi, ${fitCqi}cqi, ${safe}px)`;
}

const REDUCE_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

const subscribeReduceMotion = (notify: () => void) => {
  if (typeof window === "undefined") return () => {};
  const media = window.matchMedia(REDUCE_MOTION_QUERY);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
};

const getReduceMotionSnapshot = () =>
  typeof window !== "undefined" &&
  window.matchMedia(REDUCE_MOTION_QUERY).matches;

function useReduceMotion(): boolean {
  return React.useSyncExternalStore(
    subscribeReduceMotion,
    getReduceMotionSnapshot,
    () => false,
  );
}

const JUSTIFY_CLASS: Record<HeroAdaptiveTitleConfig["justify"], string> = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
  evenly: "justify-evenly",
};

const ALIGN_CLASS: Record<HeroAdaptiveTitleConfig["align"], string> = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
};

function HeroLayerMedia({
  layer,
  sanitizedSvgUrl,
  scrollProgress,
  reduceMotion,
}: {
  layer: HeroCustomLayer;
  sanitizedSvgUrl?: string | null;
  scrollProgress: number;
  reduceMotion: boolean;
}) {
  const mediaSrc = useMediaUrl(layer.src);
  const src = layer.kind === "svg" ? sanitizedSvgUrl : mediaSrc;
  if (!src || layer.visible === false) return null;

  const translateY = reduceMotion ? 0 : (scrollProgress - 0.5) * layer.parallax * 1.2;

  const mediaClass = cn(
    "size-full transition-transform duration-500 ease-out motion-reduce:transition-none",
    layer.objectFit === "contain" ? "object-contain" : "object-cover",
    layer.hoverScale && !reduceMotion && "group-hover/hero:scale-[1.05]",
  );

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{
        opacity: Math.max(0, Math.min(100, layer.opacity)) / 100,
        transform: `translate3d(0, ${translateY.toFixed(1)}px, 0)`,
        willChange: layer.parallax > 0 && !reduceMotion ? "transform" : undefined,
      }}
    >
      {layer.kind === "video" ? (
        <video
          src={src}
          autoPlay={!reduceMotion}
          muted
          loop
          playsInline
          className={mediaClass}
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className={mediaClass} />
      )}
    </div>
  );
}

/**
 * 升级版全屏 Hero 客户端视图：
 * 承接视频背景（含占位图）、清洗后 SVG 背景、自定义多图层（视差 + 悬停放大）、
 * 无级自适应四周边距，以及自适应标题（Auto Layout 多元素与眉标 Badge）。
 */
export function HeroAdvancedView({
  block,
  sanitizedSvg,
  sanitizedSvgLayerUrls,
  posterImageUrl,
  isDarkBackdrop = true,
  fallbackPosterContent,
}: {
  block: PageHeroBlock;
  sanitizedSvg: string | null;
  sanitizedSvgLayerUrls: Record<string, string | null>;
  posterImageUrl?: string;
  /** 用于自适应标题 color="auto" 时的明暗对比度决策。 */
  isDarkBackdrop?: boolean;
  /** 当 surfaceMode !== "adaptiveTitle" 时，由服务端传入既有海报内容节点。 */
  fallbackPosterContent?: React.ReactNode;
}) {
  const sectionRef = React.useRef<HTMLElement>(null);
  const [scrollProgress, setScrollProgress] = React.useState(0.5);
  const reduceMotion = useReduceMotion();

  const resolvedVideoUrl = useMediaUrl(block.videoUrl ?? "");
  const resolvedPosterUrl = useMediaUrl(posterImageUrl ?? "");

  const hasParallaxLayers =
    block.backgroundKind === "layers" &&
    (block.layers?.some((l) => l.visible !== false && l.parallax > 0) ?? false);

  React.useEffect(() => {
    if (!hasParallaxLayers || reduceMotion) return;
    let rafId = 0;

    const update = () => {
      rafId = 0;
      const el = sectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const total = window.innerHeight + rect.height;
      const progress = total > 0 ? (window.innerHeight - rect.top) / total : 0.5;
      setScrollProgress(Math.max(0, Math.min(1, progress)));
    };

    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [hasParallaxLayers, reduceMotion]);

  const padding = block.padding;
  const paddingStyle: React.CSSProperties = padding
    ? {
        paddingTop: responsivePaddingCss(padding.top),
        paddingRight: responsivePaddingCss(padding.right),
        paddingBottom: responsivePaddingCss(padding.bottom),
        paddingLeft: responsivePaddingCss(padding.left),
      }
    : {};

  const backgroundKind = block.backgroundKind ?? "image";
  const adaptive = block.adaptiveTitle;
  const autoColorClass = isDarkBackdrop ? "text-white" : "text-foreground";

  return (
    <section
      ref={sectionRef}
      style={{ containerType: "inline-size", ...paddingStyle }}
      className="group/hero relative isolate flex min-h-[78dvh] w-full flex-col justify-center overflow-hidden bg-muted/40"
    >
      {/* 背景层 */}
      {backgroundKind === "video" && resolvedVideoUrl ? (
        reduceMotion && block.useImageAsPoster && resolvedPosterUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={resolvedPosterUrl}
            alt=""
            aria-hidden
            className="pointer-events-none absolute inset-0 size-full object-cover"
          />
        ) : (
          <video
            src={resolvedVideoUrl}
            poster={
              block.useImageAsPoster && resolvedPosterUrl
                ? resolvedPosterUrl
                : undefined
            }
            autoPlay
            muted
            loop
            playsInline
            aria-hidden
            className="pointer-events-none absolute inset-0 size-full object-cover"
          />
        )
      ) : null}

      {backgroundKind === "svg" && sanitizedSvg ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 [&>svg]:size-full [&>svg]:object-cover"
          dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
        />
      ) : null}

      {backgroundKind === "layers" && block.layers && block.layers.length > 0 ? (
        <div aria-hidden className="pointer-events-none absolute inset-0">
          {block.layers.map((layer) => (
            <HeroLayerMedia
              key={layer.id}
              layer={layer}
              sanitizedSvgUrl={sanitizedSvgLayerUrls[layer.id]}
              scrollProgress={scrollProgress}
              reduceMotion={reduceMotion}
            />
          ))}
        </div>
      ) : null}

      {backgroundKind === "image" && resolvedPosterUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={resolvedPosterUrl}
          alt=""
          aria-hidden
          className="pointer-events-none absolute inset-0 size-full object-cover"
        />
      ) : null}

      {/* 前景表面内容 */}
      {block.surfaceMode === "adaptiveTitle" && adaptive ? (
        <div
          className={cn(
            "relative z-10 flex size-full flex-1",
            adaptive.direction === "row" ? "flex-row" : "flex-col",
            JUSTIFY_CLASS[adaptive.justify],
            ALIGN_CLASS[adaptive.align],
          )}
          style={{
            gap: responsivePaddingCss(adaptive.gap),
          }}
        >
          {adaptive.items.map((item) => {
            const isAutoColor = !item.color || item.color === "auto";
            const customColorStyle = isAutoColor ? undefined : { color: item.color };

            if (item.kind === "badge") {
              return (
                <span
                  key={item.id}
                  className={cn(
                    "inline-flex shrink-0 items-center rounded-full border px-3.5 py-1 whitespace-nowrap backdrop-blur-md",
                    isAutoColor && autoColorClass,
                    isDarkBackdrop
                      ? "border-white/30 bg-white/15"
                      : "border-foreground/20 bg-foreground/5",
                  )}
                  style={{
                    fontSize: responsiveTitleFontCss(
                      item.fontSize,
                      item.text.length + 4,
                    ),
                    fontWeight: item.fontWeight,
                    ...customColorStyle,
                  }}
                >
                  {item.text}
                </span>
              );
            }

            return (
              <div
                key={item.id}
                className={cn(
                  "font-heading leading-[1.08] tracking-tight whitespace-nowrap",
                  isAutoColor && autoColorClass,
                )}
                style={{
                  fontSize: responsiveTitleFontCss(
                    item.fontSize,
                    item.text.length,
                  ),
                  fontWeight: item.fontWeight,
                  ...customColorStyle,
                }}
              >
                {item.text}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="relative z-10 w-full">{fallbackPosterContent}</div>
      )}
    </section>
  );
}
