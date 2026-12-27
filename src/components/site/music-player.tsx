"use client";

import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ListMusicIcon,
  Maximize2Icon,
  MicVocalIcon,
  Minimize2Icon,
  MusicIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  type Transition,
  type Variants,
} from "motion/react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { activeLrcIndex, parseLrc, type LrcLine } from "@/lib/music/lrc";
import { cn } from "@/lib/utils";

/**
 * 音乐舱的全站悬浮播放器（Apple Music 形态）。
 *
 * 三种窗口形态共用一个节点，切换时由 Motion 的 layout 与共享封面过渡尺寸、圆角与
 * 位置。动画按方向取不同速度：胶囊与浮窗之间最慢，浮窗到全屏次之，全屏收回胶囊
 * 最慢，全部使用带过冲的弹簧，不用线性或瞬切。减弱动效下时长归零。
 *
 * 播放状态放在本组件内：播放器只有一个实例（在 SiteShell 上），随页面导航重新挂载
 * 时从头开始。歌词来自 musicTrack.lyrics，解析在 lib/music/lrc.ts。无歌词时歌词入口
 * 禁用并回落到歌单。不自动播放。
 */

export type FloatingMusicTrack = {
  id: string;
  title: string;
  artist: string | null;
  album: string | null;
  audioUrl: string;
  cover: string | null;
  /** 秒；0 表示未知，等 loadedmetadata 再取。 */
  durationSeconds: number;
  /** LRC 文本；空串表示纯音乐。 */
  lyrics: string;
};

type View = "collapsed" | "expanded" | "fullscreen";
type Panel = "playlist" | "lyrics";

/* 动效                                                                        */

/**
 * 方向相关的弹簧。
 *
 * 弹簧周期与 1/√k 成正比，因此「时长乘 0.8」= stiffness 乘 1.5625，
 * 「时长乘 0.4」= stiffness 乘 6.25。阻尼保持低于临界，两个方向都有过冲。
 */
const FLY = {
  capsuleToWindow: { type: "spring", stiffness: 172, damping: 22, mass: 0.9 },
  windowToFullscreen: { type: "spring", stiffness: 320, damping: 24, mass: 0.9 },
  fullscreenToCapsule: { type: "spring", stiffness: 288, damping: 20, mass: 0.9 },
  default: { type: "spring", stiffness: 220, damping: 24, mass: 0.9 },
} satisfies Record<string, Transition>;

const SPRING = { type: "spring", stiffness: 420, damping: 34, mass: 0.9 } satisfies Transition;
const SPRING_SOFT = { type: "spring", stiffness: 240, damping: 30, mass: 0.9 } satisfies Transition;
const RUBBER_LIMIT = 56;

function transitionFor(from: View, to: View): Transition {
  if (from === to) return FLY.default;
  if (from === "collapsed" && to === "expanded") return FLY.capsuleToWindow;
  if (from === "expanded" && to === "collapsed") return FLY.capsuleToWindow;
  if (from === "expanded" && to === "fullscreen") return FLY.windowToFullscreen;
  if (from === "fullscreen" && to === "expanded") return FLY.windowToFullscreen;
  if (from === "fullscreen" && to === "collapsed") return FLY.fullscreenToCapsule;
  return FLY.capsuleToWindow;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";

  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);

  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

/* 环境与滚动                                                                   */

const MOBILE_QUERY = "(max-width: 640px)";

/*
 * 桌面贴边形态的滚动阈值。
 *
 * 仅对桌面生效：移动端胶囊另有 mini 与 Toast 让位逻辑，不在本判断范围内。
 * 恢复阈值比收缩阈值低 24px：停在临界线附近来回抖时，圆形与胶囊不会反复缩展。
 */
const EDGE_SHRINK_SCROLL = 240;
const EDGE_RESTORE_SCROLL = 216;

function subscribeMobile(callback: () => void): () => void {
  const query = window.matchMedia(MOBILE_QUERY);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function mobileSnapshot(): boolean {
  return window.matchMedia(MOBILE_QUERY).matches;
}

/** 移动端判定。用 useSyncExternalStore 订阅，避免在 effect 里同步写状态。 */
function useIsMobile(): boolean {
  return React.useSyncExternalStore(subscribeMobile, mobileSnapshot, () => false);
}

/**
 * 播放器进入全屏或移动端浮窗时锁背景滚动。
 *
 * body overflow 与 touchmove 一起处理：前者管桌面与多数浏览器，后者挡住 iOS 上
 * 浮窗外的橡皮筋滚动。关闭时恢复原值，不残留样式。
 */
function useBodyScrollLock(active: boolean) {
  React.useEffect(() => {
    if (!active) return;

    const body = document.body;
    const root = document.documentElement;
    const scrollY = window.scrollY;

    const previous = {
      rootOverflow: root.style.overflow,
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
      bodyTouchAction: body.style.touchAction,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyWidth: body.style.width,
    };

    /*
      两道锁一起上：`overflow: hidden` 管大多数浏览器，而 iOS 上页面滚动由 html 承担，
      因此还要把 body 固定住（position: fixed + 负 top）并锁 html 的 overflow。
      只锁 body 时，移动端仍能拖动背景页面，歌词区看起来就「翻不动」。
    */
    root.style.overflow = "hidden";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    body.style.touchAction = "none";
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.width = "100%";

    function preventTouchMove(event: TouchEvent) {
      const target = event.target as HTMLElement | null;
      if (target !== null && target.closest("[data-music-scroll]") !== null) return;

      event.preventDefault();
    }

    document.addEventListener("touchmove", preventTouchMove, { passive: false });

    return () => {
      root.style.overflow = previous.rootOverflow;
      body.style.overflow = previous.bodyOverflow;
      body.style.overscrollBehavior = previous.bodyOverscroll;
      body.style.touchAction = previous.bodyTouchAction;
      body.style.position = previous.bodyPosition;
      body.style.top = previous.bodyTop;
      body.style.width = previous.bodyWidth;

      document.removeEventListener("touchmove", preventTouchMove);
      window.scrollTo(0, scrollY);
    };
  }, [active]);
}

/** 列表到边界后继续滚动时的橡皮筋位移。 */
function useRubberBand(
  ref: React.RefObject<HTMLElement | null>,
  disabled: boolean,
) {
  const y = useMotionValue(0);
  const releaseTimer = React.useRef<number | null>(null);

  const springBack = React.useCallback(() => {
    void animate(y, 0, SPRING_SOFT);
  }, [y]);

  React.useEffect(() => {
    const element = ref.current;
    if (element === null || disabled) return;

    function onWheel(event: WheelEvent) {
      const target = event.currentTarget as HTMLElement | null;
      if (target === null) return;

      const atTop = target.scrollTop <= 0;
      const atBottom =
        Math.ceil(target.scrollTop + target.clientHeight) >= target.scrollHeight;
      const pullingOut = (atTop && event.deltaY < 0) || (atBottom && event.deltaY > 0);

      if (!pullingOut) return;

      event.preventDefault();

      const next = Math.max(
        -RUBBER_LIMIT,
        Math.min(RUBBER_LIMIT, y.get() + event.deltaY * 0.35),
      );
      y.set(next);

      if (releaseTimer.current !== null) window.clearTimeout(releaseTimer.current);
      releaseTimer.current = window.setTimeout(springBack, 140);
    }

    element.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      element.removeEventListener("wheel", onWheel);
      if (releaseTimer.current !== null) {
        window.clearTimeout(releaseTimer.current);
        releaseTimer.current = null;
      }
    };
  }, [ref, disabled, springBack, y]);

  return y;
}

