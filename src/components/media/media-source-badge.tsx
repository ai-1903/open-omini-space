import { CloudIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * 圆形云朵角标：标记字节来自外部链接的行，而不是本站上传。
 *
 * 用圆形悬浮角标而不是文字标签：角标要压在图块右下角，可用宽度只有几十像素，一个词
 * 会把图挤掉。云朵与「上传到对象存储」的图标是同一个，因此含义稳定。
 *
 * 形状参照 `age-mask.tsx` 里的警示角标（同一套尺寸与描边），不另立一套。
 */
export type MediaSource = "upload" | "external";

/**
 * 从一行媒体里读来源。认不出来按上传处理。
 *
 * 读成宽松形状而不是直接 `media.source`：来源列的取值将来可能增补（例如再分一档
 * 「从别处导入」），而角标的判据始终只有一条 —— 是不是 external。认不出来的取值
 * 按上传处理，方向与该列默认值一致。
 */
export function mediaSourceOf(item: unknown): string {
  const source = (item as { source?: unknown } | null)?.source;
  return typeof source === "string" ? source : "upload";
}

export function MediaSourceBadge({
  source,
  label = "外部链接",
  className,
}: {
  /**
   * 来源列取值。写成宽松的 `string`：迁移落定之前该列仍可能是别的拼法，
   * 而角标的判据只有「是不是 external」一项。
   */
  source: string;
  label?: string;
  className?: string;
}) {
  if (source !== "external") return null;

  return (
    <span
      title={label}
      aria-label={label}
      className={cn(
        "pointer-events-none absolute right-1.5 bottom-1.5 grid size-6 place-items-center rounded-full border border-border/60 bg-background/90 text-muted-foreground shadow-sm backdrop-blur-sm",
        className,
      )}
    >
      <CloudIcon aria-hidden className="size-3.5" />
    </span>
  );
}
