"use client";

import { useReducedMotion } from "motion/react";
import * as React from "react";

import { motionDurationMs } from "@/lib/motion";

/**
 * 正文高度框：增高即时跟随，收缩按动效层令牌补间。
 *
 * 为什么需要一层。正文的自然高度由内容决定，删除一段文字时浏览器在一帧内
 * 完成重排，页面高度随之跳变。该组件在收缩前把旧高度写回，再补间到新高度；
 * 增高仍然直接落到 auto，打字不会因为动画而落后于输入。
 *
 * 时长与缓动都走既有令牌：时长由 `motionDurationMs` 读取 `--duration-base`，
 * 缓动由 CSS 的 `--ease-standard` 给出，不写裸值，也不用会过冲的弹簧。
 * 展开不设补间：逐行输入必须即时，`--duration-slow` 的 300ms 档不参与高度
 * 变化。若将来为非输入性展开加补间，从该 token 取时长。
 *
 * 收缩期间保持光标所在块的顶边不动。删除内容会让页面在重排后变矮；若视口
 * 停在下半段，浏览器会为保持滚动位置而移动内容，光标随之跳走。补间前记录
 * 光标所在块，动画每一帧按该块的位移反向滚动，把顶边控制在 1px 以内。
 *
 * 两个边界。单次收缩超过 480px 时直接完成并补偿一次：一屏以上的位移用
 * 200ms 补间，中间态会长时间停在一半的位置。系统偏好减弱动效时同样直接
 * 完成，位置补偿照常执行。
 */
const COLLAPSE_DURATION_FALLBACK_MS = 200;
const COLLAPSE_JUMP_PX = 480;
const HEIGHT_EPSILON_PX = 0.5;
const COMPENSATION_EPSILON_PX = 1;

type Anchor = {
  element: HTMLElement;
  top: number;
};

const BLOCK_SELECTOR =
  "p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th";

function blockOf(node: Node, root: HTMLElement): HTMLElement | null {
  const element =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;

  if (element === null || !root.contains(element)) return null;

  const block = element.closest(BLOCK_SELECTOR);
  return block instanceof HTMLElement && root.contains(block) ? block : element;
}

function anchorAt(root: HTMLElement): Anchor | null {
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0) return null;

  const range = selection.getRangeAt(0);
  const element = blockOf(range.startContainer, root);
  if (element === null) return null;

  return { element, top: element.getBoundingClientRect().top };
}

export function EditorHeightFrame({
  contentRef,
  children,
}: {
  contentRef: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}) {
  const frameRef = React.useRef<HTMLDivElement | null>(null);
  const lastHeightRef = React.useRef<number | null>(null);
  const pendingAnchorRef = React.useRef<Anchor | null>(null);
  const activeAnchorRef = React.useRef<Anchor | null>(null);
  const animationRef = React.useRef<{ cancel: () => void } | null>(null);
  const reduceMotion = useReducedMotion() ?? false;

  React.useEffect(() => {
    const frame = frameRef.current;
    const content = contentRef.current;

    if (frame === null || content === null) return;

    let disposed = false;

    const stopAnimation = () => {
      animationRef.current?.cancel();
      animationRef.current = null;
    };

    const setAuto = () => {
      frame.style.transition = "none";
      frame.style.height = "auto";
      frame.style.overflow = "";
    };

    const compensate = (anchor: Anchor) => {
      if (!anchor.element.isConnected) return;

      for (let pass = 0; pass < 2; pass += 1) {
        const shift = anchor.element.getBoundingClientRect().top - anchor.top;
        if (Math.abs(shift) <= COMPENSATION_EPSILON_PX) return;
        window.scrollBy(0, shift);
      }
    };

    const rememberAnchor = () => {
      if (animationRef.current !== null) return;
      pendingAnchorRef.current = anchorAt(content);
    };

    const startCollapse = (
      start: number,
      end: number,
      anchor: Anchor | null,
    ) => {
      const target =
        anchor !== null && anchor.element.isConnected ? anchor : null;

      frame.style.transition = "none";
      frame.style.overflow = "hidden";
      frame.style.height = `${start}px`;
      // 写入起始高度后强制一次布局，补间才有可用的起点。
      void frame.offsetHeight;

      if (target !== null) compensate(target);

      const duration = motionDurationMs(
        "--duration-base",
        COLLAPSE_DURATION_FALLBACK_MS,
      );
      const grace = motionDurationMs("--duration-instant", 100);

      let frameRequest = 0;
      let fallbackTimer = 0;

      const cancel = () => {
        window.cancelAnimationFrame(frameRequest);
        window.clearTimeout(fallbackTimer);
        frame.removeEventListener("transitionend", onTransitionEnd);
        animationRef.current = null;
      };

      const finish = () => {
        if (animationRef.current?.cancel !== cancel) return;

        cancel();
        frame.style.transition = "none";
        frame.style.height = "auto";
        frame.style.overflow = "";
        lastHeightRef.current = content.getBoundingClientRect().height;
        if (target !== null) compensate(target);
        activeAnchorRef.current = null;
      };

      const onTransitionEnd = (event: TransitionEvent) => {
        if (event.target === frame && event.propertyName === "height") {
          finish();
        }
      };

      const move = () => {
        if (target !== null) compensate(target);
        frameRequest = window.requestAnimationFrame(move);
      };

      animationRef.current = { cancel };
      activeAnchorRef.current = target;
      frame.addEventListener("transitionend", onTransitionEnd);
      frame.style.transitionProperty = "height";
      frame.style.transitionDuration = `${duration}ms`;
      frame.style.transitionTimingFunction = "var(--ease-standard)";
      frame.style.height = `${end}px`;
      fallbackTimer = window.setTimeout(finish, duration + grace);
      if (target !== null) frameRequest = window.requestAnimationFrame(move);
    };

    const observer = new ResizeObserver(() => {
      if (disposed) return;

      const next = content.getBoundingClientRect().height;
      const previous = lastHeightRef.current;
      const pending = pendingAnchorRef.current;
      pendingAnchorRef.current = null;

      if (previous === null) {
        lastHeightRef.current = next;
        return;
      }

      const animating = animationRef.current !== null;
      const start = animating ? frame.getBoundingClientRect().height : previous;

      if (Math.abs(next - start) < HEIGHT_EPSILON_PX) {
        lastHeightRef.current = next;
        return;
      }

      if (next > start) {
        stopAnimation();
        setAuto();
        lastHeightRef.current = next;
        activeAnchorRef.current = null;
        return;
      }

      const anchor =
        pending ?? (animating ? activeAnchorRef.current : null);
      const delta = start - next;

      stopAnimation();

      if (reduceMotion || delta > COLLAPSE_JUMP_PX) {
        setAuto();
        lastHeightRef.current = next;
        if (anchor !== null && anchor.element.isConnected) compensate(anchor);
        activeAnchorRef.current = null;
        return;
      }

      startCollapse(start, next, anchor);
    });

    content.addEventListener("beforeinput", rememberAnchor, true);

    lastHeightRef.current = content.getBoundingClientRect().height;
    observer.observe(content);

    return () => {
      disposed = true;
      observer.disconnect();
      content.removeEventListener("beforeinput", rememberAnchor, true);
      stopAnimation();
      pendingAnchorRef.current = null;
      activeAnchorRef.current = null;
      setAuto();
    };
  }, [contentRef, reduceMotion]);

  return <div ref={frameRef}>{children}</div>;
}