/* 小组件                                                                       */

/** 封面。shared 为主封面，三种窗口形态共用 layoutId 连续变形。 */
function Cover({
  track,
  className,
  rounded,
  shared = false,
  playing = false,
  transition,
  reduceMotion,
  radius,
  fromRadius,
}: {
  track: FloatingMusicTrack;
  className?: string;
  rounded?: string;
  shared?: boolean;
  playing?: boolean;
  transition?: Transition;
  reduceMotion?: boolean;
  /** 共享封面的圆角（px）。胶囊 9999、浮窗与全屏 16，随 layout 连续变化。 */
  radius?: number;
  /** 切换窗口形态时的起始圆角：从上一形态的圆角插值过来，避免新挂载的封面跳变。 */
  fromRadius?: number;
}) {
  const content = track.cover ? (
    /* eslint-disable-next-line @next/next/no-img-element -- 封面地址由站主填写，可能是任意上传源。 */
    <img src={track.cover} alt="" className="size-full object-cover" />
  ) : (
    <span className="grid size-full place-items-center text-muted-foreground">
      <MusicIcon className="size-1/3" aria-hidden />
    </span>
  );

  const base = "relative shrink-0 overflow-hidden border border-border/40 bg-muted";
  const classes = cn(base, rounded ?? "rounded-lg", className);

  if (!shared) return <div className={classes}>{content}</div>;

  /*
    共享封面的圆角也由数值动画控制，而不是用 `rounded-full`/`rounded-2xl` 类名切换 ——
    类名在 layoutId 变形时是瞬间换掉的，观感就是开头闪一下超大圆角。起点圆角与胶囊
    一致（9999），随同一条方向弹簧连续变到浮窗/全屏的 16px。
  */
  return (
    <motion.div
      layoutId="music-player-cover"
      data-music-cover=""
      transition={transition ?? FLY.default}
      initial={
        fromRadius === undefined
          ? false
          : { borderRadius: reduceMotion ? (radius ?? 16) : fromRadius }
      }
      animate={{
        scale: playing && !reduceMotion ? 1.035 : 1,
        borderRadius: radius ?? 16,
      }}
      className={cn(base, className)}
    >
      {content}
    </motion.div>
  );
}

/** 模糊封面背景，强度按窗口形态给。 */
function CoverVeil({
  track,
  intensity,
  transition,
  quiet,
}: {
  track: FloatingMusicTrack;
  intensity: "soft" | "strong";
  transition: Transition;
  /** 滚动/翻动期间暂时去掉模糊：模糊层不参与命中，也不会拖慢滚动。 */
  quiet: boolean;
}) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      style={{ pointerEvents: "none" }}
    >
      {track.cover ? (
        <motion.img
          src={track.cover}
          alt=""
          className="size-full scale-125 object-cover saturate-150"
          animate={{
            opacity: quiet ? 0.18 : intensity === "soft" ? 0.25 : 0.6,
            filter: quiet
              ? "blur(0px) saturate(1)"
              : intensity === "soft"
                ? "blur(24px) saturate(1.25)"
                : "blur(48px) saturate(1.5)",
          }}
          transition={transition}
        />
      ) : null}
      <motion.div
        className="absolute inset-0 bg-card"
        animate={{ opacity: intensity === "soft" ? 0.85 : 0.15 }}
        transition={transition}
      />
      <motion.div
        className="absolute inset-0 bg-background"
        animate={{ opacity: intensity === "strong" ? 0.7 : 0 }}
        transition={transition}
      />
    </div>
  );
}

