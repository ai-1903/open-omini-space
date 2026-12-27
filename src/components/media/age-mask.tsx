"use client";

import { EyeIcon, EyeOffIcon, TriangleAlertIcon } from "lucide-react";
import * as React from "react";

import {
  ageMaskNotice,
  ageRatingMeta,
  needsAgeMask,
  type AgeRating,
} from "@/lib/settings/content";
import { cn } from "@/lib/utils";

/**
 * 适龄内容的遮罩。
 *
 * ── 两种交互，一套视觉 ──────────────────────────────────────────────────
 *   `AgeMask`      详情页与正文：右下角一个药丸按钮，点一下显示、再点一下隐藏。
 *   `AgeMaskThumb` 列表缩略图：鼠标停够两秒自动揭开，圆环倒计时给出进度。
 *
 * 分开是因为触发方式真的不同 —— 详情页里读者是**主动**要看，按钮是明确的意图；
 * 列表里他只是划过，两秒的延迟足以把「不小心扫过」和「真的想看」区分开，而按钮在
 * 一张缩略图上既挤又难点。
 *
 * ── 遮罩本身不携带信息 ──────────────────────────────────────────────────
 * 它挡的是「不期而遇」。想看的读者一秒就能揭开，所以它不是访问控制，也不该被当成
 * 访问控制 —— 真正的门槛是发布时选的那个档位，以及站主自己愿不愿意放这些内容。
 */

/**
 * 档位 → 语义色。
 *
 * 用语义色变量而不是写死的色值：站点在「外观 → 色彩」里换配色时，这些警示跟着变。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 与 `article-banner.tsx` 是**同一张表**，改一处必须改另一处
 * ══════════════════════════════════════════════════════════════════════════
 * 两张表曾经各自写、一起错，错法一模一样（warning 指到 caution 上，所以「警告」与
 * 「危险」同色）。现在两份都由 `scripts/probe-semantic-colors.ts` 钉住 ——
 * 它同时读这两个文件，发现对不上就报错。
 *
 * ── ⚠️ 16+ 档位不再走橙色（2026-09-13 统一配色时改） ────────────────────
 * 这里原有一段注释，写着「16+ 走 `--caution`（橙）而不是 `--warning`（琥珀）——
 * 需求里点名要橙色」。那是**旧配色下**的判断：当时 `--caution` 是橙、`--warning`
 * 是琥珀，两个色相确实分得开。
 *
 * 站主 2026-09-13 统一语义色之后（黄 = 警告、红 = 危险，六色里没有橙），
 * 这个前提没有了 —— 沿用旧写法会让 16+ 显示成**红色**，与 R18 系（danger）撞色，
 * 那正是这次要修的毛病。所以 16+ 现在跟 `warning` 走，是**黄色**。
 *
 * 📌 如果 16+ 仍然需要橙色，正确的做法是**为它单独加一个语义色**（像 `neutral`
 * 那样），而不是把 `caution` 改回橙色 —— 后者会让「危险」不再是红色。
 */
const TONE_COLOUR: Record<string, string> = {
  warning: "var(--warning)",
  danger: "var(--caution)",
  info: "var(--note)",
  success: "var(--success)",
  important: "var(--important)",
  neutral: "var(--neutral)",
};

function WarningBadge({ rating }: { rating: AgeRating }) {
  const meta = ageRatingMeta(rating);

  return (
    <span
      className="grid size-10 place-items-center rounded-full bg-black/40 backdrop-blur-sm"
      style={{ color: TONE_COLOUR[meta.tone] ?? TONE_COLOUR.neutral }}
    >
      <TriangleAlertIcon className="size-5" />
    </span>
  );
}

