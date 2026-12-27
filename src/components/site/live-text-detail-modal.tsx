"use client";

import { XIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as React from "react";
import { createPortal } from "react-dom";

import { LiveTextDetailBody } from "@/components/site/live-text-detail-body";
import type { LiveTextDetailView } from "@/lib/live-text/detail-view";
import { useAutoHeightMotion } from "@/components/ui/auto-height-motion";
import { loadLiveTextDetailAction } from "@/lib/actions/live-text-view";
import { EASE, motionDurationMs } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * 一条一言的详情浮窗。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它从卡片那一位放大出来，关掉时缩回原位
 * ══════════════════════════════════════════════════════════════════════════
 * 打开它的那一处把它自己那枚卡片的 `getBoundingClientRect()` 交进来，这里据此算出
 * 两个数：
 *
 *   · **起点缩放** —— 卡片宽度 ÷ 浮窗宽度。卡片与浮窗的宽度之比就是那一趟缩放，
 *     所以它是「这一张卡片长大成浮窗」，而不是一个固定的 0.9 淡入。
 *   · **变换原点** —— 卡片中心相对**视口中心**的偏移。浮窗终态是居中的，所以
 *     它自己那个中心就是视口中心，原点因此能在浮窗还没排版时就算出来。
 *
 * 关闭时反向播同一组值，所以是缩回**它来的那一张**卡片，不是缩回屏幕中间。
 *
 * ── 圆角在整趟动画里都不变 ──────────────────────────────────────────────
 * ⚠️ 带圆角的那一层就是**被缩放的那一层**（面板自己 `rounded-2xl` + `overflow-hidden`），
 * 所以半径跟着一起缩放、全程都在，不会在中途塌成直角。要是把圆角放在内层、让外层
 * 缩放，或者反过来去动画 `width`/`height`，就会看到角在动画中途变方 —— 那正是
 * 要避开的。
 *
 * 卡片也是 `rounded-2xl`，所以起点的圆角与卡片**本来就是同一个值**，接得上。
 *
 * 动画全部由 Motion 驱动（0.40）。
 * 遮罩模糊、骨架换真内容、窗体高度变化均不再交给 CSS 动画：CSS 的
 * `transition: height` 对 `auto` 不生效，而高度跳变正是「内容更新后窗体闪动」的来源。
 *
 * ── 骨架屏 ──────────────────────────────────────────────────────────────
 * 数据是**点开之后才取**的（契约把卡片与详情分成两个函数，就是为了不把详情一起捞出来），
 * 所以从点开到拿到内容之间有一段空档，那段用骨架屏占位。
 *
 * ⚠️ 骨架块一律用 `animate-pulse` **类名**，不读设置：站主那个开关已经挂在
 * `<html data-skeleton="on|off">` 上，`globals.css` 那条规则接管了剩下的事
 * （关掉时 `animation: none; opacity: 0`，留白但不消失）。在这里再读一次设置值会有
 * 两个来源，而两个来源迟早会不一致 —— 表现成「设置关了、这里还在闪」。
 */

/** 浮窗宽度。与 `feedback/modal.tsx` 的 `lg` 档同一个值（`max-w-3xl`）。 */
const PANEL_MAX_WIDTH = 768;

/** 外层内边距，`p-3` / `sm:p-6`。算可用宽度时要扣掉。 */
const VIEWPORT_GUTTER = 32;

/** 起点缩放的下限 —— 卡片极窄时不至于缩成一个点。 */
const MIN_SCALE = 0.2;

type Origin = { scale: number; x: number; y: number };

/**
 * 从卡片的矩形推出起点缩放与变换原点。
 *
 * 拿不到视口（服务端、或者还没挂载）时给一个中性的值：缩放 1、原点居中。
 * 那样动画退化成一次淡入，**而不是不播**。
 */
function originFrom(rect: DOMRect | null): Origin {
  if (rect === null || typeof window === "undefined") {
    return { scale: 1, x: 0, y: 0 };
  }

  const viewportWidth = window.innerWidth;
  const panelWidth = Math.min(PANEL_MAX_WIDTH, viewportWidth - VIEWPORT_GUTTER);
  if (panelWidth <= 0) return { scale: 1, x: 0, y: 0 };

  return {
    scale: Math.max(rect.width / panelWidth, MIN_SCALE),
    x: rect.left + rect.width / 2 - viewportWidth / 2,
    y: rect.top + rect.height / 2 - window.innerHeight / 2,
  };
}

export function LiveTextDetailModal({
  id,
  rect,
  onClose,
}: {
  id: string;
  /** 触发它的那枚卡片的矩形。见上面那段。 */
  rect: DOMRect | null;
  onClose: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const [detail, setDetail] = React.useState<LiveTextDetailView | null>(null);
  const [failed, setFailed] = React.useState(false);

  const origin = React.useMemo(() => originFrom(rect), [rect]);

  const enterSeconds = reduceMotion
    ? 0
    : motionDurationMs("--duration-slow", 300) / 1000;
  const exitSeconds = reduceMotion
    ? 0
    : motionDurationMs("--duration-base", 200) / 1000;
  const panelScale = reduceMotion ? 1 : origin.scale;
  const transformOrigin = `calc(50% + ${origin.x}px) calc(50% + ${origin.y}px)`;

  /*
    面板高度跟随内容：骨架换真内容、或内容内图片撑开之后，由 Motion 过渡高度
    （见 `useAutoHeightMotion` 的说明）。该过渡是消除闪屏的一半：高度在一帧内
    跳变，观感为窗体闪动。
  */
  const panelRef = useAutoHeightMotion<HTMLDivElement>();

  /* 骨架换真内容时的交叉淡入淡出。减弱动效下时长归零，直接换。 */
  const swapSeconds = reduceMotion
    ? 0
    : motionDurationMs("--duration-fast", 150) / 1000;

  /*
    遮罩的模糊量。减弱动效下保持 0（模糊本身也是一段视觉变化）。

    目标值 18px 分四级增强（0 / 4 / 10 / 18），关闭时按相反顺序减弱 —— 一次性
    从 0 跳到目标值读起来像画面闪了一下，分级才有「背景逐渐退到后面」的观感。
  */
  const scrimBlur = reduceMotion ? 0 : 18;
  const scrimBlurSteps = reduceMotion
    ? ["blur(0px)", "blur(0px)"]
    : ["blur(0px)", "blur(4px)", "blur(10px)", `blur(${scrimBlur}px)`];
  const scrimExitSteps = reduceMotion
    ? ["blur(0px)", "blur(0px)"]
    : [`blur(${scrimBlur}px)`, "blur(10px)", "blur(4px)", "blur(0px)"];
  const scrimTransition = reduceMotion
    ? { duration: 0, ease: EASE.standard }
    : {
        duration: enterSeconds,
        times: [0, 0.35, 0.7, 1],
        ease: EASE.entrance,
      };

  /*
    点开才取。

    用异步函数包一层再 `setDetail`，而不是在 effect 体里直接 `.then(setDetail)` ——
    同步调用 `setState` 会被 `react-hooks/set-state-in-effect` 拦下来，而这条规则与
    这里要表达的意思正好一致：状态的变化来自一次网络往返，不是来自这次渲染。
  */
  React.useEffect(() => {
    let alive = true;

    const load = async () => {
      const result = await loadLiveTextDetailAction(id);
      if (!alive) return;

      if (result === null) setFailed(true);
      else setDetail(result);
    };

    void load();

    return () => {
      alive = false;
    };
  }, [id]);

  /*
    Escape 关闭。

    挂在 `document` 上而不是面板上：焦点在面板里时要能关，点开之后焦点还没来得及
    移进来时也要能关。
  */
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  /*
    打开期间锁住背后的滚动。

    不锁的话，浮窗里滚到底会**接着滚页面**，而浮窗是居中的 —— 看到的是背景在动、
    浮窗不动，像页面坏了。关掉时要把原先的值还回去，不能一律设成空串。
  */
  React.useEffect(() => {
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.documentElement.style.overflow = previous;
    };
  }, []);

  /*
    只在浏览器里渲染。这个浮层由一次点击打开，正常路径上不会进服务端渲染；
    但万一以后有人让它默认打开，`createPortal` 会因为没有 `document` 直接抛错 ——
    那个错误发生在渲染中途，读起来与这里毫无关系。
  */
  if (typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="一言详情"
      className="fixed inset-0 z-[130] flex items-center justify-center p-3 sm:p-6"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: enterSeconds, ease: EASE.standard } }}
      exit={{ opacity: 0, transition: { duration: exitSeconds, ease: EASE.standard } }}
    >
      {/*
        点浮层以外的地方关闭。用一个真的按钮，键盘也能走到。

        模糊与透明度都由 Motion 驱动（0.40 要求这一层不再用 CSS 动画）：此前
        `backdrop-blur-sm` 是静态的，遮罩一出现就是最终模糊度，读起来像画面闪了一下。
      */}
      <motion.button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 bg-black/50"
        initial={{ opacity: 0, backdropFilter: "blur(0px)" }}
        animate={{ opacity: 1, backdropFilter: scrimBlurSteps }}
        exit={{ opacity: 0, backdropFilter: scrimExitSteps }}
        transition={scrimTransition}
      />

      <motion.div
        ref={panelRef}
        className={cn(
          "relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl flex-col overflow-hidden",
          "tint-surface-modal rounded-2xl border border-border/70 bg-popover shadow-2xl",
          "sm:max-h-[calc(100dvh-3rem)]",
        )}
        style={{ transformOrigin }}
        initial={{ opacity: 0, scale: panelScale }}
        animate={{
          opacity: 1,
          scale: 1,
          transition: { duration: enterSeconds, ease: EASE.standard },
        }}
        exit={{
          opacity: 0,
          scale: panelScale,
          transition: { duration: exitSeconds, ease: EASE.standard },
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭详情"
          className="absolute top-3 right-3 z-10 grid size-8 place-items-center rounded-lg bg-muted/70 text-muted-foreground transition-colors duration-150 ease-standard hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none"
        >
          <XIcon aria-hidden className="size-4" />
        </button>

        <div className="overflow-y-auto p-6 sm:p-8">
          {/*
            骨架、失败、真内容三态之间用 Motion 交叉淡入，而不是在一帧里替换。
            `mode="wait"` 让旧的那一态先退、再进新的；`initial={false}` 让首帧的
            骨架不要自己淡入一次。
          */}
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={failed ? "failed" : detail === null ? "skeleton" : "content"}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.995 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.995 }}
              transition={
                reduceMotion
                  ? { duration: swapSeconds, ease: EASE.standard }
                  : { type: "spring", stiffness: 300, damping: 30, mass: 0.9 }
              }
            >
              {failed ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  这条内容看不到了。
                </p>
              ) : detail === null ? (
                <DetailSkeleton />
              ) : (
                <LiveTextDetailBody detail={detail} />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

/**
 * 加载中的骨架。
 *
 * 形状照着真东西量：顶部一枚圆头像加两行，下面三四行正文。对不上的话内容到位时
 * 会跳一下，而那一下比没有骨架屏更糟 —— 它读起来像页面出了错又自己好了。
 */
function DetailSkeleton() {
  /*
    紧凑骨架：只占「头像 + 两行元信息 + 两行正文」的高度，不预留大图块。
    先前的 10rem 高占位会在内容较少时先把窗体撑大、再缩回去，读起来像窗体
    反复闪现；高度由内容决定之后，`useAutoHeightMotion` 只需处理一次很小的变化。
  */
  return (
    <div aria-hidden className="flex animate-pulse flex-col gap-4">
      <div className="flex items-center gap-3">
        <div className="size-11 rounded-full bg-muted" />
        <div className="flex flex-col gap-2">
          <div className="h-3.5 w-24 rounded bg-muted" />
          <div className="h-3 w-32 rounded bg-muted" />
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="h-4 w-full rounded bg-muted" />
        <div className="h-4 w-2/3 rounded bg-muted" />
      </div>
    </div>
  );
}
