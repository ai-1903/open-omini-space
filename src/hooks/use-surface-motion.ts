"use client";

import * as React from "react";

import { surfaceDurationMs } from "@/lib/motion";

/**
 * 让一个弹层按自己的尺寸决定动画时长。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它解决的是「同一个时长看起来快慢不同」
 * ══════════════════════════════════════════════════════════════════════════
 * 全站九个覆盖层此前用的是同一批时长（100 到 150ms）。结果是小气泡看着「啪一下」、
 * 整屏弹层看着「太急了」—— 而它们都没错，错的是「一个数适用于所有尺寸」这个前提。
 * 换算的道理写在 `lib/motion.ts` 的 `surfaceDurationMs` 上面。
 *
 * ── 为什么是 JS 而不是纯 CSS ────────────────────────────────────────────
 * 换算要用到**元素的尺寸**，而 CSS 里拿不到「自己有多大」。容器查询能给到宽度，但
 * 两件事让它走不通：一是 `container-type: size` 会让容器不再按内容撑开（位置器会塌），
 * 二是 CSS 的 `calc()` 不允许「长度 ÷ 长度 = 数字」，长度乘不出时间来。硬要绕
 * （`tan(atan2())` 那个技巧能拿到比值）会得到一行没人看得懂的代码，而收益只是省掉
 * 一次测量。
 *
 * 所以这里量一次。**只量这一次** —— 弹层在打开时尺寸就定了，不做 ResizeObserver。
 *
 * ── 时机 ────────────────────────────────────────────────────────────────
 * 用 `useLayoutEffect`：它在 DOM 变更之后、浏览器绘制之前同步跑完，所以变量在入场
 * 动画的第一帧之前就已经写好了。晚一步（放到 `useEffect`）会有一帧用的是兜底时长，
 * 表现为「快弹层慢了一帧」—— 很轻微，但正好是这一项要消灭的东西。
 *
 * ⚠️ 量的是 `offsetWidth` / `offsetHeight`，**不是** `getBoundingClientRect()`。
 * 后者含 transform，而入场动画正在缩放这个元素 —— 量到的会是「动画中的尺寸」，于是
 * 时长自己依赖自己（缩放越大、量到越小、时长越短）。布局尺寸没有这个问题。
 *
 * ── 兜底 ────────────────────────────────────────────────────────────────
 * 量不到（尺寸为 0、服务端、或者 JS 没跑到）时**什么都不写**，CSS 那份兜底值接管
 * （见 `motion.css` 的 `--surface-duration`）。所以最坏情况只是「退回统一的时长」，
 * 不会没动画。
 */
export function useSurfaceMotion<T extends HTMLElement>() {
  const ref = React.useRef<T | null>(null);

  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    const width = element.offsetWidth;
    const height = element.offsetHeight;
    if (width === 0 || height === 0) return;

    element.style.setProperty(
      "--surface-duration",
      `${surfaceDurationMs(width, height, "enter")}ms`,
    );
    element.style.setProperty(
      "--surface-duration-exit",
      `${surfaceDurationMs(width, height, "exit")}ms`,
    );
  }, []);

  return ref;
}
