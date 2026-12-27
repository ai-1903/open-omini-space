import { iconSources, type IconSlot, type SiteIcons } from "@/lib/settings/chrome";
import { mediaUrl } from "@/lib/media/url";
import { cn } from "@/lib/utils";

/**
 * 站名旁边那个小图标。
 *
 * ── 哪一张、以及没有时显示什么 ──────────────────────────────────────────
 * 两个问题都交给 `iconSources()` 回答（同步开关与两个方向的回退都在那里，页头和
 * 页脚必须给出同一个答案）。这里只处理它返回的空串：退回用 CSS 画的那个小方块。
 *
 * 那个方块本来就是这个位置上一直存在的东西 —— 在那之前它是「还没有图标的占位符」，
 * 现在它是「没有配置时的回退」。这一字之差是有意的：升级之后页头页脚看起来应该和
 * 升级前一模一样，而不是因为一个没人配过的新设置项而变形。
 *
 * ── 深浅色怎么切 ────────────────────────────────────────────────────────
 * 两张 `<img>` 交给 CSS 的 `dark:` 变体去挑，而不是在 JS 里读一遍主题再决定渲染哪张。
 * 前者在首屏就是对的，后者要先 hydrate 才能知道该显示什么 —— 那会在深色模式下闪一下
 * 浅色的图。`theme-toggle.tsx` 的日/月图标用的是同一套办法。
 *
 * 两张图相同时只渲染一个：这既省掉一次没有意义的请求，也是「同步到浅色模式」打开时
 * 天然走到的分支。
 *
 * ── 为什么是原生 `<img>` 而不是 `next/image` ────────────────────────────
 * 地址来自设置，可能是管理员填的任意外站 URL，而 `next/image` 要求远端主机预先登记
 * 在 `remotePatterns` 里。这与站内头像、自定义社交图标、Hero 的背景是同一个决定。
 */
export function SiteIcon({
  icons,
  slot,
  baseUrl,
  className,
  markClassName,
  dotClassName,
}: {
  icons: SiteIcons;
  slot: IconSlot;
  /** 站点地址；用于把上传图标的相对路径解析成完整地址。 */
  baseUrl?: string;
  /** 图标本身的尺寸。 */
  className?: string;
  /** 回退方块的尺寸与圆角。 */
  markClassName?: string;
  /** 回退方块里那个小点的尺寸与圆角。 */
  dotClassName?: string;
}) {
  const sources = iconSources(icons, slot);
  const lightSrc = mediaUrl(sources.light, baseUrl);
  const darkSrc = mediaUrl(sources.dark, baseUrl);

  if (!lightSrc) {
    return (
      <span
        aria-hidden
        className={cn(
          "grid shrink-0 place-items-center bg-foreground text-background",
          markClassName,
        )}
      >
        <span className={cn("bg-background", dotClassName)} />
      </span>
    );
  }

  if (lightSrc === darkSrc) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- 见上面的说明
      <img
        src={lightSrc}
        alt=""
        // 站点图标多为透明底，`object-contain` 才不会把它裁掉。
        className={cn("shrink-0 object-contain", className)}
      />
    );
  }

  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- 见上面的说明 */}
      <img
        src={lightSrc}
        alt=""
        className={cn("shrink-0 object-contain dark:hidden", className)}
      />
      {/* eslint-disable-next-line @next/next/no-img-element -- 见上面的说明 */}
      <img
        src={darkSrc}
        alt=""
        className={cn("hidden shrink-0 object-contain dark:block", className)}
      />
    </>
  );
}
