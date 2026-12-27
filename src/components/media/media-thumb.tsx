"use client";

import { ImageOffIcon } from "lucide-react";
import * as React from "react";

import { useMediaUrl } from "@/lib/media/url";
import { cn } from "@/lib/utils";

/** 封面比例由容器约束；绝对定位的媒体不参与高度计算，加载前后保持相同尺寸。 */
export function MediaThumb({ media, className, aspect = "photo", playback = false }: {
  media: { url: string; mimeType: string } | null;
  className?: string;
  aspect?: "photo" | "video";
  playback?: boolean;
}) {
  const url = useMediaUrl(media?.url);
  const [failedUrl, setFailedUrl] = React.useState<string | null>(null);
  const failed = media !== null && failedUrl === media.url;
  const placeholder = media === null || failed;
  return (
    <div className={cn("relative shrink-0 overflow-hidden rounded-md border border-border/70 bg-muted", aspect === "video" ? "aspect-video" : "aspect-[4/3]", className)}>
      {placeholder ? (
        <span role={failed ? "img" : undefined} aria-label={failed ? "封面加载失败" : undefined} className="absolute inset-0 flex items-center justify-center text-muted-foreground">
          <ImageOffIcon className="size-4" aria-hidden />
        </span>
      ) : media.mimeType.startsWith("video/") ? (
        <video key={media.url} src={url} muted playsInline preload="metadata" autoPlay={playback} loop={playback}
          onError={() => setFailedUrl(media.url)} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- 运行时媒体地址可能来自外部存储
        <img key={media.url} src={url} alt="" loading="lazy"
          onError={() => setFailedUrl(media.url)} className="absolute inset-0 h-full w-full object-cover" />
      )}
    </div>
  );
}
