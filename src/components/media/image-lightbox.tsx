"use client";

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ImageIcon,
  XIcon,
} from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { lockPageScroll } from "@/lib/browser-scroll-lock";
import { motion, useReducedMotion } from "motion/react";

import { AgeMask } from "@/components/media/age-mask";
import {
  MediaCrossfade,
  type StepDirection,
} from "@/components/ui/media-crossfade";
import { EASE, motionDurationMs } from "@/lib/motion";
import { type AgeRating } from "@/lib/settings/content";

/**
 * 全屏看图。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它是独立的一个组件，而不是长在评论区里
 * ══════════════════════════════════════════════════════════════════════════
 * 它一度写在 `comment-images.tsx` 里。那时它只服务评论配图，而评论配图有一些只有评论
 * 才有的性质（九宫格、每条评论一组）—— 那些**该**留在那里，但「把一张图铺满屏幕、左右
 * 翻页、捏合缩放、按 Esc 关掉」与评论毫无关系。正文里的插图要的是同一件事。
 *
 * 拆开之后的判据很清楚：**这个文件不认识评论，也不认识 Markdown**。它只认识「一列图片
 * 和当前是第几张」。
 *
 * ── 适龄遮罩的揭开状态由调用方持有 ──────────────────────────────────────
 * 因为它必须是**一份**：同一张图可能同时出现在缩略图与灯箱里（评论区就是这样），在灯箱
 * 里点了「显示」、关掉之后缩略图不该又糊回去。所以组件收 `isRevealed` 与
 * `onRevealedChange`，自己不存这个状态 —— 两个状态源迟早会不一致。
 */
export type LightboxImage = {
  /** 稳定标识。适龄遮罩的揭开状态按它索引。 */
  id: string;
  url: string;
  alt: string | null;
  /**
   * 适龄档位。**灯箱也要打码** —— 它只是同一张图的更大一份，遮罩不是缩略图上的装饰，
   * 而是「这张图要不要先问一句」这件事本身。
   */
  ageRating: AgeRating;
};

const MIN_SCALE = 1;
const MAX_SCALE = 6;
const ZERO_OFFSET = { x: 0, y: 0 };

/**
 * 缩放的过渡。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要有一层过渡，以及为什么它不是万能的
 * ══════════════════════════════════════════════════════════════════════════
 * 没有它时，`transform` 是被逐帧直接改写的：一次滚轮事件让图片瞬间跳一个倍数，
 * 而滚轮事件每秒能来几十个。视觉上是「图片跟着事件的节奏一格一格地弹」，读起来就是
 * 过度灵敏 —— 动作和反应之间没有任何缓冲。
 *
 * 加上一段短过渡之后，每一次步进都会**在一档时长内平滑地走完**（`--duration-fast`，
 * 150ms），连续的步进因此被抹成一条连续的曲线。这就是要的那点阻尼感。
 *
 * 但过渡只能解决「跳」，解决不了「步长太大」—— 那要看步长本身，见 `onWheel`。
 * 两者是两件事，缺一个都还是灵敏。
 *
 * ── 直接操纵时它必须关掉 ────────────────────────────────────────────────
 * 捏合与拖动是**手指到图片的一比一映射**：手指移动多少，图片就该移动多少。给它加
 * 过渡，图片会始终落后手指半步，那不再是阻尼，是失灵。所以这两个手势期间过渡为
 * `none`，见下面的 `manipulating`。
 */
/*
 * 时长与曲线走 token（见 src/styles/motion.css）。此前这里是 160ms 加一条写死的
 * cubic-bezier —— 与相册那个灯箱里写的是同一条曲线，两处各写一遍。收敛之后两个灯箱
 * 共用 `--ease-entrance`；时长仍不同（这里是 150ms，那边是 500ms），但**不同是有理由
 * 的**：这里要的是滚轮步进的阻尼，那边是一次全屏展开。
 */
const TRANSITION = "transform var(--duration-fast) var(--ease-entrance)";

/*
 * 进出场时长。两层的节奏**故意不同**：
 *
 *   - 遮罩底色（`bg-(--lightbox-scrim)`）使用遮罩时长；颜色过渡不依赖边缘移动，用
 *     `--surface-duration` 那类按尺寸算的时长会让它显得拖沓。与 CSS 那边的
 *     `.surface-scrim` 是同一个理由。
 *   - 中间那张图走「有面积的变化」那一档（`--duration-slow`）。它是这里唯一「到达」的
 *     东西，图越大看起来越慢，所以它需要比底色多一点时间。
 *
 * 时长从 token 读，不写数字 —— 理由同 lib/motion.ts 那段：写死就会与 CSS 悄悄错开。
 * 服务端读到的是兜底值，这里只在 motion 的 transition 里用，不进渲染产物，所以不会
 * 造成水合不一致。
 */
