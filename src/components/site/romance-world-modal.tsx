"use client";

import { motion, useReducedMotion } from "motion/react";
import * as React from "react";
import { lockPageScroll } from "@/lib/browser-scroll-lock";
import { createPortal } from "react-dom";

import { EASE } from "@/lib/motion";

/**
 * 「世界」主题的详情弹层。
 *
 * 磁贴本身只做按下压反馈；弹窗脱离磁贴、在屏幕中心以水平旋转动画展开，关闭时
 * 反向转出。海报贴上、胶带与标签闪层由内容层负责。
 *
 * 页面滚动锁、Escape、遮罩点击、焦点与减弱动效均在本组件内显式处理。
 */

const MAX_WIDTH = 420;
const ENTER_S = 0.5;
const EXIT_S = 0.36;

type WorldFlipModalProps = {
  open: boolean;
  onClose: () => void;
  label: string;
  children: React.ReactNode;
};

export function WorldFlipModal({ open, onClose, label, children }: WorldFlipModalProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const [mounted, setMounted] = React.useState(open);
  const closeRef = React.useRef<HTMLButtonElement | null>(null);

  /* 打开时挂载；关闭后等反向旋转放完再卸载。 */
  React.useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 打开时保持挂载以播放进场，关闭后延迟卸载
      setMounted(true);
      return;
    }

    if (!mounted) return;
    const timer = window.setTimeout(
      () => setMounted(false),
      reduceMotion ? 160 : (EXIT_S + 0.1) * 1000,
    );

    return () => window.clearTimeout(timer);
  }, [mounted, open, reduceMotion]);

  React.useEffect(() => {
    if (!mounted) return;
    const releaseScroll = lockPageScroll();
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      releaseScroll();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [mounted]);

  React.useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, open]);

  if (typeof document === "undefined") return null;
  if (!mounted && !open) return null;

  const panel = (
    <div className="absolute inset-0 flex items-center justify-center p-4">
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        initial={reduceMotion ? false : { opacity: 0, rotateY: -84, scale: 0.9 }}
        animate={
          open
            ? { opacity: 1, rotateY: 0, scale: 1 }
            : { opacity: 0, rotateY: 84, scale: 0.94 }
        }
        transition={
          reduceMotion
            ? { duration: 0.15 }
            : { duration: open ? ENTER_S : EXIT_S, ease: EASE.entrance }
        }
        style={{
          width: `min(${MAX_WIDTH}px, calc(100vw - 2rem))`,
          maxHeight: "85dvh",
          transformPerspective: 1400,
        }}
        className="romance-world-modal relative flex flex-col overflow-hidden"
      >
        <button
          ref={closeRef}
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className="romance-world-close absolute right-3 top-3 z-30 grid size-8 place-items-center rounded-full backdrop-blur focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--rw-accent)"
        >
          <svg viewBox="0 0 24 24" aria-hidden className="size-4">
            <path
              d="M6 6l12 12M18 6L6 18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>
        {children}
      </motion.div>
    </div>
  );

  return createPortal(
    <motion.div
      className="romance-world-scope fixed inset-0 z-[100]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reduceMotion ? 0.15 : 0.2 }}
    >
      <div
        aria-hidden
        onClick={onClose}
        className="romance-world-scrim absolute inset-0 backdrop-blur-[20px]"
      />
      {panel}
    </motion.div>,
    document.body,
  );
}
