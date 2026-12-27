"use client";

import * as React from "react";

import { useScrollingDown } from "@/hooks/use-scrolling-down";
import { navBehaviorMeta, type NavBehavior } from "@/lib/settings/chrome";
import { NAV_SHELL_CLASSES } from "@/lib/settings/nav-layout";
import { cn } from "@/lib/utils";

/**
 * 滚动行为的示意图。
 *
 * 一块会自动来回滚动的小「页面」，页头在里面按选中的行为活动 —— 吸顶的不动、自动
 * 隐藏的随滚动方向收放、悬浮的是一张浮起来的圆角卡片、静态的跟着内容滚走。
 *
 * ── 关键：它跑的是真页头的那份类名 ──────────────────────────────────────
 * 下面 `NAV_SHELL_CLASSES[behavior]` 就是 `site-header.tsx` 外层用的同一张表，
 * 滚动方向的判断也走同一个 `useScrollingDown`。抄一份「长得像」的实现会便宜一点，
 * 但示意图存在的全部意义就是「所见即将是所得」；一旦两处走散，它就会开始演示一个
 * 站点上并不存在的行为，而且没人会发现。
 *
 * ── 为什么是真的滚动，而不是动画位移 ────────────────────────────────────
 * `position: sticky` 只在真正的滚动容器里生效 —— 给内容加 `transform` 是骗不过它的。
 * 所以这里让演示区真的可滚动（滚动条藏起来），再用脚本驱动 `scrollTop`。这样四种
 * 行为在演示里的表现，与它们在真页面上的表现来自同一套 CSS 机制。
 *
 * 唯一按比例缩小的是尺寸（页头 8 而非 14、阈值 20 而非 96），见各自的常量。
 */

/** 一个来回的时长。慢一点，才看得清「收起」与「重新出现」那两下。 */
const CYCLE_MS = 7000;

/** 演示的滚动范围只有一百多像素，阈值要跟着缩放，否则页头滚过大半程才开始收。 */
const PREVIEW_THRESHOLD = 20;

/** 模拟正文的行宽，看起来像一段排过版的文字。 */
const LINE_WIDTHS = [92, 100, 78, 96, 64, 100, 88, 72, 100, 58];

export function NavBehaviorPreview({ behavior }: { behavior: NavBehavior }) {
  const viewport = React.useRef<HTMLDivElement>(null);

  const hidden = useScrollingDown(behavior === "auto-hide", {
    target: viewport,
    threshold: PREVIEW_THRESHOLD,
  });

  useAutoScroll(viewport);

  const meta = navBehaviorMeta(behavior);
  const floating = behavior === "floating";

  return (
    <figure className="space-y-2">
      <div
        ref={viewport}
        // 纯装饰：含义由下面那行文字和旁边的下拉框说明。让它进无障碍树只会多出一堆
        // 读不出信息的空盒子。
        aria-hidden
        className={cn(
          "relative select-none overflow-y-auto overscroll-contain rounded-lg bg-background",
          // 藏掉滚动条：它是脚本驱动的演示，不是给人拖的。滚轮事件也交给页面本身，
          // 免得鼠标划过这里时页面滚不动。
          "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          "h-48",
        )}
      >
        <div className="relative flex min-h-[200%] flex-col">
          <div
            /*
              底色与真页头同一个机制：上色的元素带 data-nav-surface，颜色由
              globals.css 的滚动时间线驱动。演示区本身是 overflow-y-auto 的滚动
              容器，scroll() 因此解析到该盒子，同一份规则自动在此再演一遍。
            */
            data-nav-surface={floating ? undefined : ""}
            className={cn(
              // 真页头的外层类名，原样使用。
              NAV_SHELL_CLASSES[behavior],
              hidden && "-translate-y-full",
            )}
          >
            <div
              data-nav-surface={floating ? "" : undefined}
              className={cn(
                "flex h-8 items-center gap-2 px-3",
                // 悬浮时此处才是卡片本身 —— 与真页头一样，其余三种的边框在外层上。
                // 尺寸等比缩小，但圆角、边框、玻璃质感保持一致。
                floating &&
                  "rounded-lg border border-border shadow-sm backdrop-blur-xl",
              )}
            >
              <span className="size-2.5 shrink-0 rounded-sm bg-foreground/80" />
              <span className="h-1.5 w-10 shrink-0 rounded-full bg-foreground/30" />
              <span className="ml-auto flex shrink-0 items-center gap-1.5">
                <span className="h-1.5 w-5 rounded-full bg-foreground/20" />
                <span className="h-1.5 w-5 rounded-full bg-foreground/20" />
                <span className="size-3 rounded-full bg-foreground/20" />
              </span>
            </div>
          </div>

          <div className="flex-1 space-y-1.5 p-3">
            {LINE_WIDTHS.map((width, index) => (
              <span
                key={index}
                className="block h-1.5 rounded-full bg-muted-foreground/20"
                style={{ width: `${width}%` }}
              />
            ))}
          </div>
        </div>
      </div>

      <figcaption className="text-[11px] leading-relaxed text-muted-foreground">
        <span className="font-medium text-foreground/70">{meta?.label}</span>
        {"。"}
        {meta?.description}
      </figcaption>
    </figure>
  );
}

/**
 * 让演示区自己来回滚。
 *
 * 用余弦缓动而不是线性往返：余弦在两端的速度为 0，于是它会在顶和底自然地各停一下，
 * 而不是「啪」地掉头 —— 而掉头那一下（页头收起、又重新出现）正是最该看清楚的时候。
 *
 * 尊重「减少动态效果」：那种设置下不自动滚，停在顶部。四种行为的差别此时只能从外形
 * 看出来（悬浮是圆角卡片、静态会随内容滚走），这是可接受的降级 —— 一个会自己动的
 * 装饰块对前庭敏感的人并不友好。
 */
function useAutoScroll(ref: React.RefObject<HTMLDivElement | null>) {
  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    /*
     * 重新声明成一个非空的常量，而不是直接用上面那个。
     *
     * `ref.current` 的收窄只在外层作用域有效 —— `tick` 是一个会被反复调用的闭包，
     * 编译器不肯把一个「可能已经变了」的读取结果当成非空传进去（ref.current 确实
     * 可以在任何时候被 React 改掉）。
     */
    const viewport: HTMLDivElement = element;

    let frame = 0;
    let start: number | null = null;

    function tick(now: number) {
      if (start === null) start = now;

      const phase = ((now - start) % CYCLE_MS) / CYCLE_MS;
      const range = viewport.scrollHeight - viewport.clientHeight;

      viewport.scrollTop = ((1 - Math.cos(2 * Math.PI * phase)) / 2) * range;
      frame = requestAnimationFrame(tick);
    }

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ref]);
}