/** 进度条：拖动中暂停自动更新，松手 seek；键盘可调。 */
function SeekBar({
  currentTime,
  duration,
  onSeek,
  reduceMotion,
}: {
  currentTime: number;
  duration: number;
  onSeek: (seconds: number) => void;
  reduceMotion: boolean;
}) {
  const railRef = React.useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [scrub, setScrub] = React.useState<number | null>(null);
  const [hovering, setHovering] = React.useState(false);

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const shown = scrub ?? currentTime;
  const ratio = safeDuration === 0 ? 0 : Math.min(1, Math.max(0, shown / safeDuration));

  function ratioAt(clientX: number): number {
    const rail = railRef.current;
    if (rail === null) return 0;

    const rect = rail.getBoundingClientRect();
    if (rect.width === 0) return 0;

    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  }

  return (
    <div className="space-y-1.5">
      <div
        ref={railRef}
        role="slider"
        tabIndex={0}
        aria-label="播放进度"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(shown)}
        aria-valuetext={`${formatTime(shown)} / ${formatTime(safeDuration)}`}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
          setScrub(ratioAt(event.clientX) * safeDuration);
        }}
        onPointerMove={(event) => {
          if (!dragging) return;
          setScrub(ratioAt(event.clientX) * safeDuration);
        }}
        onPointerUp={(event) => {
          if (!dragging) return;

          const next = ratioAt(event.clientX) * safeDuration;
          event.currentTarget.releasePointerCapture(event.pointerId);
          setDragging(false);
          setScrub(null);
          onSeek(next);
        }}
        onPointerEnter={() => setHovering(true)}
        onPointerLeave={() => setHovering(false)}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 15 : 5;
          let next: number | null = null;

          if (event.key === "ArrowLeft") next = Math.max(0, currentTime - step);
          else if (event.key === "ArrowRight") next = Math.min(safeDuration, currentTime + step);
          else if (event.key === "Home") next = 0;
          else if (event.key === "End") next = safeDuration;

          if (next === null) return;

          event.preventDefault();
          onSeek(next);
        }}
        className="group relative -mx-1 flex h-4 cursor-pointer items-center rounded-full px-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/15">
          <motion.div
            className="h-full rounded-full bg-foreground"
            animate={{ width: `${ratio * 100}%` }}
            transition={reduceMotion ? { duration: 0 } : SPRING}
          />
        </div>
        <motion.span
          aria-hidden
          className="absolute top-1/2 size-2.5 -translate-y-1/2 rounded-full bg-foreground shadow"
          animate={{
            left: `calc(${ratio * 100}% - 5px)`,
            scale: dragging ? 1.5 : hovering ? 1.2 : 1,
          }}
          transition={reduceMotion ? { duration: 0 } : SPRING}
        />
      </div>

      <div className="flex items-center justify-between text-[10px] tabular-nums text-muted-foreground">
        <span>{formatTime(shown)}</span>
        <span>{formatTime(safeDuration)}</span>
      </div>
    </div>
  );
}

/* 歌词                                                                        */

