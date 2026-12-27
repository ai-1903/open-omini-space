"use client";

import { XIcon } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { ShotOnBadgeFor } from "@/components/site/shot-on-badge";
import { lockPageScroll } from "@/lib/browser-scroll-lock";
import { useMediaUrl } from "@/lib/media/url";
import { cn } from "@/lib/utils";

import type { PageFeaturedPhotoAspect } from "./contract";

export type FeaturedPhotoExifDisplay = {
  camera?: string;
  focalLength?: string;
  aperture?: string;
  shutter?: string;
  iso?: string;
};

const ASPECT_CLASS: Record<PageFeaturedPhotoAspect, string> = {
  auto: "",
  "16:9": "aspect-video",
  "3:2": "aspect-[3/2]",
  "4:3": "aspect-[4/3]",
};

function formatExifLine(exif: FeaturedPhotoExifDisplay): string {
  const parts: string[] = [];
  if (exif.focalLength?.trim()) parts.push(exif.focalLength.trim());
  if (exif.aperture?.trim()) parts.push(exif.aperture.trim());
  if (exif.shutter?.trim()) parts.push(exif.shutter.trim());
  if (exif.iso?.trim()) {
    const rawIso = exif.iso.trim();
    parts.push(/^iso\s/i.test(rawIso) ? rawIso : `ISO ${rawIso}`);
  }
  return parts.join(" · ");
}

/**
 * 高级照片前台展示组件：
 * - 单张照片呈精致摄影集画框，支持原图比例或固定画幅；
 * - 悬停时底部浮现柔和深色渐变，居中展示机型（联动 appearance.showShotOn 显示 Apple 图标）与拍摄参数；
 * - 无任何 EXIF 信息时不渲染空黑底渐变；
 * - 点击可进入简洁全屏光箱查看原图。
 */
export function FeaturedPhotoClient({
  mediaUrl,
  alt,
  caption,
  aspectRatio = "auto",
  exif,
  showExif = true,
  showShotOn = true,
  enableLightbox = true,
}: {
  mediaUrl: string;
  alt: string;
  caption?: string;
  aspectRatio?: PageFeaturedPhotoAspect;
  exif: FeaturedPhotoExifDisplay;
  showExif?: boolean;
  showShotOn?: boolean;
  enableLightbox?: boolean;
}) {
  const resolvedSrc = useMediaUrl(mediaUrl);
  const [open, setOpen] = React.useState(false);

  const camera = exif.camera?.trim() ?? "";
  const paramLine = formatExifLine(exif);
  const hasExifOverlay = showExif && (camera !== "" || paramLine !== "");

  React.useEffect(() => {
    if (!open) return;
    const unlock = lockPageScroll();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unlock();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!resolvedSrc) return null;

  const isCropped = aspectRatio !== "auto";

  const frameContent = (
    <div
      className={cn(
        "group relative w-full overflow-hidden rounded-2xl border border-border/70 bg-muted/30 shadow-sm ring-1 ring-foreground/5",
        ASPECT_CLASS[aspectRatio],
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- 来源为站内媒体或外部地址 */}
      <img
        src={resolvedSrc}
        alt={alt}
        loading="lazy"
        className={cn(
          "block w-full transition-transform duration-500 ease-out group-hover:scale-[1.015] motion-reduce:transition-none motion-reduce:group-hover:scale-100",
          isCropped ? "h-full object-cover" : "h-auto",
        )}
      />

      {hasExifOverlay ? (
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center justify-end bg-gradient-to-t from-black/80 via-black/40 to-transparent px-6 pb-5 pt-16 text-center text-white opacity-0 transition-opacity duration-300 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none",
          )}
        >
          {camera !== "" ? (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <span className="text-sm font-medium tracking-wide text-white/95 drop-shadow-sm sm:text-[15px]">
                {camera}
              </span>
              <ShotOnBadgeFor
                cameraModel={camera}
                enabled={showShotOn}
                className="text-white/80"
              />
            </div>
          ) : null}

          {paramLine !== "" ? (
            <p className="mt-1 font-mono text-xs tracking-wider text-white/80 tabular-nums drop-shadow-sm sm:text-[13px]">
              {paramLine}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <figure className="w-full space-y-2.5">
      {enableLightbox ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={alt ? `查看大图：${alt}` : "查看大图"}
          className="block w-full cursor-zoom-in rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          {frameContent}
        </button>
      ) : (
        frameContent
      )}

      {caption?.trim() ? (
        <figcaption className="text-center text-xs text-muted-foreground">
          {caption.trim()}
        </figcaption>
      ) : null}

      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={alt || "照片预览"}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/92 p-4 backdrop-blur-sm sm:p-8"
            >
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭大图"
                className="fixed top-4 right-4 z-10 inline-flex size-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:top-6 sm:right-6"
              >
                <XIcon className="size-5" />
              </button>

              <div
                onClick={(event) => event.stopPropagation()}
                className="flex max-h-full max-w-6xl flex-col items-center gap-4"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={resolvedSrc}
                  alt={alt}
                  className="max-h-[82dvh] max-w-full rounded-xl object-contain shadow-2xl"
                />
                {hasExifOverlay || caption?.trim() ? (
                  <div className="space-y-1 text-center text-white">
                    {caption?.trim() ? (
                      <p className="text-sm text-white/90">{caption.trim()}</p>
                    ) : null}
                    {camera !== "" ? (
                      <div className="flex items-center justify-center gap-2 text-xs text-white/80">
                        <span>{camera}</span>
                        <ShotOnBadgeFor
                          cameraModel={camera}
                          enabled={showShotOn}
                          className="text-white/75"
                        />
                      </div>
                    ) : null}
                    {paramLine !== "" ? (
                      <p className="font-mono text-xs tracking-wider text-white/65 tabular-nums">
                        {paramLine}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </figure>
  );
}
