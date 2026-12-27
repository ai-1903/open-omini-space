import { cn } from "@/lib/utils";

/**
 * 平台与视频规格的小图标。
 *
 * 图标文件位于 `public/static/icons/`，单套、行内 `currentColor`。用 CSS 遮罩取用
 * 图形、用 `bg-current` 上色：颜色自动跟随所在文字，因此浅色与深色主题共用同一份
 * 文件，不需要深浅两版。
 *
 * 遮罩只取图形的透明度，图形本身画了什么颜色不参与显示。图标因此始终是单色，
 * 与相邻文字同色 —— 放在封面、列表行或详情里都保持可读。
 */
export function RomanceMediaIcon({
  src,
  className,
}: {
  src: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-4 shrink-0 bg-current", className)}
      style={{
        maskImage: `url(${src})`,
        WebkitMaskImage: `url(${src})`,
        maskSize: "contain",
        WebkitMaskSize: "contain",
        maskRepeat: "no-repeat",
        WebkitMaskRepeat: "no-repeat",
        maskPosition: "center",
        WebkitMaskPosition: "center",
      }}
    />
  );
}