const LYRIC_SLIDE: Variants = {
  enter: (direction: number) => ({ x: direction * 32, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (direction: number) => ({ x: -direction * 32, opacity: 0 }),
};

/**
 * 歌词面板。
 *
 * 原生滚动容器：触屏与鼠标拖拽都直接改 scrollTop（触屏由浏览器给惯性），当前行由
 * 播放时间算出并自动移到容器 35% 高度处，逐行缩放/透明度带轻微延迟。全屏形态只显示
 * 当前行及之后行；用户滚动/拖拽期间显示全部，停止后回到当前行并恢复隐藏。
 */
function LyricsPanel({
  lines,
  activeIndex,
  onSeek,
  reduceMotion,
  variant,
  onInteract,
}: {
  lines: readonly LrcLine[];
  activeIndex: number;
  onSeek: (seconds: number) => void;
  reduceMotion: boolean;
  variant: "compact" | "fullscreen";
  /** 通知外层：正在滚动/翻动，背景模糊应暂时移除。 */
  onInteract?: () => void;
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const lineRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const dragRef = React.useRef<{
    pointerId: number;
    startY: number;
    startScroll: number;
    lastY: number;
    lastTime: number;
    velocity: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = React.useRef(false);
  const idleTimer = React.useRef<number | null>(null);
  const [interacting, setInteracting] = React.useState(false);
  const compression = useMotionValue(1);

  const fullscreen = variant === "fullscreen";

  function markInteracting() {
    setInteracting(true);
    onInteract?.();
    if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setInteracting(false), 1600);
  }

  React.useEffect(() => {
    return () => {
      if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
    };
  }, []);

  /* 拖拽/滚动时轻微压缩（3%），停止后弹簧回弹。减弱动效时不压缩。 */
  React.useEffect(() => {
    if (reduceMotion) return;

    void animate(compression, interacting ? 0.97 : 1, FLY.default);
  }, [interacting, reduceMotion, compression]);

  /* 自动跟到当前行：目标位置是容器 35% 高度处，用带惯性的补间而不是贴顶。 */
  React.useEffect(() => {
    const container = containerRef.current;
    const line = lineRefs.current[activeIndex];
    if (container === null || line === undefined || line === null) return;
    if (interacting) return;

    const target = Math.max(0, line.offsetTop - container.clientHeight * 0.35);

    if (reduceMotion) {
      container.scrollTop = target;
      return;
    }

    const controls = animate(container.scrollTop, target, {
      duration: 0.55,
      ease: [0.22, 1, 0.36, 1] as const,
      onUpdate: (value) => {
        container.scrollTop = value;
      },
    });

    return () => controls.stop();
  }, [activeIndex, interacting, reduceMotion, lines.length, fullscreen]);

  if (lines.length === 0) {
    return (
      <div className="grid h-full place-items-center px-6 text-center">
        <div className="space-y-1">
          <p className="text-sm font-medium">纯音乐</p>
          <p className="text-xs text-muted-foreground">暂无歌词。</p>
        </div>
      </div>
    );
  }

  return (
    <motion.div
      style={{ scale: compression }}
      className="isolate h-full"
      data-music-scroll=""
    >
      <div
        ref={containerRef}
        data-music-scroll=""
        className={cn(
          "h-full overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          fullscreen ? "px-4 sm:px-8" : "px-2",
        )}
        style={{ touchAction: "pan-y" }}
        onWheel={markInteracting}
        onTouchStart={markInteracting}
        onTouchEnd={markInteracting}
        onClickCapture={(event) => {
          /*
            拖拽结束后浏览器仍会补一次 click。补发的 click 不是「点某一行」，必须吞掉，
            否则松手的位置会把进度跳到某一句。
          */
          if (!suppressClick.current) return;

          suppressClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
        onPointerDown={(event) => {
          if (event.pointerType === "touch") return;

          const container = containerRef.current;
          if (container === null) return;

          dragRef.current = {
            pointerId: event.pointerId,
            startY: event.clientY,
            startScroll: container.scrollTop,
            lastY: event.clientY,
            lastTime: event.timeStamp,
            velocity: 0,
            moved: false,
          };
          suppressClick.current = false;
          markInteracting();
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          const container = containerRef.current;
          if (drag === null || container === null || event.pointerId !== drag.pointerId) return;

          const delta = event.clientY - drag.startY;
          if (Math.abs(delta) < 4 && !drag.moved) return;

          drag.moved = true;
          container.scrollTop = drag.startScroll - delta;

          const elapsed = event.timeStamp - drag.lastTime;
          if (elapsed > 0) {
            drag.velocity = (drag.lastY - event.clientY) / elapsed;
            drag.lastY = event.clientY;
            drag.lastTime = event.timeStamp;
          }

          markInteracting();
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current;
          const container = containerRef.current;
          dragRef.current = null;
          if (drag === null || container === null || event.pointerId !== drag.pointerId) return;

          if (drag.moved) {
            suppressClick.current = true;

            if (!reduceMotion && Math.abs(drag.velocity) > 0.05) {
              const target = Math.max(
                0,
                Math.min(
                  container.scrollHeight - container.clientHeight,
                  container.scrollTop + drag.velocity * 220,
                ),
              );

              animate(container.scrollTop, target, {
                duration: 0.45,
                ease: [0.22, 1, 0.36, 1],
                onUpdate: (value) => {
                  container.scrollTop = value;
                },
              });
            }
          }

          markInteracting();
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          suppressClick.current = false;
        }}
      >
        <div
          className={cn(
            "relative",
            fullscreen ? "pt-[34vh] pb-[45vh]" : "py-8",
          )}
        >
          {lines.map((line, index) => {
            const distance = activeIndex < 0 ? index + 1 : Math.abs(index - activeIndex);
            const active = index === activeIndex;
            const beforeActive = index < activeIndex;
            const hidden = fullscreen && beforeActive && !interacting;

            const scale = active ? 1.06 : distance === 1 ? 0.97 : distance === 2 ? 0.93 : 0.9;
            const opacity = hidden
              ? 0
              : active
                ? 1
                : Math.max(0.2, 0.72 - Math.max(0, distance - 1) * 0.14);

            return (
              <motion.button
                key={`${line.timeMs}-${index}`}
                ref={(element: HTMLButtonElement | null) => {
                  lineRefs.current[index] = element;
                }}
                type="button"
                tabIndex={hidden ? -1 : 0}
                aria-hidden={hidden || undefined}
                onClick={() => {
                  if (!hidden) onSeek(line.timeMs / 1000);
                }}
                initial={false}
                animate={{ scale, opacity }}
                transition={
                  reduceMotion
                    ? { duration: 0 }
                    : { ...SPRING, delay: Math.min(distance * 0.035, 0.14) }
                }
                className={cn(
                  "block w-full origin-left py-2 text-left font-semibold leading-snug transition-colors [text-decoration:none] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  fullscreen ? "text-2xl sm:text-3xl" : "text-2xl",
                  active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {line.text}
              </motion.button>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
}

/* 歌单                                                                        */

function PlaylistPanel({
  tracks,
  index,
  playing,
  onSelect,
  reduceMotion,
  transition,
  onInteract,
}: {
  tracks: readonly FloatingMusicTrack[];
  index: number;
  playing: boolean;
  onSelect: (index: number) => void;
  reduceMotion: boolean;
  transition: Transition;
  onInteract?: () => void;
}) {
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const y = useRubberBand(scrollRef, reduceMotion);

  return (
    <div className="relative h-full overflow-hidden">
      <motion.div style={{ y }} className="h-full">
        <div
          ref={scrollRef}
          className="h-full overflow-y-auto overscroll-contain px-2 py-2"
          data-music-scroll=""
          onWheel={onInteract}
          onTouchStart={onInteract}
          onPointerDown={onInteract}
        >
          <ul className="space-y-1">
            {tracks.map((track, trackIndex) => (
              <motion.li
                key={track.id}
                initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={
                  reduceMotion
                    ? { duration: 0 }
                    : { ...transition, delay: Math.min(trackIndex * 0.02, 0.2) }
                }
              >
                <button
                  type="button"
                  onClick={() => onSelect(trackIndex)}
                  aria-current={trackIndex === index ? "true" : undefined}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    trackIndex === index && "bg-muted/70",
                  )}
                >
                  <Cover track={track} className="size-10" rounded="rounded-md" />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block truncate text-sm",
                        trackIndex === index ? "font-semibold text-foreground" : "font-medium",
                      )}
                    >
                      {track.title}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {track.artist ?? "未知艺术家"}
                    </span>
                  </span>
                  {trackIndex === index && playing ? (
                    <span className="shrink-0 text-[10px] text-muted-foreground">播放中</span>
                  ) : null}
                </button>
              </motion.li>
            ))}
          </ul>
        </div>
      </motion.div>
    </div>
  );
}

type FloatingPage = "player" | "lyrics" | "playlist";

/**
 * 移动端胶囊里的滚动歌名。
 *
 * 只在名称超出容器且未开启减弱动效时滚动：先停 2 秒，再平移到末尾，停一下回到开头，
 * 循环播放。测量用 ResizeObserver，容器或文本尺寸变化时重新计算，避免标题被截断。
 */
function MarqueeTitle({
  text,
  enabled,
  reduceMotion,
}: {
  text: string;
  enabled: boolean;
  reduceMotion: boolean;
}) {
  const wrapRef = React.useRef<HTMLSpanElement | null>(null);
  const textRef = React.useRef<HTMLSpanElement | null>(null);
  const [distance, setDistance] = React.useState(0);

  React.useEffect(() => {
    if (!enabled || reduceMotion) return;

    const wrap = wrapRef.current;
    const label = textRef.current;
    if (wrap === null || label === null) return;

    const measure = () => {
      setDistance(Math.max(0, label.scrollWidth - wrap.clientWidth));
    };

    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    observer.observe(label);

    const frame = window.requestAnimationFrame(measure);

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [enabled, reduceMotion, text]);

  if (!enabled || reduceMotion || distance <= 0) {
    return <span className="block truncate">{text}</span>;
  }

  return (
    <span ref={wrapRef} className="block overflow-hidden whitespace-nowrap">
      <motion.span
        ref={textRef}
        className="inline-block"
        animate={{ x: [0, 0, -distance, -distance, 0] }}
        transition={{
          duration: 9,
          times: [0, 0.22, 0.6, 0.82, 1],
          repeat: Number.POSITIVE_INFINITY,
          ease: "easeInOut",
        }}
      >
        {text}
      </motion.span>
    </span>
  );
}

/* 主组件                                                                      */

export function MusicPlayer({ tracks }: { tracks: FloatingMusicTrack[] }) {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const reduceMotion = useReducedMotion() ?? false;
  const isMobile = useIsMobile();

  const [index, setIndex] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const [volume, setVolume] = React.useState(0.8);
  const [muted, setMuted] = React.useState(false);
  const [view, setView] = React.useState<View>("collapsed");
  const [panel, setPanel] = React.useState<Panel>("lyrics");
  const [floatingPage, setFloatingPage] = React.useState<FloatingPage>("player");
  const [mini, setMini] = React.useState(false);
  /*
    桌面贴边形态：滚动够远之后收成贴左缘的圆、只露一半；悬停或键盘焦点进入时
    滑出、还原成完整胶囊。移动端不参与（其形态为 mini 与 Toast 让位）。
  */
  const [edgeReady, setEdgeReady] = React.useState(false);
  const [edgeHovered, setEdgeHovered] = React.useState(false);
  const [edgeFocused, setEdgeFocused] = React.useState(false);
  const [hasInteracted, setHasInteracted] = React.useState(false);
  const [direction, setDirection] = React.useState(1);
  const [error, setError] = React.useState<string | null>(null);

  /*
    滚动或翻动歌词、歌单时暂时移除背景模糊：模糊层不参与命中，但持续重绘大图
    在低端设备上会拖慢滚动。停止 0.9 秒后恢复。
  */
  const [surfaceQuiet, setSurfaceQuiet] = React.useState(false);
  const surfaceTimer = React.useRef<number | null>(null);

  const notifySurface = React.useCallback(() => {
    setSurfaceQuiet(true);
    if (surfaceTimer.current !== null) window.clearTimeout(surfaceTimer.current);
    surfaceTimer.current = window.setTimeout(() => setSurfaceQuiet(false), 900);
  }, []);

  React.useEffect(() => {
    return () => {
      if (surfaceTimer.current !== null) window.clearTimeout(surfaceTimer.current);
    };
  }, []);

  /*
    方向相关的过渡保存在状态里：切换窗口形态时按「从哪个形态到哪个形态」算一次，
    不在渲染期读取 ref（渲染期读 ref 会让父组件的更新与动画配置脱节）。
  */
  const [flyTransition, setFlyTransition] = React.useState<Transition>(FLY.default);
  const transition = reduceMotion ? { duration: 0 } : flyTransition;

  const track = tracks[index] ?? null;
  const lines = React.useMemo(() => parseLrc(track?.lyrics), [track?.lyrics]);
  const hasLyrics = lines.length > 0;
  const activeIndex = activeLrcIndex(lines, Math.round(currentTime * 1000));

  const effectivePanel: Panel = panel === "lyrics" && !hasLyrics ? "playlist" : panel;
  const panelOrder: Record<Panel, number> = { playlist: 0, lyrics: 1 };

  useBodyScrollLock(view === "fullscreen" || (isMobile && view === "expanded"));

  function selectPanel(next: Panel) {
    if (next === "lyrics" && !hasLyrics) return;

    setDirection(panelOrder[next] > panelOrder[effectivePanel] ? 1 : -1);
    setPanel(next);
  }

  React.useEffect(() => {
    const audio = audioRef.current;
    if (audio === null) return;

    audio.volume = muted ? 0 : volume;
  }, [volume, muted]);

  React.useEffect(() => {
    const audio = audioRef.current;
    if (audio === null || track === null) return;

    audio.src = track.audioUrl;
    audio.load();
  }, [track]);

  React.useEffect(() => {
    const audio = audioRef.current;
    if (audio === null) return;

    if (playing) {
      void audio.play().catch(() => {
        setPlaying(false);
        setError("浏览器阻止了播放，请再点一次。");
      });
    } else {
      audio.pause();
    }
  }, [playing, track]);

  /*
    页面滚动时的两级收缩：
      - 浮窗展开（桌面，未锁背景）：先回到胶囊，不直接跳到迷你；
      - 本来就是胶囊：继续滚动才缩到 Toast 大小的迷你胶囊。
    移动端浮窗锁背景滚动，滚动判据只在桌面生效。
  */
  React.useEffect(() => {
    if (view !== "expanded" || isMobile) return;

    let last = window.scrollY;

    function onScroll() {
      const next = window.scrollY;
      if (Math.abs(next - last) < 8) return;

      last = next;
      setFlyTransition(
        reduceMotion ? { duration: 0 } : transitionFor("expanded", "collapsed"),
      );
      setHasInteracted(true);
      /* 形态变化后，旧形态里的焦点状态不再成立（被聚焦的节点可能随本次渲染消失）。 */
      setEdgeFocused(false);
      setView("collapsed");
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [view, isMobile, reduceMotion]);

  React.useEffect(() => {
    if (view !== "collapsed" || !isMobile) return;

    let last = window.scrollY;

    function onScroll() {
      const next = window.scrollY;
      if (Math.abs(next - last) < 8) return;

      last = next;
      setMini(true);
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [view, isMobile]);

  /*
    桌面贴边的触发。此处只维护「滚动距离是否超过阈值」一项事实；是否缩成贴边形态
    由渲染期再判 view：展开与全屏形态不缩，回到胶囊时按当前位置直接落位。
  */
  React.useEffect(() => {
    if (isMobile) return;

    const update = () => {
      const y = window.scrollY;
      setEdgeReady((previous) =>
        previous ? y > EDGE_RESTORE_SCROLL : y > EDGE_SHRINK_SCROLL,
      );
    };

    /* 首帧补一次：刷新后浏览器恢复滚动位置时不一定补发 scroll 事件。 */
    const frame = window.requestAnimationFrame(update);
    window.addEventListener("scroll", update, { passive: true });

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
    };
  }, [isMobile]);

  /*
    Toast 让位：移动端胶囊占住底部时，把胶囊高度写进 CSS 变量，Toast 容器据此上移。
    桌面胶囊在左侧，与右下角 Toast 不重叠，变量保持 0。
  */
  React.useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty(
      "--music-capsule-offset",
      isMobile && view === "collapsed" ? "5.25rem" : "0px",
    );

    return () => {
      root.style.removeProperty("--music-capsule-offset");
    };
  }, [isMobile, view]);

  React.useEffect(() => {
    if (view === "collapsed") return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;

      const target = event.target as HTMLElement | null;
      if (target !== null && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;

      const next = view === "fullscreen" ? "expanded" : "collapsed";
      setFlyTransition(reduceMotion ? { duration: 0 } : transitionFor(view, next));
      setHasInteracted(true);
      /* 形态变了，旧形态里的焦点状态不再成立。 */
      setEdgeFocused(false);
      setView(next);
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, reduceMotion]);

  if (tracks.length === 0 || track === null) return null;

  function selectTrack(nextIndex: number, autoplay: boolean) {
    const normalised = (nextIndex + tracks.length) % tracks.length;
    setIndex(normalised);
    setCurrentTime(0);
    setDuration(0);
    setError(null);
    setPlaying(autoplay);
    setPanel("lyrics");
    setFloatingPage("player");
  }

  function seek(seconds: number) {
    const audio = audioRef.current;
    if (audio === null) return;

    const limit = Number.isFinite(duration) && duration > 0 ? duration : seconds;
    const clamped = Math.min(Math.max(seconds, 0), limit);

    audio.currentTime = clamped;
    setCurrentTime(clamped);
  }

  function seekAndPlay(seconds: number) {
    seek(seconds);
    setPlaying(true);
  }

  const collapsed = view === "collapsed";
  const fullscreen = view === "fullscreen";
  const go = (next: View) => {
    setFlyTransition(reduceMotion ? { duration: 0 } : transitionFor(view, next));
    setHasInteracted(true);
    setMini(false);
    /* 形态变化后，旧形态里的焦点状态不再成立（被聚焦的节点可能随本次渲染消失）。 */
    setEdgeFocused(false);
    setView(next);
  };

  /*
    贴边形态。仅当「桌面 + 胶囊形态 + 已滚过阈值」三者同时成立时才可能缩；
    悬停与键盘焦点任一成立即展开成完整胶囊：hover 必须给出键盘等效入口，
    否则 Tab 进入的控件被裁在圆内，不可见却可操作。

    过渡走 SPRING_SOFT：缩/展是同一件小事的两个方向，比窗口形态切换所用方向弹簧
    轻一档。减弱动效时归零，两个形态直接切换。
  */
  const edgeActive = collapsed && !isMobile && edgeReady;
  const edgePeek = edgeActive && !edgeHovered && !edgeFocused;
  const sectionTransition: Transition = reduceMotion
    ? { duration: 0 }
    : edgeActive
      ? SPRING_SOFT
      : transition;

  const controlClass = "max-sm:size-11 max-sm:[&_svg]:size-5";
  const playClass = "max-sm:size-14 max-sm:[&_svg]:size-7";

  return (
    <>
      <audio
        ref={audioRef}
        preload="metadata"
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value)) setDuration(value);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          if (tracks.length > 1) selectTrack(index + 1, true);
          else setPlaying(false);
        }}
      />

      <motion.section
        layout
        role="dialog"
        aria-modal={fullscreen ? true : undefined}
        aria-label="音乐舱播放器"
        /*
          悬停与焦点都只记录「展开」，是否真的贴边由渲染期判 edgeActive ——
          在普通胶囊上划过不会触发任何形态变化。
        */
        onPointerEnter={() => setEdgeHovered(true)}
        onPointerLeave={() => setEdgeHovered(false)}
        onFocusCapture={() => setEdgeFocused(true)}
        onBlurCapture={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.contains(next)) return;
          setEdgeFocused(false);
        }}
        className={cn(
          "fixed z-50 border border-border/50 text-foreground shadow-2xl backdrop-blur-2xl",
          collapsed
            ? mini
              ? "bottom-4 left-4 w-auto max-w-[18rem] overflow-hidden sm:left-5"
              : edgePeek
                ? /*
                    贴边圆：内容 p-2.5 × 2 + 封面 44 约合直径 64，左移半个直径，
                    屏幕上只剩右半。滑出与展开由 layout 动画接住；超出圆形的内容
                    被 overflow-hidden 裁掉，指针移入后才重新露出。
                  */
                  "-left-8 bottom-6 h-16 w-16 overflow-hidden"
                : edgeActive
                  ? /*
                      悬停展开的位置为左缘（left-0），而非普通胶囊的 left-5。
                      圆只露出 32px，展开后若整体右移到 20px，指针尚停在原处时会
                      落到胶囊外面，一次移动即出现「展开又缩回」的闪动。锚在左缘后，
                      可见半圆内的指针始终处于展开后的胶囊内；滚回顶部再回到 left-5。
                    */
                    "inset-x-4 bottom-4 mx-auto max-w-sm overflow-hidden sm:inset-x-auto sm:left-0 sm:mx-0 sm:w-80"
                  : "inset-x-4 bottom-4 mx-auto max-w-sm overflow-hidden sm:inset-x-auto sm:left-5 sm:mx-0 sm:w-80"
            : fullscreen
              ? "inset-0 flex flex-col overflow-hidden bg-background/80"
              : "inset-x-2 bottom-2 mx-auto flex max-h-[78dvh] max-w-md flex-col overflow-hidden sm:inset-x-auto sm:left-5 sm:bottom-5 sm:mx-0 sm:max-h-[var(--music-window-max-height)] sm:w-[24rem]",
        )}
        animate={{ borderRadius: collapsed ? 9999 : fullscreen ? 0 : 24 }}
        transition={sectionTransition}
        style={{ originX: 0.5, originY: 1 }}
      >
        <CoverVeil
          track={track}
          intensity={fullscreen ? "strong" : "soft"}
          transition={transition}
          quiet={surfaceQuiet}
        />

        <AnimatePresence initial={false} mode="popLayout">
          {collapsed ? (
            <motion.div
              key="collapsed"
              initial={reduceMotion ? false : { opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
              transition={transition}
              className={cn(
                "relative flex items-center gap-3",
                mini ? "gap-2 p-1.5 pr-2" : "p-2.5",
              )}
            >
              <button
                type="button"
                onClick={() => go("expanded")}
                aria-label={`展开音乐舱：${track.title}`}
                className={cn(
                  "flex items-center gap-3 rounded-2xl text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  /*
                    贴边圆里该格必须固定为封面宽（44px）并裁掉标题，不可保留 `flex-1`：
                    容器仅 64px，flex-1 会将该按钮压成 0，封面溢出到后面的播放按钮底下，
                    圆内露出的即成为播放键而非封面。
                  */
                  edgePeek ? "w-11 shrink-0 overflow-hidden" : "min-w-0 flex-1",
                )}
              >
                <motion.div
                  animate={{ rotate: playing && !reduceMotion ? 360 : 0 }}
                  transition={
                    playing && !reduceMotion
                      ? { repeat: Number.POSITIVE_INFINITY, duration: 12, ease: "linear" }
                      : { duration: 0 }
                  }
                  className="shrink-0"
                >
                  <Cover
                    track={track}
                    shared
                    playing={playing}
                    reduceMotion={reduceMotion}
                    transition={transition}
                    radius={9999}
                    fromRadius={hasInteracted ? 16 : undefined}
                    className={mini ? "size-8" : "size-11"}
                  />
                </motion.div>

                <span className="min-w-0 flex-1">
                  <span className={mini ? "block truncate text-xs font-medium" : "block text-sm font-medium"}>
                    <MarqueeTitle
                      text={track.title}
                      enabled={isMobile && !mini}
                      reduceMotion={reduceMotion}
                    />
                  </span>
                  {mini ? null : (
                    <span className="block truncate text-xs text-muted-foreground">
                      {track.artist ?? "未知艺术家"}
                    </span>
                  )}
                </span>
              </button>

              <Button
                size="icon-sm"
                variant="ghost"
                className={controlClass}
                aria-label={playing ? "暂停" : "播放"}
                onClick={() => setPlaying((previous) => !previous)}
              >
                {playing ? <PauseIcon /> : <PlayIcon />}
              </Button>
              {mini ? null : (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className={controlClass}
                  aria-label="下一首"
                  onClick={() => selectTrack(index + 1, playing)}
                >
                  <SkipForwardIcon />
                </Button>
              )}
            </motion.div>
          ) : (
            <motion.div
              key={fullscreen ? "fullscreen" : "expanded"}
              initial={reduceMotion ? false : { opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              transition={transition}
              className="relative flex min-h-0 flex-1 flex-col"
            >
              {fullscreen ? (
                <div className="flex items-center gap-1 px-3 pt-3">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className={controlClass}
                    aria-label="关闭播放器"
                    onClick={() => go("collapsed")}
                  >
                    <XIcon />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className={controlClass}
                    aria-label="最小化"
                    onClick={() => go("expanded")}
                  >
                    <Minimize2Icon />
                  </Button>
                  <p className="ml-1 flex-1 truncate text-center text-xs text-muted-foreground">
                    正在播放
                  </p>
                  <span className="size-9" aria-hidden />
                </div>
              ) : (
                <div className="flex items-center gap-1 px-3 pt-3">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="收起为胶囊"
                    onClick={() => go("collapsed")}
                  >
                    <ChevronDownIcon />
                  </Button>
                  <p className="ml-1 flex-1 truncate text-xs text-muted-foreground">音乐舱</p>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="全屏"
                    className="max-sm:hidden"
                    onClick={() => go("fullscreen")}
                  >
                    <Maximize2Icon />
                  </Button>
                </div>
              )}

              <div
                className={cn(
                  "flex min-h-0 flex-1 flex-col overflow-hidden",
                  fullscreen ? "sm:flex-row" : "",
                )}
              >
                {!fullscreen && floatingPage !== "player" ? (
                  <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
                    <div className="flex items-center gap-2 border-b border-border/40 px-3 py-2">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="返回播放器"
                        onClick={() => setFloatingPage("player")}
                      >
                        <ChevronLeftIcon />
                      </Button>
                      <p className="text-xs text-muted-foreground">
                        {floatingPage === "lyrics" ? "歌词" : "歌单"}
                      </p>
                    </div>
                    <div className="relative min-h-0 flex-1 overflow-hidden">
                      {floatingPage === "lyrics" ? (
                        <LyricsPanel
                          lines={lines}
                          activeIndex={activeIndex}
                          onSeek={seekAndPlay}
                          reduceMotion={reduceMotion}
                          variant="compact"
                          onInteract={notifySurface}
                        />
                      ) : (
                        <PlaylistPanel
                          tracks={tracks}
                          index={index}
                          playing={playing}
                          onSelect={(next) => selectTrack(next, true)}
                          reduceMotion={reduceMotion}
                          transition={transition}
                          onInteract={notifySurface}
                        />
                      )}
                    </div>
                  </div>
                ) : null}

                {fullscreen || floatingPage === "player" ? (
                <div
                  className={cn(
                    "flex min-h-0 flex-col overflow-y-auto",
                    fullscreen
                      ? "items-center justify-center gap-5 px-6 py-6 sm:w-1/2 sm:shrink-0"
                      : "items-center gap-3 px-4 pt-1 pb-3",
                  )}
                >
                  <Cover
                    track={track}
                    shared
                    playing={playing}
                    reduceMotion={reduceMotion}
                    transition={transition}
                    radius={16}
                    fromRadius={
                      hasInteracted ? (fullscreen ? 16 : 9999) : undefined
                    }
                    className={cn(
                      "shadow-xl",
                      fullscreen ? "size-60 sm:size-80" : "size-44",
                    )}
                  />

                  <div className="w-full text-center">
                    <p className="truncate text-xl font-semibold tracking-tight">{track.title}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {[track.artist, track.album].filter(Boolean).join(" · ") || "未知艺术家"}
                    </p>
                  </div>

                  <div className="w-full">
                    <SeekBar
                      currentTime={currentTime}
                      duration={duration || track.durationSeconds}
                      onSeek={seek}
                      reduceMotion={reduceMotion}
                    />
                  </div>

                  <div className="flex items-center justify-center gap-3">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className={controlClass}
                      aria-label="上一首"
                      onClick={() => selectTrack(index - 1, playing)}
                    >
                      <SkipBackIcon />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className={playClass}
                      aria-label={playing ? "暂停" : "播放"}
                      onClick={() => setPlaying((previous) => !previous)}
                    >
                      {playing ? <PauseIcon /> : <PlayIcon />}
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className={controlClass}
                      aria-label="下一首"
                      onClick={() => selectTrack(index + 1, playing)}
                    >
                      <SkipForwardIcon />
                    </Button>
                  </div>

                  <div className="flex w-full items-center gap-2">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={muted ? "取消静音" : "静音"}
                      onClick={() => setMuted((previous) => !previous)}
                    >
                      {muted || volume === 0 ? <VolumeXIcon /> : <Volume2Icon />}
                    </Button>
                    <Slider
                      aria-label="音量"
                      min={0}
                      max={1}
                      step={0.01}
                      value={muted ? 0 : volume}
                      className="flex-1"
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        setVolume(next);
                        if (next > 0) setMuted(false);
                      }}
                    />
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="满格音量"
                      onClick={() => {
                        setVolume(1);
                        setMuted(false);
                      }}
                    >
                      <Volume2Icon />
                    </Button>
                  </div>

                  {error === null ? null : (
                    <p role="alert" className="text-xs text-destructive">
                      {error}
                    </p>
                  )}
                </div>
                ) : null}

                {fullscreen ? (
                  <div className="flex min-h-0 w-full flex-col border-border/40 border-t sm:w-1/2 sm:flex-none sm:border-t-0 sm:border-l">
                    <div className="flex items-center gap-1 px-4 pt-3">
                      <Button
                        size="sm"
                        variant={effectivePanel === "lyrics" ? "secondary" : "ghost"}
                        onClick={() => selectPanel("lyrics")}
                        aria-pressed={effectivePanel === "lyrics"}
                        disabled={!hasLyrics}
                        title={hasLyrics ? undefined : "暂无歌词"}
                      >
                        歌词
                      </Button>
                      <Button
                        size="sm"
                        variant={effectivePanel === "playlist" ? "secondary" : "ghost"}
                        onClick={() => selectPanel("playlist")}
                        aria-pressed={effectivePanel === "playlist"}
                      >
                        歌单
                      </Button>
                    </div>
                    <div className="relative min-h-0 flex-1 overflow-hidden">
                      <AnimatePresence initial={false} custom={direction} mode="popLayout">
                        <motion.div
                          key={effectivePanel}
                          custom={direction}
                          variants={LYRIC_SLIDE}
                          initial="enter"
                          animate="center"
                          exit="exit"
                          transition={transition}
                          className="absolute inset-0"
                        >
                          {effectivePanel === "lyrics" ? (
                            <LyricsPanel
                              lines={lines}
                              activeIndex={activeIndex}
                              onSeek={seekAndPlay}
                              reduceMotion={reduceMotion}
                              variant="fullscreen"
                              onInteract={notifySurface}
                            />
                          ) : (
                            <PlaylistPanel
                              tracks={tracks}
                              index={index}
                              playing={playing}
                              onSelect={(next) => selectTrack(next, true)}
                              reduceMotion={reduceMotion}
                              transition={transition}
                              onInteract={notifySurface}
                            />
                          )}
                        </motion.div>
                      </AnimatePresence>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-2 border-t border-border/40 px-3 py-2">
                    <Button
                      size="icon-sm"
                      variant={floatingPage === "playlist" ? "secondary" : "ghost"}
                      className={controlClass}
                      aria-label="歌单"
                      aria-pressed={floatingPage === "playlist"}
                      onClick={() =>
                        setFloatingPage((previous) =>
                          previous === "playlist" ? "player" : "playlist",
                        )
                      }
                    >
                      <ListMusicIcon />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant={floatingPage === "lyrics" ? "secondary" : "ghost"}
                      className={controlClass}
                      aria-label="歌词"
                      aria-pressed={floatingPage === "lyrics"}
                      disabled={!hasLyrics}
                      title={hasLyrics ? undefined : "暂无歌词"}
                      onClick={() => {
                        if (!hasLyrics) return;
                        setFloatingPage((previous) =>
                          previous === "lyrics" ? "player" : "lyrics",
                        );
                      }}
                    >
                      <MicVocalIcon />
                    </Button>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </>
  );
}
