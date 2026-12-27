"use client";

import { cn } from "@/lib/utils";

/**
 * 上传中的单一圆环。
 *
 * 只画一个环，不带文字：上传进行中时按钮上的「上传中…」既占宽度又在长文件名旁显得
 * 吵，而进度本身才是要传达的信息。环用 SVG 的 stroke-dasharray 画出缺口，配合
 * `animate-spin` 形成连续转动；颜色继承 currentColor，跟随按钮的语义色。
 *
 * 读屏软件拿到的是 `role="status"` 里的隐藏文案，不依赖图形。
 */
export function UploadRing({
  label = "上传中",
  className,
}: {
  /** 读屏文案，例如「正在上传 2 个文件」。 */
  label?: string;
  className?: string;
}) {
  return (
    <span role="status" className={cn("inline-flex shrink-0", className)}>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        className="size-4 animate-spin"
      >
        <circle
          cx="12"
          cy="12"
          r="9"
          stroke="currentColor"
          strokeOpacity="0.25"
          strokeWidth="3"
        />
        <circle
          cx="12"
          cy="12"
          r="9"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="16 40"
        />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}
