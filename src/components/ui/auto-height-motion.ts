"use client";

import { animate, useReducedMotion } from "motion/react";
import * as React from "react";

import { EASE, motionDurationMs } from "@/lib/motion";

/**
 * 高度随内容变化的容器：内容变高或变矮时，由 Motion 执行一次高度过渡，而非跳变。
 *
 * 解决的问题：弹窗先渲染骨架、后替换为真内容时，高度通常不同——从「三行灰块」到
 * 「整段正文」的变化只发生在一帧内，观感为窗体闪动与错位。弹窗内容中的图片加载
 * 完成（高度被撑开）时，问题相同。
 *
 * CSS 的 `transition: height` 对 `height: auto` 不生效，因此该逻辑只能在 JS 内
 * 测量。此处使用 Motion 的 `animate()`：测量旧高度与新高度，将高度由旧值过渡至
 * 新值，结束后清除内联高度，使布局重新回到「按内容撑开」状态。
 *
 * 采用 ResizeObserver 而非在内容变化处手动调用：高度变化来源较多（骨架换真内容、
 * 图片加载、字段错误文案出现）。若在每处调用，一旦遗漏某处即回归为跳变，且难以
 * 定位遗漏位置。观察容器自身尺寸即可在一处集中处理。
 *
 * 三条边界：
 *   1. 窗口宽度变化不播放动画：该变化属响应式重排，非内容变化；播放会造成界面抖动。
 *   2. `prefers-reduced-motion` 下直接跳变（`useReducedMotion`）。
 *   3. 动画期间设置 `overflow: hidden`，否则新内容会在高度展开前溢出容器。
 *
 * 结束回调同时清空内联高度与 overflow：仅清空一项会使下一次测量得到错误的中间态。
 */
export function useAutoHeightMotion<T extends HTMLElement>() {
  const ref = React.useRef<T | null>(null);
  const reduceMotion = useReducedMotion();

  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;

    let previousHeight = element.offsetHeight;
    let previousWidth = element.offsetWidth;
    let animating = false;
    let controls: ReturnType<typeof animate> | null = null;

    const observer = new ResizeObserver(() => {
      const nextHeight = element.offsetHeight;
      const nextWidth = element.offsetWidth;

      // 宽度变化视为响应式重排，高度变化视为内容变化；前者不作为动画理由。
      if (nextWidth !== previousWidth) {
        previousWidth = nextWidth;
        previousHeight = nextHeight;
        return;
      }

      if (animating || Math.abs(nextHeight - previousHeight) < 2) return;

      const from = previousHeight;
      const to = nextHeight;
      previousHeight = to;

      if (reduceMotion) return;

      animating = true;
      element.style.overflow = "hidden";

      controls = animate(
        element,
        { height: [`${from}px`, `${to}px`] },
        {
          duration: motionDurationMs("--duration-slow", 300) / 1000,
          ease: EASE.entrance,
        },
      );

      void controls.finished
        .then(() => {
          element.style.height = "";
          element.style.overflow = "";
          animating = false;
          previousHeight = element.offsetHeight;
        })
        .catch(() => {
          // 被 stop() 打断（卸载、或下一次变化）：清掉内联值即可。
          element.style.height = "";
          element.style.overflow = "";
          animating = false;
        });
    });

    observer.observe(element);

    return () => {
      observer.disconnect();
      controls?.stop();
      element.style.height = "";
      element.style.overflow = "";
    };
  }, [reduceMotion]);

  return ref;
}