/** 遮罩层本身：半透明黑 + 模糊 + 警示图标 + 白字。 */
function MaskOverlay({ rating, children }: { rating: AgeRating; children: React.ReactNode }) {
  return (
    <>
      {/*
        背景固定用黑色而不是主题色。

        深色主题下换成「更深的背景色」会让遮罩与图片糊成一片 —— 遮罩要的是**压暗**，
        而压暗只有在背景是黑的时候才与主题无关。
      */}
      <div aria-hidden className="absolute inset-0 bg-black/55 backdrop-blur-xl" />

      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center">
        <WarningBadge rating={rating} />
        <p className="text-xs font-medium text-white">
          {ageMaskNotice(rating)}
        </p>
      </div>

      {children}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* 详情页 / 正文：点按钮揭开                                                     */
/* -------------------------------------------------------------------------- */

export function AgeMask({
  rating,
  children,
  className,
  revealed: revealedProp,
  onRevealedChange,
}: {
  rating: AgeRating;
  children: React.ReactNode;
  className?: string;
  /**
   * 受控的揭开状态。**给了它（或 `onRevealedChange`）就由调用方决定**，组件自己不再
   * 记状态。
   *
   * ── 为什么需要受控 ──────────────────────────────────────────────────────
   * 评论区的图片有两个地方显示同一张图：格子里的小图和点开后的灯箱。它们必须是**同一个
   * 显示状态** —— 在灯箱里点「显示」之后再关掉，格子里那张不该又糊回去。两个各自持有
   * 状态的 `AgeMask` 做不到这一点，而那个不一致读者一定会碰到（点开、显示、关闭、发现
   * 还是糊的）。
   */
  revealed?: boolean;
  onRevealedChange?: (next: boolean) => void;
}) {
  const [internalRevealed, setInternalRevealed] = React.useState(false);
  const controlled = revealedProp !== undefined || onRevealedChange !== undefined;
  const revealed = controlled ? (revealedProp ?? false) : internalRevealed;

  const setRevealed = (next: boolean) => {
    if (!controlled) setInternalRevealed(next);
    onRevealedChange?.(next);
  };

  const masked = needsAgeMask(rating);

  /*
    ══════════════════════════════════════════════════════════════════════════
      包装层**永远**渲染 —— 不打码时也渲染
    ══════════════════════════════════════════════════════════════════════════
    这里曾经是 `if (!masked) return <>{children}</>`，而它是一个显示 bug 的根源：调用方
    传进来的 `className`（圆角、边框、正方形格子）会连同包装层一起被丢掉，于是**打了码
    的图有圆角、没打码的没有**，评论区的九宫格也变成「有的方有的不方」。

    那条 `return` 看起来像是省一层 DOM 的优化，实际是把这个组件的契约改了：调用方以为
    「给 className 就能得到一块样式化的容器」，而在某一条分支上它拿不到。用一个条件
    返回值去改变组件的**结构**，是这类 bug 的通用成因 —— 遮罩该出现或消失，包装层不该。
  */
  return (
    <div className={cn("relative overflow-hidden", className)}>
      {children}

      {masked && !revealed ? (
        <MaskOverlay rating={rating}>
          <button
            type="button"
            /*
              ⚠️ 必须 `stopPropagation`，否则灯箱会连同这张图一起关掉。

              这两个按钮是灯箱「舞台」的**兄弟节点**，不是它的子节点（见
              `photo-lightbox.tsx` 那一段：遮罩套在舞台上，是为了让按钮不被
              `scale(zoom)` 一起放大）。所以点击**不经过**图片那层拦下点击的
              `onClick`，而是直接冒泡到灯箱根部的 `onClick={requestClose}` ——
              于是「点空白关闭」把「点显示/隐藏」也吃掉了。

              同一个坑灯箱里记过一次（`photo-lightbox.tsx` 的 `IconButton`），
              那边是 `stopPropagation` + `onClick` 两步走。这里照做。
            */
            onClick={(event) => {
              event.stopPropagation();
              setRevealed(true);
            }}
            className="absolute right-2 bottom-2 inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md transition-colors hover:bg-white/30 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none"
          >
            <EyeIcon className="size-3.5" />
            显示
          </button>
        </MaskOverlay>
      ) : null}

      {masked && revealed ? (
        <button
          type="button"
          /* 同上：不拦下这次点击，灯箱会因为「点到了空白」而整个收起。 */
          onClick={(event) => {
            event.stopPropagation();
            setRevealed(false);
          }}
          className="absolute right-2 bottom-2 z-10 inline-flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md transition-colors hover:bg-black/60 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none"
        >
          <EyeOffIcon className="size-3.5" />
          隐藏
        </button>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 列表缩略图：停够两秒自动揭开                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 圆环倒计时的半径与周长。
 *
 * 周长用来算 `strokeDashoffset`：`周长 × (1 - 进度)`。写成变量而不是散在 JSX 里，
 * 是因为改半径时那个乘数要跟着改，而漏改的表现是圆环画到一半就满、或者永远画不满。
 */
const RING_RADIUS = 9;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const COUNTDOWN_MS = 2000;

export function AgeMaskThumb({
  rating,
  children,
  className,
}: {
  rating: AgeRating;
  children: React.ReactNode;
  className?: string;
}) {
  const [revealed, setRevealed] = React.useState(false);
  const [counting, setCounting] = React.useState(false);
  const timer = React.useRef<number | undefined>(undefined);

  const masked = needsAgeMask(rating);

  // 组件被卸载时定时器还在跑 —— 它会在一个已经不在屏幕上的元素上 setState。
  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  const start = () => {
    if (revealed || !masked) return;
    setCounting(true);
    timer.current = window.setTimeout(() => {
      setRevealed(true);
      setCounting(false);
    }, COUNTDOWN_MS);
  };

  const cancel = () => {
    window.clearTimeout(timer.current);
    setCounting(false);
  };

  /* 同 `AgeMask`：包装层永远渲染，只有遮罩本身是有条件的。 */
  return (
    <div
      className={cn("relative overflow-hidden", className)}
      onMouseEnter={start}
      onMouseLeave={cancel}
      // 键盘用户走焦点路径：能 Tab 到这里，就该能同样地揭开。
      onFocus={start}
      onBlur={cancel}
    >
      {children}

      {masked && !revealed ? (
        <MaskOverlay rating={rating}>
          {/*
            倒计时圆环压在药丸按钮原本的位置上。

            用 CSS 的 `stroke-dashoffset` 过渡而不是逐帧 setState：两秒六十帧、上百次
            重渲染只为了画一个圈，而浏览器对这一个属性的插值本来就比我们算得准。定时器
            只负责「什么时候算揭开」，进度条是纯装饰。
          */}
          <span className="absolute right-2 bottom-2 grid size-7 place-items-center rounded-full bg-white/20 backdrop-blur-md">
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="size-7 -rotate-90"
              fill="none"
            >
              <circle
                cx="12"
                cy="12"
                r={RING_RADIUS}
                stroke="rgba(255,255,255,0.25)"
                strokeWidth="2"
              />
              <circle
                cx="12"
                cy="12"
                r={RING_RADIUS}
                stroke="#ffffff"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={counting ? 0 : RING_CIRCUMFERENCE}
                style={{ transition: `stroke-dashoffset ${COUNTDOWN_MS}ms linear` }}
              />
            </svg>
          </span>
        </MaskOverlay>
      ) : null}
    </div>
  );
}
