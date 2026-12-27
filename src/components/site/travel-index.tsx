"use client";

import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CompassIcon,
  MapPinIcon,
  TrainFrontIcon,
} from "lucide-react";
import { motion } from "motion/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import * as React from "react";

import { EASE } from "@/lib/motion";

import { TravelBoundContentList } from "./travel-bound-content";
import { TravelBlurFade, useTravelReducedMotion } from "./travel-magic";
import { TravelTicket } from "./travel-ticket";
import type {
  TravelBoard,
  TravelDisplaySettings,
  TravelHero,
  TravelTicketView,
} from "./travel-ticket-model";

/**
 * 旅闻纪行前台：顶部看板、车票列表与页内详情。
 *
 * 顶部文案全部来自设置；列表即车票列表（一个旅迹一张票），点击后其余内容淡出、
 * 票从点击时的屏幕位置移动到页面顶端，随后下方展开正文与按设置绑定的文章/随笔。
 *
 * 转场不用共享布局动画猜位置：点击时直接测量票的 `getBoundingClientRect()`，
 * 详情层渲染后再测目标槽位，两段矩形相减得到起始位移与缩放，弹簧插值回原位。
 * 因此动画总是从票当前屏幕位置开始，滚动位置变化也不会产生跳变。页面本身在展开时
 * 不滚动（详情层是固定定位的滚动容器），返回时恢复打开前的滚动位置。
 */

type Rect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