const SCRIM_ENTER_S = motionDurationMs("--duration-base", 200) / 1000;
const SCRIM_EXIT_S = motionDurationMs("--duration-fast", 150) / 1000;
const FIGURE_ENTER_S = motionDurationMs("--duration-slow", 300) / 1000;
const FIGURE_EXIT_S = motionDurationMs("--duration-base", 200) / 1000;

/**
 * 滚轮缩放：每个 `deltaY` 像素对应的比例，以及单次事件的上限。
 *
 * ── 为什么不能是一个固定倍数 ────────────────────────────────────────────
 * 「一个滚轮事件」在两种设备上根本不是同一件事。鼠标滚轮一格是 `deltaY ≈ 100`，一次
 * 触控板双指滑动则会送来**几十个** `deltaY` 只有几到几十的事件。按固定倍数逐事件叠加
 * 时，前者正常而后者会在一瞬间叠到上限 —— 这就是「太灵敏」的真正来源，同一个系数在
 * 两种设备上不可能都对。
 *
 * 按量级给步长之后，鼠标一格仍然是 12%（与之前一致），而触控板一次滑动累积出来的
 * 变化落回同一个区间。
 */
const WHEEL_STEP_PER_PIXEL = 0.0016;
const WHEEL_MAX_STEP = 0.12;

/**
 * 打开状态与揭开状态。
 *
 * 做成一个 hook 而不是让每个调用方自己写：这两份状态连同「按 id 记揭开」的规则，在
 * 缩略图与灯箱之间必须一致，而调用方还得把同一个 `isRevealed` 传给两边。
 */
export function useImageLightbox() {
  const [revealed, setRevealed] = React.useState<Record<string, boolean>>({});
  const [openIndex, setOpenIndex] = React.useState<number | null>(null);

  /**
   * 换页方向（1 下一张、-1 上一张）。
   *
   * **在这里产生**，而不是等灯箱收到新下标之后去比较 —— `navigate` 被调用时新旧下标都
   * 在手边，方向是现成的。反推那条路还要在渲染期间写 ref，而本仓库的 lint 把它设成了
   * error 级。
   */
  const [direction, setDirection] = React.useState<StepDirection>(1);

  /**
   * 翻到某一张。**灯箱的翻页要走它**，不要直接用 `setOpenIndex` —— 那样方向就丢了，
   * 翻页动画会永远朝同一侧。
   *
   * `setOpenIndex` 仍然对外（关闭时要把它置回 `null`）。
   */
  const navigate = React.useCallback(
    (next: number) => {
      setDirection(openIndex !== null && next < openIndex ? -1 : 1);
      setOpenIndex(next);
    },
    [openIndex],
  );

  const isRevealed = React.useCallback(
    (id: string) => revealed[id] ?? false,
    [revealed],
  );

  const setRevealedFor = React.useCallback((id: string, next: boolean) => {
    setRevealed((current) => ({ ...current, [id]: next }));
  }, []);

  return {
    openIndex,
    setOpenIndex,
    direction,
    navigate,
    isRevealed,
    setRevealedFor,
  };
}

/* -------------------------------------------------------------------------- */
/* 可缩放的那一张图                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 一张能缩放、能拖动的图。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它是单独的组件，而且由调用方给它 `key={图片 id}`
 * ══════════════════════════════════════════════════════════════════════════
 * 因为「换一张图时要把缩放复位」。第一版是在灯箱里用一个 `useEffect` 监听 `index` 再
 * 调 `resetZoom()` —— 而 React 的 lint 规则直接把它拦下了（在 effect 里同步 setState
 * 会触发级联渲染），而且它本来就绕：**换一张图，缩放状态就该从零开始**，那正是
 * 「这个组件的身份变了」的意思。
 *
 * 所以状态长在这个组件里，调用方用 `key={image.id}` 记住它 —— 换图即重新挂载，状态自然
 * 归零，一行复位代码都不需要写，也不可能忘。
 *
 * ── `scale` 是相对于「铺满可用空间」的倍数 ────────────────────────────────
 * 不是相对于原图尺寸。所以 `1` 就已经是「尽可能占满屏幕」，而放大的起点是「比铺满更大」。
 * 尺寸交给容器：外层 `h-full w-full`，图 `object-contain` —— 无论原图是 100px 还是
 * 6000px、窗口多大多小，它都会铺满能铺的最大空间而不变形。
 */
