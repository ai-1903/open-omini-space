import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * 文章页正文上方的提示条。
 *
 * ── 一叠，而不是几条 ────────────────────────────────────────────────────
 * 这些提示（过期、延伸阅读、技术参与说明、适龄、自定义横幅、摘要）结构相同，只是语气
 * 不同，而且**连成一叠**显示：条目之间用一道分割线分开，整叠的上下两端不加线。几条各自
 * 成块的提示堆在一起会被读成几件互不相干的事；连成一片之后，它们才像是同一段「读前
 * 须知」。
 *
 * 分割线归 `BannerStack`，因为它管的是「条目之间」，而不是某一条自己 —— 让每条在自己
 * 头上画一道线，首条就会多出一道悬空的线，而首条有没有线取决于它自己判断不出的事情。
 *
 * ── 为什么没有底色，也没有侧边粗线 ──────────────────────────────────────
 * 早先每条都带一块淡色底加一道左侧粗边，靠颜色把「这是警告 / 这是提示」铺满整条。问题是
 * 一叠五六条时，那几块底色本身就变成了页面里最重的东西 —— 读者还没看到正文，先被一片
 * 色块拦住了；而其中大多数（延伸阅读、摘要、技术参与说明）根本不是什么需要警觉的事。
 *
 * 现在语气只由**图标与图标的颜色**承担：一个图标足够说明性质，也足够让「过期提醒」在
 * 一叠里跳出来，而整块区域回到与正文同样的白底。这样提示条读起来是一段文字，而不是一
 * 组告示牌。
 *
 * ── 颜色来自语义色变量 ──────────────────────────────────────────────────
 * 站主在「外观 → 色彩」里换了配色，这些图标跟着变。写死色值的话，一个把品牌色设成深紫
 * 的站点会让橙色警告变得很突兀。
 */

/**
 * 横幅的语气。
 *
 * 一份是**六个语义角色**（note / success / warning / caution / important /
 * neutral），另一份是它们的同义名 —— 调用点各有各的叫法（`info`、`tip`、
 * `danger`、`error`），硬统一成一套要改十几个调用点，而那几个词本身并没有歧义。
 * 同义名与正名指向**同一个变量**，所以不存在两套说法。
 */
export type BannerTone =
  | "note"
  | "info"
  | "success"
  | "tip"
  | "warning"
  | "caution"
  | "danger"
  | "error"
  | "important"
  | "neutral";

/**
 * 语气 → 语义色。
 *
 * 与适龄遮罩用的是同一套映射（见 `components/media/age-mask.tsx`）—— 一处改、两处跟着改，
 * 由 `scripts/probe-semantic-colors.ts` 钉住：「黄 = 需要注意」「红 = 危险」这件事在站点里
 * 只该有一套说法。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 早先这张表是错的，三处都错（站主 2026-09-13 报的）
 * ══════════════════════════════════════════════════════════════════════════
 *
 *     warning: "var(--caution)"      ← 「警告」和「危险」都成了红色，分不出来
 *     info:    "var(--important)"    ← 「提示」成了紫色（而兜底 CSS 里又是蓝的）
 *     danger:  "var(--destructive)"  ← 绕过语义色另走一套，用户在设置里改不动它
 *
 * 根因是这张表**按变量名猜色相**，而变量名与色相当时并不一致。现在每个 tone 直接
 * 指向它对应的那一个语义变量，色相由 `SEMANTIC_TOKENS` 的默认值定义（GitHub 那套）。
 *
 * `neutral` 用的是语义灰 `--neutral`，不再是前景灰 —— 后者是正文用的，画一个十几像素的
 * 图标会淡到几乎看不见，而且用户在「外观 → 色彩」里改不到它。
 */
const TONE_COLOR: Record<BannerTone, string> = {
  note: "var(--note)",
  info: "var(--note)",

  success: "var(--success)",
  tip: "var(--success)",

  warning: "var(--warning)",

  caution: "var(--caution)",
  danger: "var(--caution)",
  error: "var(--caution)",

  important: "var(--important)",

  neutral: "var(--neutral)",
};

/**
 * 一叠提示条。
 *
 * `divide-y` 给「除第一个之外」的每个子元素加一条上边框，于是分割线自然只出现在条目
 * 之间。条件是 `null` 的那些提示不产生 DOM 节点，所以「这一篇只有两条提示」时不会留下
 * 空行或多余的线 —— 不需要在这里先数一遍有几条。
 *
 * ── 内边距为什么在这一层而不是每一条里 ──────────────────────────────────
 * 早先每条自己带 `pl-3.5`，因为它自己有一块底色和一道边线 —— 内边距是属于那个盒子内部
 * 的事。底色与边线拿掉之后，块的存在感只剩分割线，此时内边距若还留在每条里，分割线就会
 * 比它分开的内容宽出一截，看着像线画错了地方。
 *
 * 提到这一层，行与线共用同一个左边缘，整块要么一起缩进、要么全宽，不会各走各的。
 */
export function BannerStack({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn("divide-y divide-border/60 px-4 empty:hidden", className)}
    >
      {children}
    </div>
  );
}

export function Banner({
  tone = "info",
  icon,
  children,
  className,
}: {
  tone?: BannerTone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    /*
      上下内边距由这一条自己出，首尾两条再各自去掉靠外的那一半 —— 整叠上面接着标题组、
      下面接着分割线，两头本来就有间距，再加一层会显得那两处特别空。

      没有 `bg-*`，也没有 `border-l-*`：语气全部交给左边的图标。见文件开头的说明。
    */
    <div
      className={cn(
        "flex items-start gap-3 py-3 first:pt-0 last:pb-0",
        className,
      )}
    >
      {icon ? (
        <span
          aria-hidden
          className="mt-0.5 shrink-0"
          style={{ color: TONE_COLOR[tone] }}
        >
          {icon}
        </span>
      ) : null}

      {/* `text-sm` 在这里而不是外层：图标不该跟着正文的字号走。 */}
      <div className="min-w-0 flex-1 text-sm leading-relaxed text-muted-foreground">
        {children}
      </div>
    </div>
  );
}