function rectOf(element: Element | null): Rect | null {
  if (element === null) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;

  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

type HistoryState = { travelTicket?: unknown } | null;

function ticketIdFromHistoryState(state: HistoryState): string | null {
  if (state === null || typeof state !== "object") return null;
  const value = (state as { travelTicket?: unknown }).travelTicket;
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * 正文按需加载：Markdown 渲染链（react-markdown 及插件）只在详情展开时才进入
 * 客户端包，列表页不承担该渲染链的首屏体积。
 */
const Markdown = dynamic(
  () => import("@/components/markdown").then((module) => module.Markdown),
  {
    ssr: false,
    loading: () => (
      <p className="text-sm text-muted-foreground">正在载入正文……</p>
    ),
  },
);

const FLIGHT_SPRING = { type: "spring", stiffness: 210, damping: 28, mass: 0.9 } as const;

/**
 * 页内详情层。
 *
 * 固定定位、独立滚动；打开与关闭时各播一段从真实矩形到真实矩形的位移，内容在票
 * 落位后淡入。减弱动效下只保留淡入。
 */
function TicketDetailOverlay({
  ticket,
  reduceMotion,
  originRect,
  onRequestClose,
}: {
  ticket: TravelTicketView;
  reduceMotion: boolean;
  /** 打开时票在屏幕上的矩形；null 表示无可用起点。 */
  originRect: Rect | null;
  onRequestClose: () => void;
}) {
  const overlayRef = React.useRef<HTMLDivElement>(null);
  const targetRef = React.useRef<HTMLDivElement>(null);
  const backRef = React.useRef<HTMLButtonElement>(null);

  const [phase, setPhase] = React.useState<"enter" | "idle" | "exit">(
    reduceMotion || originRect === null ? "idle" : "enter",
  );
  const [targetRect, setTargetRect] = React.useState<Rect | null>(null);
  const [exitRect, setExitRect] = React.useState<Rect | null>(null);

  const finishClose = React.useCallback(() => {
    onRequestClose();
  }, [onRequestClose]);

  const requestClose = React.useCallback(() => {
    if (reduceMotion || originRect === null) {
      finishClose();
      return;
    }

    // 退出动画从票当前的实际位置出发：详情层可能已经滚动，不能沿用进入时测的矩形。
    const current = rectOf(targetRef.current);
    if (current === null) {
      finishClose();
      return;
    }

    setExitRect(current);
    setPhase("exit");
  }, [finishClose, originRect, reduceMotion]);

  // 背景页面不再滚动：详情层独立滚动，关闭后原滚动位置不变。
  React.useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // 初始焦点、Escape 关闭与 Tab 循环。
  React.useEffect(() => {
    const overlay = overlayRef.current;
    if (overlay === null) return;

    backRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = Array.from(
        overlay.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const current = document.activeElement;

      if (event.shiftKey && (current === first || !overlay.contains(current))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || !overlay.contains(current))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [requestClose]);

  // 目标槽位只在进入阶段测量一次：该矩形决定飞行动画的终点。
  React.useLayoutEffect(() => {
    if (phase !== "enter") return;
    const rect = rectOf(targetRef.current);
    if (rect === null) {
      setPhase("idle");
      return;
    }
    setTargetRect(rect);
  }, [phase]);

  const flying =
    phase === "enter" && targetRect !== null && originRect !== null
      ? ({ mode: "enter", target: targetRect, from: originRect } as const)
      : phase === "exit" && exitRect !== null && originRect !== null
        ? ({ mode: "exit", from: exitRect, to: originRect } as const)
        : null;

  const contentVisible = phase === "idle";

  return (
    <motion.div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label={`旅迹：${ticket.title}`}
      className="fixed inset-0 z-[60] overflow-y-auto overscroll-contain"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reduceMotion ? 0.15 : 0.22, ease: EASE.entrance }}
    >
      {/* 背景单独一层：退出时只淡出背景，飞回去的票保持可见。 */}
      <motion.span
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 bg-background"
        initial={{ opacity: 0 }}
        animate={{ opacity: phase === "exit" ? 0 : 1 }}
        transition={{ duration: reduceMotion ? 0.12 : 0.26, ease: EASE.entrance }}
      />

      <motion.div
        animate={{ opacity: phase === "exit" ? 0 : 1 }}
        transition={{ duration: reduceMotion ? 0.12 : 0.16, ease: EASE.exit }}
        className="mx-auto w-full max-w-4xl px-4 pt-4 pb-24 sm:px-6 sm:pt-6"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <button
            ref={backRef}
            type="button"
            onClick={requestClose}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/80 px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <ArrowLeftIcon className="size-4" aria-hidden="true" />
            返回旅闻纪行
          </button>

          <span className="truncate text-xs text-muted-foreground">
            {[ticket.region, ticket.dateLabel]
              .filter((value): value is string => value !== null)
              .join(" · ")}
          </span>
        </div>

        {/* 目标槽位：飞行动画结束后票在这里落地。进入阶段先隐藏，避免双影。 */}
        <div
          ref={targetRef}
          style={{ visibility: contentVisible || flying === null ? undefined : "hidden" }}
        >
          <TravelTicket ticket={ticket} variant="detail" />
        </div>

        {contentVisible ? (
          <motion.div
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: reduceMotion ? 0.15 : 0.4,
              ease: EASE.entrance,
              delay: reduceMotion ? 0 : 0.05,
            }}
            className="mt-6 space-y-6"
          >
            <dl className="grid grid-cols-2 gap-4 rounded-2xl border border-border/60 bg-card/70 p-4 text-sm sm:grid-cols-4">
              <div>
                <dt className="travel-ticket-label">NAME</dt>
                <dd className="mt-1 truncate">{ticket.title}</dd>
              </div>
              <div>
                <dt className="travel-ticket-label">DATE</dt>
                <dd className="mt-1 truncate text-xs tabular-nums">
                  {ticket.rangeLabel ?? ticket.dateLabel ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="travel-ticket-label">FROM</dt>
                <dd className="mt-1 truncate">{ticket.fromLabel ?? "—"}</dd>
              </div>
              <div>
                <dt className="travel-ticket-label">TO</dt>
                <dd className="mt-1 truncate">{ticket.toLabel ?? "—"}</dd>
              </div>
            </dl>

            {ticket.content !== null ? (
              <div className="reading-font">
                <Markdown content={ticket.content} />
              </div>
            ) : ticket.summary !== null ? (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {ticket.summary}
              </p>
            ) : null}

            <TravelBoundContentList title="ARTICLES" items={ticket.articles} />
            <TravelBoundContentList title="ESSAYS" items={ticket.essays} />

            <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-5">
              <Link
                href={ticket.href}
                className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-sm transition-colors hover:bg-card"
              >
                查看完整旅迹
                <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={requestClose}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                返回旅闻纪行
              </button>
            </div>
          </motion.div>
        ) : null}
      </motion.div>

      {flying === null ? null : (
        <motion.div
          aria-hidden="true"
          data-travel-flight={flying.mode}
          className="pointer-events-none fixed z-[70]"
          style={{
            left: flying.from.left,
            top: flying.from.top,
            width: flying.from.width,
            transformOrigin: "top left",
          }}
          initial={{ x: 0, y: 0, scaleX: 1, scaleY: 1 }}
          animate={
            flying.mode === "enter"
              ? {
                  x: flying.target.left - flying.from.left,
                  y: flying.target.top - flying.from.top,
                  scaleX: flying.target.width / flying.from.width,
                  scaleY: flying.target.height / flying.from.height,
                }
              : {
                  x: flying.to.left - flying.from.left,
                  y: flying.to.top - flying.from.top,
                  scaleX: flying.to.width / flying.from.width,
                  scaleY: flying.to.height / flying.from.height,
                }
          }
          transition={FLIGHT_SPRING}
          onAnimationComplete={() => {
            if (flying.mode === "enter") setPhase("idle");
            else finishClose();
          }}
        >
          <TravelTicket ticket={ticket} variant="detail" />
        </motion.div>
      )}
    </motion.div>
  );
}

/**
 * 顶部卡片：居中眉题、大标题、说明与年份进度。
 *
 * 背景图是可选底图：无设置图时用纸色弥散，标题与进度直接落在浅色底上；设置图时
 * 仍叠一层纸色渐层，保证文字对比度。进度条占满内容宽度，百分比固定在右侧。
 */
function TravelHeroSection({ hero, board }: { hero: TravelHero; board: TravelBoard }) {
  const reduceMotion = useTravelReducedMotion();

  return (
    <motion.header
      initial={reduceMotion ? false : { opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 240, damping: 30, opacity: { duration: reduceMotion ? 0.15 : 0.5 } }}
      className="relative overflow-hidden rounded-[2rem] border border-border/60"
    >
      {hero.background === null ? (
        <span aria-hidden="true" className="travel-hero-fallback" />
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element -- 背景图由站主在图片管理器选择，可能是任意上传源。 */
        <img
          src={hero.background}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 size-full object-cover"
          loading="eager"
          decoding="async"
        />
      )}
      <span aria-hidden="true" className="travel-hero-scrim" />

      <div className="relative z-10 flex flex-col items-center gap-4 px-5 py-12 text-center sm:px-10 sm:py-16">
        <p className="text-[11px] tracking-[0.24em] text-muted-foreground uppercase">
          {hero.eyebrow}
        </p>

        <h1 className="max-w-3xl text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
          {hero.title}
        </h1>

        {hero.description === "" ? null : (
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {hero.description}
          </p>
        )}

        {hero.showProgress ? (
          <div className="mt-2 w-full max-w-3xl space-y-2">
            <div className="flex items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <motion.div
                  className="h-full rounded-full bg-primary"
                  initial={reduceMotion ? false : { width: 0 }}
                  animate={{ width: `${board.percentage}%` }}
                  transition={{ type: "spring", stiffness: 240, damping: 30 }}
                />
              </div>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {board.percentage}%
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </motion.header>
  );
}

/** 目的地卡片：标题与副标题都来自设置，无内容时不渲染。 */
function DestinationCard({
  title,
  caption,
  emphasis,
}: {
  title: string | null;
  caption: string | null;
  /** 主卡片给更重的底色与描边，与次卡片区分层级。 */
  emphasis: boolean;
}) {
  if (title === null && caption === null) return null;

  return (
    <div
      className={`min-w-0 rounded-xl border px-3 py-2.5 ${
        emphasis
          ? "border-border bg-card"
          : "border-border/60 bg-background/60"
      }`}
    >
      {title === null ? null : (
        <p className="truncate text-sm font-medium">{title}</p>
      )}
      {caption === null ? null : (
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {caption}
        </p>
      )}
    </div>
  );
}

/**
 * 统计看板：左侧看板信息与统计，右侧大图与目的地卡片。
 *
 * 左侧的银轨铺设与已解锁星球标签组来自设置，不再从旅迹内容推导；右侧图片按主视觉
 * 比例铺满右栏，图下是「下一站」与两张目的地卡片。
 */
function TravelBoardCard({
  hero,
  board,
  display,
}: {
  hero: TravelHero;
  board: TravelBoard;
  display: TravelDisplaySettings;
}) {
  const reduceMotion = useTravelReducedMotion();

  const stats: Array<{ label: string; value: number }> = [
    { label: hero.statTicketsLabel, value: board.tickets },
    { label: hero.statRegionsLabel, value: board.regions },
    { label: hero.statCountriesLabel, value: board.countries },
  ];

  const hasTrack = hero.trackLabel !== "" || hero.trackValue !== "";
  const hasPlanets = hero.planets.length > 0 || hero.planetsLabel !== "";
  const hasDestinationCards =
    display.nextStopPrimaryTitle !== null ||
    display.nextStopPrimaryCaption !== null ||
    display.nextStopSecondaryTitle !== null ||
    display.nextStopSecondaryCaption !== null;
  const hasRightColumn =
    display.nextStopImage !== null ||
    display.nextStopLabel !== null ||
    hasDestinationCards;

  return (
    <motion.section
      initial={reduceMotion ? false : { opacity: 0, y: 22 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        type: "spring",
        stiffness: 240,
        damping: 30,
        delay: 0.06,
        opacity: { duration: reduceMotion ? 0.15 : 0.5 },
      }}
      className={`travel-board mt-5 grid gap-6 rounded-[1.75rem] border border-border/60 bg-card/80 p-5 sm:p-7 ${
        hasRightColumn ? "md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]" : ""
      }`}
    >
      <div className="min-w-0 space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-full border border-border/70 bg-background/60 px-3 py-1 text-xs text-muted-foreground">
            <CompassIcon className="size-3.5" aria-hidden="true" />
            {hero.boardLabel}
          </span>
          {hero.boardCaption === "" ? null : (
            <span className="text-xs text-muted-foreground">{hero.boardCaption}</span>
          )}
        </div>

        {hero.showStats ? (
          <dl className="flex flex-wrap items-end gap-x-10 gap-y-5">
            {stats.map((stat) => (
              <div key={stat.label}>
                <dd className="text-4xl font-semibold tabular-nums tracking-tight sm:text-6xl">
                  {stat.value}
                </dd>
                <dt className="mt-1 text-xs text-muted-foreground">{stat.label}</dt>
              </div>
            ))}
          </dl>
        ) : null}

        {hasTrack ? (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-border/60 pt-4">
            <span className="text-xs tracking-[0.12em] text-muted-foreground">
              {hero.trackLabel}
            </span>
            <span className="text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">
              {hero.trackValue}
            </span>
          </div>
        ) : null}

        {hero.boardNote === "" ? null : (
          <p className="text-sm leading-relaxed text-muted-foreground">{hero.boardNote}</p>
        )}

        {hasPlanets && hero.planets.length > 0 ? (
          <div className="border-t border-border/60 pt-4">
            {hero.planetsLabel === "" ? null : (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <MapPinIcon className="size-3.5" aria-hidden="true" />
                {hero.planetsLabel}
              </p>
            )}
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {hero.planets.map((planet) => (
                <li
                  key={planet}
                  className="rounded-full border border-border/60 bg-background/50 px-2.5 py-0.5 text-xs"
                >
                  {planet}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      {hasRightColumn ? (
        <div className="flex min-w-0 flex-col gap-3">
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-border/60 bg-muted/30">
            {display.nextStopImage === null ? (
              <span className="grid size-full place-items-center text-muted-foreground">
                <CompassIcon className="size-10" aria-hidden="true" />
              </span>
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element -- 图片由站主在图片管理器选择，可能是任意上传源。 */
              <img
                src={display.nextStopImage}
                alt=""
                aria-hidden="true"
                className="size-full object-cover"
                loading="lazy"
                decoding="async"
              />
            )}
          </div>

          {display.nextStopLabel === null && !hasDestinationCards ? null : (
            <div className="space-y-2">
              {display.nextStopLabel === null ? null : (
                <p className="text-sm font-medium">{display.nextStopLabel}</p>
              )}

              {hasDestinationCards ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <DestinationCard
                    title={display.nextStopPrimaryTitle}
                    caption={display.nextStopPrimaryCaption}
                    emphasis
                  />
                  <DestinationCard
                    title={display.nextStopSecondaryTitle}
                    caption={display.nextStopSecondaryCaption}
                    emphasis={false}
                  />
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </motion.section>
  );
}

export type TravelIndexProps = {
  hero: TravelHero;
  board: TravelBoard;
  tickets: TravelTicketView[];
  display: TravelDisplaySettings;
};

export function TravelIndex({ hero, board, tickets, display }: TravelIndexProps) {
  const reduceMotion = useTravelReducedMotion();
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const activeTicket =
    activeId === null ? null : (tickets.find((ticket) => ticket.id === activeId) ?? null);

  const scrollMemory = React.useRef(0);
  const restoreFocusId = React.useRef<string | null>(null);
  /** 打开时票的屏幕矩形；渲染期要传给详情层，因此放状态而不是 ref。 */
  const [originRect, setOriginRect] = React.useState<Rect | null>(null);
  const activeIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const open = React.useCallback((ticketId: string, event: React.MouseEvent<HTMLElement>) => {
    scrollMemory.current = window.scrollY;
    setOriginRect(rectOf(event.currentTarget));
    restoreFocusId.current = ticketId;
    setActiveId(ticketId);

    // 同地址占位历史记录：浏览器返回键与返回按钮走同一条路径。
    try {
      window.history.pushState(
        { ...(window.history.state ?? {}), travelTicket: ticketId },
        "",
      );
    } catch {
      // 历史记录写入失败不阻碍展开；返回按钮仍然可用。
    }
  }, []);

  const close = React.useCallback(() => {
    const state = (typeof window === "undefined"
      ? null
      : window.history.state) as HistoryState;

    if (ticketIdFromHistoryState(state) !== null) {
      window.history.back();
      return;
    }

    setActiveId(null);
  }, []);

  // 浏览器前进/后退：带票券 id 的状态恢复详情，否则回到列表。
  React.useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const ticketId = ticketIdFromHistoryState(event.state as HistoryState);
      if (ticketId !== null && tickets.some((ticket) => ticket.id === ticketId)) {
        setActiveId(ticketId);
        return;
      }

      if (activeIdRef.current !== null) setActiveId(null);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [tickets]);

  // 关闭后恢复滚动位置并把焦点还给触发该票的按钮。首屏不干预 Next 的滚动恢复。
  React.useEffect(() => {
    if (activeId !== null) return;

    const focusId = restoreFocusId.current;
    if (focusId === null) return;

    window.scrollTo({ top: scrollMemory.current, behavior: "instant" });
    restoreFocusId.current = null;

    const frame = window.requestAnimationFrame(() => {
      const trigger = document.querySelector<HTMLElement>(
        `[data-travel-trigger="${focusId}"] button`,
      );
      trigger?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeId]);

  return (
    <>
      <motion.div
        aria-hidden={activeTicket !== null ? true : undefined}
        inert={activeTicket !== null ? true : undefined}
        animate={
          activeTicket === null
            ? { opacity: 1, scale: 1 }
            : reduceMotion
              ? { opacity: 0.5 }
              : { opacity: 0.35, scale: 0.99 }
        }
        transition={{ duration: reduceMotion ? 0.15 : 0.24, ease: EASE.entrance }}
        className="mx-auto w-full max-w-5xl px-4 pt-8 pb-20 sm:px-6 sm:pt-12"
      >
        <TravelHeroSection hero={hero} board={board} />

        {hero.showBoard ? (
          <TravelBoardCard hero={hero} board={board} display={display} />
        ) : null}

        <section className="mt-10" aria-labelledby="travel-tickets-heading">
          <h2
            id="travel-tickets-heading"
            className="flex items-center gap-2 text-sm font-medium"
          >
            <TrainFrontIcon className="size-4" aria-hidden="true" />
            {display.ticketSectionTitle}
          </h2>

          {tickets.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-dashed border-border/70 bg-card/60 py-16 text-center text-sm text-muted-foreground">
              尚无旅闻。
            </p>
          ) : (
            <ul className="mt-4 space-y-4">
              {tickets.map((ticket, index) => (
                <li key={ticket.id} data-travel-trigger={ticket.id}>
                  <TravelBlurFade delay={Math.min(index * 0.05, 0.35)} once>
                    <TravelTicket
                      ticket={ticket}
                      onOpen={(event) => open(ticket.id, event)}
                    />
                  </TravelBlurFade>
                </li>
              ))}
            </ul>
          )}
        </section>

      </motion.div>

      {activeTicket === null ? null : (
        <TicketDetailOverlay
          ticket={activeTicket}
          reduceMotion={reduceMotion}
          originRect={originRect}
          onRequestClose={close}
        />
      )}
    </>
  );
}