function ZoomableImage({ url, alt }: { url: string; alt: string | null }) {
  const reduceMotion = useReducedMotion();
  const [failedUrl, setFailedUrl] = React.useState<string | null>(null);
  const [scale, setScale] = React.useState(MIN_SCALE);
  const [offset, setOffset] = React.useState(ZERO_OFFSET);
  /**
   * 手指（或鼠标）正在直接操纵这一张图。
   *
   * 捏合与拖动期间过渡必须是 `none`，见 `TRANSITION` 那段说明。
   */
  const [manipulating, setManipulating] = React.useState(false);

  /**
   * 倍数的**权威**副本。
   *
   * 缩放有四个入口（滚轮、键盘、双击、捏合），而其中三个要基于「现在是几倍」算下一步。
   * 从 `scale` 状态里读不行：同一次手势里的几个事件挤在同一个渲染批次里，读到的会是
   * 上一次渲染的旧值，于是只有第一个事件生效。
   *
   * 用 `setScale` 的函数式写法能避开这一点，但那样算不出「结果是几倍」—— 而返回 1 倍时
   * 要顺手清掉位移。所以让所有写入口都走下面这一个函数，ref 与 state 一起更新。
   */
  const scaleRef = React.useRef(MIN_SCALE);

  const applyScale = React.useCallback((next: number) => {
    const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
    scaleRef.current = clamped;
    setScale(clamped);

    // 回到 1 倍时把位移也归零，否则图片会停在一个偏心的位置上。
    if (clamped === MIN_SCALE) setOffset(ZERO_OFFSET);
  }, []);

  const reset = React.useCallback(() => {
    applyScale(MIN_SCALE);
    setOffset(ZERO_OFFSET);
  }, [applyScale]);

  const zoomBy = React.useCallback(
    (factor: number) => applyScale(scaleRef.current * factor),
    [applyScale],
  );

  /*
    键盘的缩放入口。

    没有滚轮、也没有触摸屏的人否则完全够不到这个能力。放在这里而不是灯箱那一层：缩放是
    这个组件的事，而把它挪上去就要把 `zoomBy` 也传上去，那个 effect 的依赖表跟着变长。
  */
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "+" || event.key === "=") zoomBy(1.25);
      if (event.key === "-") zoomBy(1 / 1.25);
      if (event.key === "0") reset();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomBy, reset]);

  /*
    触控板上的双指捏合在浏览器里表现为 `wheel` + `ctrlKey`，而「双指滑动」是不带
    `ctrlKey` 的普通滚轮。两种都映射成缩放：灯箱里底下的页面滚动本来就被锁住了，所以
    滚轮不抢走任何功能，而缩放是看图时的通用手势。

    步长按 `deltaY` 的量级给，并封顶 —— 为什么不能是一个固定倍数，见上面常量处的说明。
  */
  const onWheel = (event: React.WheelEvent) => {
    event.preventDefault();

    const step = Math.min(
      WHEEL_MAX_STEP,
      Math.abs(event.deltaY) * WHEEL_STEP_PER_PIXEL,
    );

    /*
      `1 + step` / `1 / (1 + step)` 而不是 `1 * (1 ± step)`：放大再缩小同样的量要能
      回到原处。写成加减的话，一进一出会差一点点，几十次之后就明显偏了。
    */
    zoomBy(event.deltaY < 0 ? 1 + step : 1 / (1 + step));
  };

  /*
    触摸屏上的双指捏合。

    用两次触摸之间的距离比来算倍数，而不是读 `event.scale`（那个属性各浏览器不一致）。
    只用距离这一个量，也顺带免掉了同时处理旋转。
  */
  const pinchStart = React.useRef<{ distance: number; scale: number } | null>(
    null,
  );

  const onTouchStart = (event: React.TouchEvent) => {
    if (event.touches.length !== 2) return;

    const [a, b] = [event.touches[0]!, event.touches[1]!];
    pinchStart.current = {
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      scale: scaleRef.current,
    };
    setManipulating(true);
  };

  const onTouchMove = (event: React.TouchEvent) => {
    if (event.touches.length !== 2 || !pinchStart.current) return;

    const [a, b] = [event.touches[0]!, event.touches[1]!];
    const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

    // 捏合是**一比一**的：两指距离变成几倍，图片就放大几倍。这里刻意不给阻尼 ——
    // 手指与图片之间隔着一段过渡时，手感不是「稳」，是「不跟手」。
    applyScale(pinchStart.current.scale * (distance / pinchStart.current.distance));
  };

  const onTouchEnd = (event: React.TouchEvent) => {
    if (event.touches.length < 2) {
      pinchStart.current = null;
      setManipulating(false);
    }
  };

  /* 放大之后用鼠标拖动来平移。没放大时拖动没有意义。 */
  const drag = React.useRef<{
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const onPointerDown = (event: React.PointerEvent) => {
    if (scale === MIN_SCALE || event.pointerType === "touch") return;

    drag.current = {
      x: event.clientX,
      y: event.clientY,
      offsetX: offset.x,
      offsetY: offset.y,
    };
    setManipulating(true);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (!drag.current) return;

    setOffset({
      x: drag.current.offsetX + (event.clientX - drag.current.x),
      y: drag.current.offsetY + (event.clientY - drag.current.y),
    });
  };

  const onPointerUp = () => {
    drag.current = null;
    setManipulating(false);
  };

  if (failedUrl === url) return <p role="img" aria-label="图片加载失败" className="p-6 text-(--lightbox-foreground)">图片加载失败</p>;

  return (
    <div
      className={
        scale === MIN_SCALE
          ? "pointer-events-none flex h-full w-full items-center justify-center"
          : "pointer-events-none flex h-full w-full items-center justify-center cursor-grab active:cursor-grabbing"
      }
      style={{ touchAction: "none" }}
      onWheel={onWheel}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerUp}
      // 双击在「铺满」与「2 倍」之间切换 —— 看图时最常用的两个档位。
      onDoubleClick={() => applyScale(scale > MIN_SCALE ? MIN_SCALE : 2)}
    >
      {/*
        `translate` 在缩放之后的坐标系里生效，所以要让图片在**屏幕上**移动 `offset`
        像素，传进去的必须是 `offset / scale`。写成 `translate(offset)` 的话，放得越
        大、同样的拖动就走得越远 —— 那是一眼能看出但很难说清哪里错了的那种手感。
      */}
      {/* 地址可能来自设置或上传，形状不确定，所以不走 next/image。 */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={alt ?? ""}
        draggable={false}
        onError={() => setFailedUrl(url)}
        style={{
          transform: `scale(${scale}) translate(${offset.x / scale}px, ${offset.y / scale}px)`,
          // 直接操纵期间关掉过渡 —— 见 `TRANSITION` 那段说明。
          transition: manipulating || reduceMotion ? "none" : TRANSITION,
        }}
        className="pointer-events-auto h-auto max-h-full w-auto max-w-full object-contain select-none"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 灯箱                                                                        */
/* -------------------------------------------------------------------------- */

export function ImageLightbox({
  images,
  index,
  direction,
  onClose,
  onNavigate,
  isRevealed,
  onRevealedChange,
  label,
}: {
  images: LightboxImage[];
  index: number;
  /** 这一次换页往哪边翻。由 `useImageLightbox` 给 —— 它在 `navigate` 被调用时就知道。 */
  direction: StepDirection;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
  isRevealed: (id: string) => boolean;
  onRevealedChange: (id: string, next: boolean) => void;
  /** 无障碍标签的主体（「XX 的图片」）。省略时只写「图片」。 */
  label?: string;
}) {
  const current = images[index];
  const dialogRef = useDialogFocus();
  React.useEffect(() => lockPageScroll(), []);

  /*
    减弱动效把时长压到 0。CSS 那边那把「把 --duration-* 压到 1ms」的开关管不到这里 ——
    这里的时间是 JS 交给 motion 的，所以要用 motion 自己的偏好检测。
  */
  const reduceMotion = useReducedMotion();

  /*
    键盘与滚动锁。

    方向键翻页、Esc 关闭是灯箱的通用约定。滚动必须锁住：不锁的话，在灯箱里滚轮会把底下
    的正文滚走，关掉之后读者会发现自己已经不在原来那一段了 —— 而那是最容易被忽略、又最
    容易被读者归咎于「这个网站有问题」的一种错。
  */
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (images.length > 1 && event.key === "ArrowLeft") {
        onNavigate((index - 1 + images.length) % images.length);
      }
      if (images.length > 1 && event.key === "ArrowRight") {
        onNavigate((index + 1) % images.length);
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [index, images.length, onClose, onNavigate]);

  if (!current || typeof document === "undefined") return null;

  return createPortal(
    /*
      根节点是 motion 的元素，因为它要播退场 —— 调用方一置假就立刻卸载，此前这里
      **完全没有动画**，关掉与打开都是瞬移。调用方那边套一层 `ModalPresence` 托住时机，
      两者是一对，少任何一个退场都不会播。理由详见 components/ui/modal-presence.tsx。
    */
    <motion.div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={label ? `${label}的图片` : "图片"}
      // 点背景关闭：全屏看图的通用手势，比去找那个关闭按钮快。
      onClick={(event) => {
        const target = event.target;
        if (target instanceof Element && target.closest("img, button, a, [role='button']")) return;
        onClose();
      }}
      className="fixed inset-0 z-50 flex flex-col bg-(--lightbox-scrim)"
      initial={{ opacity: 0 }}
      animate={{
        opacity: 1,
        transition: { duration: reduceMotion ? 0 : SCRIM_ENTER_S, ease: EASE.standard },
      }}
      exit={{
        opacity: 0,
        transition: { duration: reduceMotion ? 0 : SCRIM_EXIT_S, ease: EASE.exit },
      }}
    >
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-xs text-(--lightbox-foreground)/70 tabular-nums">
          {index + 1} / {images.length}
        </span>

        <div className="flex items-center gap-2">
          {/*
            在新标签页打开原图。

            灯箱是**看**图的地方，而有时真正需要的是把图存下来、看到像素、或者丢给别的
            工具 —— 那些都需要原图本身的一份地址。做成按钮而不是右键菜单：右键菜单在
            触屏上不存在。
          */}
          <a
            href={current.url}
            target="_blank"
            rel="noreferrer noopener"
            aria-label="在新标签页打开原图"
            className="grid size-8 place-items-center rounded-full bg-(--lightbox-foreground)/15 text-(--lightbox-foreground) transition-colors hover:bg-(--lightbox-foreground)/25"
          >
            <ImageIcon className="size-4" />
          </a>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="grid size-8 place-items-center rounded-full bg-(--lightbox-foreground)/15 text-(--lightbox-foreground) transition-colors hover:bg-(--lightbox-foreground)/25"
          >
            <XIcon className="size-4" />
          </button>
        </div>
      </div>

      <motion.div
        className="flex min-h-0 flex-1 items-center justify-center gap-3 px-4 pb-6"
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{
          opacity: 1,
          scale: 1,
          transition: {
            duration: reduceMotion ? 0 : FIGURE_ENTER_S,
            ease: EASE.entrance,
          },
        }}
        exit={{
          opacity: 0,
          scale: 0.98,
          transition: {
            duration: reduceMotion ? 0 : FIGURE_EXIT_S,
            ease: EASE.exit,
          },
        }}
      >
        {images.length > 1 ? (
          <button
            type="button"
            onClick={(event) => {
              // 翻页按钮上的点击不该顺带把灯箱关掉。
              event.stopPropagation();
              onNavigate((index - 1 + images.length) % images.length);
            }}
            aria-label="上一张"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-(--lightbox-foreground)/15 text-(--lightbox-foreground) transition-colors hover:bg-(--lightbox-foreground)/25"
          >
            <ChevronLeftIcon className="size-5" />
          </button>
        ) : null}

        {/*
          遮罩在缩放层**外面**：它不该跟着一起放大。跟着放大的话，放到 4 倍时右下角那个
          「隐藏」药丸会变成一个巨大的椭圆 —— 而它是界面的一部分，不是图片的一部分。
        */}
        {/*
          翻页时的左右渐隐渐显。此前是按 `key={current.id}` 直接重挂 —— 硬切。
          与相册详情共用同一套（components/ui/media-crossfade.tsx）。

          ⚠️ 这里用 `mode="wait"`：图片与左右两个翻页按钮在**同一个 flex 行**里。
          若让两页重叠，它们会各占一个 flex 项并排站开，而不是叠在中间。依次过渡就没有
          这个问题，而「旧的先退、新的再进」同样读作左右翻页。
        */}
        <MediaCrossfade
          stepKey={current.id}
          direction={direction}
          mode="wait"
          className="relative h-full w-full"
        >
          <AgeMask
            rating={current.ageRating}
            revealed={isRevealed(current.id)}
            onRevealedChange={(next) => onRevealedChange(current.id, next)}
            className="h-full w-full rounded-xl"
          >
            {/* `key` 让换图时重新挂载，缩放与位移自然归零。 */}
            <ZoomableImage key={current.id} url={current.url} alt={current.alt} />
          </AgeMask>
        </MediaCrossfade>

        {images.length > 1 ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onNavigate((index + 1) % images.length);
            }}
            aria-label="下一张"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-(--lightbox-foreground)/15 text-(--lightbox-foreground) transition-colors hover:bg-(--lightbox-foreground)/25"
          >
            <ChevronRightIcon className="size-5" />
          </button>
        ) : null}
      </motion.div>
    </motion.div>,
    document.body,
  );
}
