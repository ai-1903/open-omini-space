"use client";

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  InfoIcon,
  ScalingIcon,
  XIcon,
} from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { lockPageScroll } from "@/lib/browser-scroll-lock";

import { AgeMask } from "@/components/media/age-mask";
import { ShotOnBadgeFor } from "@/components/site/shot-on-badge";
import {
  MediaCrossfade,
  type StepDirection,
} from "@/components/ui/media-crossfade";
import type { GalleryPhotoContract } from "@/lib/data/collections";
import { motionDurationMs } from "@/lib/motion";
import {
  formatAperture,
  formatBytes,
  formatExposure,
  formatFocalLength,
  formatImageFormat,
  formatTakenAt,
} from "@/lib/photo-format";
import { thumbhashToDataUrl } from "@/lib/thumbhash";

/**
 * 照片详情（光箱）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三件事各自解决一个真问题
 * ══════════════════════════════════════════════════════════════════════════
 *
 *  1. **从点击位置展开** —— 那不是装饰。瀑布流与全屏之间原本是一次「跳变」，
 *     而人刚点的那一格在哪里，是他判断「现在看的是哪一张」的线索。展开的
 *     那 400 毫秒把这条线索接上了（做法见下面的 `flip`）。
 *
 *  2. **原图进度圆环** —— 中清图（1280 px）几乎立刻就到，但原图可能是十几 MB。
 *     没有进度时，人看到的是「图已经在了，但放大之后一直是糊的」，而**不知道
 *     正在发生什么**。圆环回答的是这一个问题。
 *
 *  3. **info 面板** —— 拍摄参数在瀑布流的悬停里放不下（那里只有标题、格式、
 *     分辨率、大小）。参数是这一页的另一半意义：一个相册不只是给人看图，
 *     也是给人看**这些图是怎么来的**。
 */

const MIN_SCALE = 1;
const MAX_SCALE = 8;
const DOUBLE_CLICK_SCALE = 2.5;

/**
 * 展开动画的时长与曲线，走 `--duration-slower` 与 `--ease-entrance`
 * （见 src/styles/motion.css）。
 *
 * 这两个值此前写死在这里：420ms 加一条 cubic-bezier。收敛进 token 之后时长落到 500ms
 * （档位里最近的一档是 slower），这是这次改动里少数几处观感真的会变的地方，慢了约 80ms。
 * 400 上下原本是「看得出从哪来」与「不觉得在等」之间的位置；若实际看下来觉得拖沓，
 * 该改的是 motion.css 里那一档，不要改回这里 —— 一改回来，两个灯箱就又各说各话了。
 *
 * 收起动画的卸载定时器读的是同一个 token（见下面的 effect），所以两者不会错开，
 * 在减弱动效下也会一起缩短。
 */

/** 图片在视口里占的比例。留出的边是给关闭按钮、信息按钮与说明文字的。 */
const STAGE_WIDTH_RATIO = 0.92;
const STAGE_HEIGHT_RATIO = 0.82;

/**
 * 缩放与平移。
 *
 * ⚠️ `id` 是它的一部分，不是另开一个 state —— 见下面 `view` 那一段的说明。
 */
type ViewState = {
  id: string;
  zoom: number;
  x: number;
  y: number;
};

export function PhotoLightbox({
  photos,
  index,
  sourceRect,
  showShotOn,
  direction,
  onNavigate,
  onClose,
}: {
  photos: readonly GalleryPhotoContract[];
  index: number;
  /** 被点击那一格在视口里的位置。缺席时（比如翻页之后）退化为直接弹出。 */
  sourceRect: DOMRect | null;
  /** 站主那个开关（设置 → 外观 → 相册）。 */
  showShotOn: boolean;
  /**
   * 这一次换页是往哪边翻。**由调用方给** —— 它在按下「上一张 / 下一张」的那一刻就知道，
   * 而这里只知道新的下标（见 components/ui/media-crossfade.tsx 抬头那段）。
   */
  direction: StepDirection;
  onNavigate: (next: number) => void;
  onClose: () => void;
}) {
  const photo = photos[index]!;
  const dialogRef = useDialogFocus();
  const hasPrev = index > 0;
  const hasNext = index < photos.length - 1;

  const [infoOpen, setInfoOpen] = React.useState(false);

  /*
    「适龄遮罩揭开了没有」，**按照片记**。

    ⚠️ 此前这里没有状态，靠给 `AgeMask` 挂 `key={photo.id}` 让它自己复位 ——
    而那一个 key 会重挂**整个舞台**，包括里面那层做翻页过渡的 `MediaCrossfade`。
    重挂之后 `AnimatePresence` 面对的是一次全新挂载，永远等不到 key 变化，
    于是翻页的左右渐隐渐显**一次都没跑过**：换图是一步到位的硬切。

    换成受控的写法，复位靠「这一张有没有记录」而不是靠重挂 —— 舞台因此活得下来，
    过渡也就跑得起来。顺带还对齐了信息灯箱那边的做法（那边一直是受控的）。
  */
  const [revealed, setRevealed] = React.useState<Record<string, boolean>>({});
  const isRevealed = (id: string) => revealed[id] ?? false;
  const onRevealedChange = (id: string, next: boolean) =>
    setRevealed((prev) => ({ ...prev, [id]: next }));

  /* 视口尺寸。窗口变化时要重算 —— 不重算的话，横竖切换之后图片会顶出屏幕。 */
  const [viewport, setViewport] = React.useState(() => ({
    width: typeof window === "undefined" ? 1280 : window.innerWidth,
    height: typeof window === "undefined" ? 800 : window.innerHeight,
  }));

  React.useEffect(() => {
    const update = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });

    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  /* 这一张按原始比例、装进舞台之后的大小。 */
  const fitted = fitWithin(
    photo.width,
    photo.height,
    viewport.width * STAGE_WIDTH_RATIO,
    viewport.height * STAGE_HEIGHT_RATIO,
  );

  const original = useOriginalImage(photo.url);

  /*
    原图与中清图均未解码完成期间，先铺 ThumbHash 解出的色块；否则该时段为一块
    透明底，灯箱内只剩模糊背景。

    ThumbHash 值只解码一次：解码需执行一遍逆 DCT，而本组件会因缩放、翻页反复
    重渲染；照片变化（ThumbHash 值变化）时才重算。
  */
  const placeholder = React.useMemo(
    () => thumbhashToDataUrl(photo.thumbhash),
    [photo.thumbhash],
  );

  /* ---------------------------------------------------------------------- */
  /* 展开与收回                                                              */
  /* ---------------------------------------------------------------------- */

  /*
    ══════════════════════════════════════════════════════════════════════════
      三个阶段，而不是一个「打开着没有」的布尔
    ══════════════════════════════════════════════════════════════════════════
    展开与收回是**同一个动画的两个方向**，所以它们该共用一套状态：

      `opening`  首帧停在起点那一格上（还没有过渡），等两帧之后转 `open`
      `open`     正常的展开态 —— 缩放、拖拽都在这个阶段
      `closing`  又回到起点那一格，等过渡跑完才真的卸载

    ⚠️ 用两个布尔（`open` + `closing`）也能写，但那会允许「又关闭又打开」这种
    不存在的状态。三个互斥的阶段没有这个缝。

    `sourceRect` 缺席时（翻过页了）直接进 `open` —— 没有起点可收回，
    关闭就退化成一次淡出。
  */
  const [phase, setPhase] = React.useState<"opening" | "open" | "closing">(
    sourceRect === null ? "open" : "opening",
  );

  /* 停在起点那一格上（首帧与收回时都是）。 */
  const atSource = phase !== "open";

  /*
    两帧 rAF 之后再开始过渡：一帧不够 —— 浏览器可能把「首次带起点样式的渲染」
    与「改样式」合进同一次绘制，那样就没有起点可过渡，效果是直接弹出。
  */
  React.useEffect(() => {
    if (phase !== "opening") return;

    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setPhase("open"));
    });

    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [phase]);

  /*
    收回：动画跑完才真正卸载。

    ⚠️ 这里是「先动画面、后卸载」，而不是「先卸载、再让某个东西飞回原位」——
    后者要求把图片的当前位置交给另一个组件，而那正是最容易写出「收错格」的做法。

    ⚠️ 依赖里**只有 `phase`**，`onClose` 走 ref。原因是 `onClose` 由调用方每次渲染
    新建（`() => setOpened(null)`），把它放进依赖会让这个计时器每次渲染都重置 ——
    症状是「点了关闭，动画停在那里不动」，而它看起来像是过渡没配好。
  */
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  React.useEffect(() => {
    if (phase !== "closing") return;

    const timer = setTimeout(
      () => onCloseRef.current(),
      motionDurationMs("--duration-slower", 500),
    );
    return () => clearTimeout(timer);
  }, [phase]);

  /**
   * 请求关闭：有起点可收回就先播收回动画，否则直接走。
   *
   * ⚠️ 界面上的每一处关闭（Esc、右上角、点空白、信息面板里那个「收起」）都走这里，
   * 不是一个直接调 `onClose` 的快捷方式 —— 有一条漏掉，那一条就是「瞬间消失」。
   */
  const requestClose = React.useCallback(() => {
    /*
      ⚠️ 信息面板要**跟着一起收起**，而不是等灯箱卸载时被动消失。

      不写这一句的话：面板开着时点空白，灯箱开始它 500ms 的收回动画，
      而面板一直好端端地杵在那儿，直到整个灯箱被卸载的那一帧**凭空不见** ——
      站主 2026-09-13 报的正是这个（「会突然消失，没有加载动画」）。

      两段动画现在同时起跑：面板滑出是 `--duration-slow`（300ms），灯箱收回是
      `--duration-slower`（500ms）—— 面板先滑完，灯箱再收最后那 200ms，
      看起来是「一起收」的。
    */
    setInfoOpen(false);

    if (sourceRect === null) {
      onCloseRef.current();
      return;
    }

    setPhase("closing");
  }, [sourceRect]);



  /* ---------------------------------------------------------------------- */
  /* 缩放与平移                                                              */
  /* ---------------------------------------------------------------------- */

  const [viewState, setViewState] = React.useState<ViewState>({
    id: photo.id,
    zoom: 1,
    x: 0,
    y: 0,
  });

  /*
    换一张照片时归位。不归位的话，从放大的第 3 张翻到第 4 张会**继承**那个倍率，
    而人的预期是「翻到下一张 = 从头看」。

    ⚠️ 归位是**算**出来的，而不是用一个 effect 去改 state —— 后者除了会被
    `set-state-in-effect` 拦下，还有一个真实的毛病：effect 里的重置发生在渲染
    **之后**，于是换张那一帧会先按旧倍率画一次、再跳回 1 倍，是一帧可见的闪动。

    做法是让 state 自己记住它属于哪一张：`id` 对不上就当作没被操作过，按默认值
    渲染；等用户真的去缩放或拖拽时，写回的自然是当前这一张的 id。
  */
  const view: ViewState =
    viewState.id === photo.id
      ? viewState
      : { id: photo.id, zoom: 1, x: 0, y: 0 };

  const photoId = photo.id;
  const baseFor = React.useCallback(
    (previous: ViewState): ViewState =>
      previous.id === photoId
        ? previous
        : { id: photoId, zoom: 1, x: 0, y: 0 },
    [photoId],
  );

  /**
   * 把平移量限制在「图片还看得见」的范围内。
   *
   * 放大之后能拖是必须的，但能无限拖就会把图片推到屏幕外 —— 而那时人手里
   * 什么都没有，只剩下一个关掉重来的选项。上限取「图片超出舞台的那部分的一半」，
   * 于是边缘最多拖到舞台边上，再往外就不动了。
   */
  const clampPan = React.useCallback(
    (next: ViewState): ViewState => {
      const overflowX = Math.max(
        0,
        (fitted.width * next.zoom - viewport.width * STAGE_WIDTH_RATIO) / 2,
      );
      const overflowY = Math.max(
        0,
        (fitted.height * next.zoom - viewport.height * STAGE_HEIGHT_RATIO) / 2,
      );

      return {
        id: next.id,
        zoom: next.zoom,
        x: Math.min(overflowX, Math.max(-overflowX, next.x)),
        y: Math.min(overflowY, Math.max(-overflowY, next.y)),
      };
    },
    [fitted.width, fitted.height, viewport.width, viewport.height],
  );

  /**
   * 归位：回到 100%（也就是「整幅装进舞台」的那个倍率）。
   *
   * ── 为什么需要一个按钮，而不是只有双击 ──────────────────────────────────
   * 双击确实能在 100% 与 2.5 倍之间来回切，但**双击是一个需要被告知的手势**：
   * 一个把图片滚到 6 倍、找不到北的人，最自然的动作是**找一个按钮**。
   * 站主 2026-09-13 就是这么说的：「加一个缩放按钮，点击后立刻缩放回 100%」。
   *
   * ⚠️ 位移**必须一起归零**。只改倍率的话，那个被拖出来的偏移还在，于是图片回到
   * 100% 却不在中间 —— 看起来像是「归位坏了」，而不是「少清了一步」。
   */
  const resetZoom = React.useCallback(() => {
    setViewState((previous) => {
      const base = baseFor(previous);

      return clampPan({ id: base.id, zoom: MIN_SCALE, x: 0, y: 0 });
    });
  }, [baseFor, clampPan]);

  /**
   * 以某个屏幕坐标为不动点缩放。
   *
   * ── 为什么不动点非要有 ──────────────────────────────────────────────────
   * 滚轮缩放如果只改倍率，图片会**朝中心缩**，于是光标指着的那一处会滑走 ——
   * 人接着要做的事是「把刚才那一处移回来」。而按住不动点缩放的效果是「光标
   * 底下一直是同一块画面」，这正是所有看图工具的做法。
   *
   * 推导：设不动点为 `c`（相对图片中心），当前位移 `t`、倍率 `s`。要满足
   * `c = p · s + t`（`p` 是图像上的点），缩放后 `c = p · s' + t'`。两式消去 `p`：
   *
   *     t' = t + (c − t) · (1 − s'/s)
   */
  const zoomAt = React.useCallback(
    (factor: number, clientX: number, clientY: number) => {
      setViewState((previous) => {
        const base = baseFor(previous);
        const zoom = Math.min(
          MAX_SCALE,
          Math.max(MIN_SCALE, base.zoom * factor),
        );
        if (zoom === base.zoom) return base;

        /* 回到 1 倍时归位。留着一个非零位移的话，「最小倍率下图片不在正中」
           会显得像是排版坏了 —— 而那个位移是刚才拖出来的，此刻已经没有意义。 */
        if (zoom === MIN_SCALE) return { id: base.id, zoom, x: 0, y: 0 };

        const ratio = zoom / base.zoom;
        const originX = clientX - viewport.width / 2;
        const originY = clientY - viewport.height / 2;

        return clampPan({
          id: base.id,
          zoom,
          x: base.x + (originX - base.x) * (1 - ratio),
          y: base.y + (originY - base.y) * (1 - ratio),
        });
      });
    },
    [baseFor, clampPan, viewport.width, viewport.height],
  );

  const stageRef = React.useRef<HTMLDivElement>(null);

  /*
    ⚠️ 滚轮**必须**手动 `addEventListener`，不能用 React 的 `onWheel`：

    React 把 `wheel` 挂在根节点上且是**被动**监听（`passive: true`），于是在处理
    函数里调用 `preventDefault()` 不但无效，控制台还会警告 —— 症状是「缩放的同时
    页面也在滚」。要拿到可取消的监听，只能自己注册。
  */
  React.useEffect(() => {
    const element = stageRef.current;
    if (!element) return;

    /* 展开与收起的那几百毫秒里不接缩放 —— 接了会让图片从收起的半路上被拽回来，
       而那看着像是动画坏了。 */
    if (atSource) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
    };

    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoomAt, atSource]);

  /* 双指缩放。与滚轮同一个不动点模型，中点即光标。 */
  React.useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    if (atSource) return;

    let previousDistance = 0;

    const distance = (touches: TouchList) => {
      const [a, b] = [touches[0]!, touches[1]!];
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      previousDistance = distance(event.touches);
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 2 || previousDistance === 0) return;

      /* 不挡的话，浏览器自己那套「双指缩放整个页面」会同时生效 ——
         结果是页面被放大、而图片只是跟着变大了一点点。 */
      event.preventDefault();

      const next = distance(event.touches);
      const [a, b] = [event.touches[0]!, event.touches[1]!];

      zoomAt(
        next / previousDistance,
        (a.clientX + b.clientX) / 2,
        (a.clientY + b.clientY) / 2,
      );

      previousDistance = next;
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) previousDistance = 0;
    };

    element.addEventListener("touchstart", onTouchStart, { passive: true });
    element.addEventListener("touchmove", onTouchMove, { passive: false });
    element.addEventListener("touchend", onTouchEnd, { passive: true });

    return () => {
      element.removeEventListener("touchstart", onTouchStart);
      element.removeEventListener("touchmove", onTouchMove);
      element.removeEventListener("touchend", onTouchEnd);
    };
  }, [zoomAt, atSource]);

  /* 拖拽平移。只在放大之后有意义 —— 1 倍时图片本来就完整地摆在那儿。 */
  const drag = React.useRef<{
    x: number;
    y: number;
    viewX: number;
    viewY: number;
  } | null>(null);

  const onPointerDown = (event: React.PointerEvent) => {
    if (atSource || view.zoom <= MIN_SCALE) return;

    drag.current = {
      x: event.clientX,
      y: event.clientY,
      viewX: view.x,
      viewY: view.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const start = drag.current;
    if (!start) return;

    setViewState((previous) =>
      clampPan({
        id: previous.id,
        zoom: baseFor(previous).zoom,
        x: start.viewX + (event.clientX - start.x),
        y: start.viewY + (event.clientY - start.y),
      }),
    );
  };

  const onPointerUp = (event: React.PointerEvent) => {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const onDoubleClick = () => {
    setViewState((previous) => {
      const base = baseFor(previous);

      return clampPan({
        id: base.id,
        /* 已经在放大状态就回到整幅，否则推到 2.5 倍 —— 双击是「看全」与
           「看细」之间的一个扳机，推到一个固定倍率比推到一个记住的倍率可预期。 */
        zoom: base.zoom > MIN_SCALE ? MIN_SCALE : DOUBLE_CLICK_SCALE,
        x: 0,
        y: 0,
      });
    });
  };



  /**
   * 起点的位移与倍率。
   *
   * 做法是 FLIP：图片**先按最终尺寸布局**（`fitted`，由库里那对宽高算出来，
   * 不依赖图片是否已下载），再用 `transform` 把它搬回被点击那一格的位置与大小，
   * 然后把这个 transform 撤销掉。
   *
   * ⚠️ 之所以能这么做，还是因为 `width` / `height` 在库里 —— 目标矩形是**算**
   * 出来的，不需要等图片加载完再测量。等测量的话，起点就定不下来。
   */
  const flip = React.useMemo(() => {
    if (!sourceRect || !atSource) return null;

    return {
      x: sourceRect.left + sourceRect.width / 2 - viewport.width / 2,
      y: sourceRect.top + sourceRect.height / 2 - viewport.height / 2,
      scale: sourceRect.width / fitted.width,
    };
  }, [sourceRect, atSource, fitted.width, viewport.width, viewport.height]);

  /*
    ⚠️ 收起时**不经过用户的缩放状态**，直接回到那一格。

    看着像是丢了一帧（前一刻还放大着，下一刻就到格子里了），但那是**对的**：
    「收回去」本来就该是一次快速的缩小，而先归位倍率再收会是两段动画 ——
    中间那一段在做什么，看的人没有解释。
  */
  const transform = flip
    ? `translate(${flip.x}px, ${flip.y}px) scale(${flip.scale})`
    : `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;

  /* ---------------------------------------------------------------------- */
  /* 键盘                                                                    */
  /* ---------------------------------------------------------------------- */

  /*
    ⚠️ 事件挂在 `window` 而不是这个容器上 —— 容器是 `fixed` 的，但焦点可能仍在
    下面那页的某个元素上（比如刚点过的那个格子）。挂容器上时，方向键会落空。
  */
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        /* 信息面板开着时 Esc 先关面板 —— 不然人得按两次，而第二次关掉的是他
           其实还想看的那张图。 */
        if (infoOpen) {
          setInfoOpen(false);
          return;
        }

        requestClose();
        return;
      }

      if (event.key === "ArrowLeft" && index > 0) onNavigate(index - 1);
      if (event.key === "ArrowRight" && index < photos.length - 1) {
        onNavigate(index + 1);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [index, photos.length, onNavigate, requestClose, infoOpen]);

  /* 锁背景滚动：不锁的话，滚轮会滚到底下那一页去 —— 而遮罩是全屏的，
     人看到的是「画面没动，但关掉之后发现已经滚到别处了」。 */
  React.useEffect(() => {
    const releaseScroll = lockPageScroll();
    return () => {
      releaseScroll();
    };
  }, []);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={photo.title || "照片详情"}
      /*
        ⚠️ `overflow-hidden` 是给信息面板那条滑出动画用的：它收起时被
        `translate-x-full` 推到右边屏幕外 —— 没有这一条，某些浏览器会给那个
        超出的盒子生成一条横向滚动条，于是「收起信息」会让整个页面能横着滚一下。

        它顺带也让背景那层 `scale-110` 真的只在视口内显示。
      */
      /*
        层级 60：压在音乐舱（fixed z-50）之上，又留在反馈弹层之下（Toast / 抽屉
        z-[100]，Modal z-[110]）。灯箱为全屏覆盖层；与反馈弹层同时出现时，反馈的
        信息应当仍能盖在照片前面：两者不是同一类内容，先看完提示再继续看图。
      */
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-hidden"
      /*
        ⚠️⚠️ 这里**也必须**是 `requestClose`，不能是 `onClose`。

        舞台是 `size-full`、铺满这一层，所以「点空白」的点击先落在舞台上 ——
        但它**会继续冒泡到这一层**，而这一层直接调 `onClose` 就把收回动画跳过了。
        症状正是站主 2026-09-13 报的：「点空白区域时没有返回动画」，
        而右上角那个关闭按钮是好的 —— 因为按钮里 `stopPropagation` 了。

        换句话说：**这条路径上只要有一处没走 `requestClose`，那一条就是瞬间消失**，
        而它看起来像是「动画只做了一半」。
      */
      onClick={requestClose}
    >
      {/*
        ══════════════════════════════════════════════════════════════════════
          背景是**两层**，不是一层 —— 第二层在补第一层的漏
        ══════════════════════════════════════════════════════════════════════

        ── 第一层：当前画面的模糊放大版 ──────────────────────────────────────
        站主 2026-09-12 要的。除了好看，它解决一个真问题：竖图与横图混在一起时，
        屏幕两侧会留出大片空白 —— 用同一个画面的模糊版填满，观感上更接近「一块底」。

        ⚠️ 用的是 `thumbUrl` 加模糊，不是占位那张图：占位图铺满全屏只会是一片色块，
        而这里的模糊**要能看出是什么画面**才算「同一张底」。
        📌 占位那一档现在是 ThumbHash（原先是一张 24px 的 webp），放弃它的理由没变。

        模糊半径是标尺里没有的 80px（`blur-2xl` 是 40px）。用任意值而不是
        `blur-3xl`：那一档是 64px，站主要的「再高一倍」在观感上差一口气。

        ── ⚠️ 第二层不是「压暗」，它是来**盖住第一层的边缘**的 ──────────────
        `filter: blur()` 会让元素的边缘**采样到透明**，于是四周变淡。第一层那个
        `scale-110`（放大 10%）本来刚好够把 40px 的模糊边缘推出视口 ——
        而模糊加到 80px 之后**就不够了**：那一圈淡边开始透出后面的页面，
        看起来像「灯箱四周漏了」。

        站主 2026-09-13 报的正是这个，而他给的修法是对的：**不要只靠给图片加虚化，
        上面再盖一层带 `backdrop-filter` 的遮罩**。

        `backdrop-blur` 模糊的是**它下面透出来的东西**（那一圈露出来的页面），
        而遮罩元素自己是个不透明的全屏矩形、没有会被采样成透明的边缘 ——
        于是「漏光」这条路被堵死了。`bg-black/60` 同时负责压暗，让前景的图片与
        按钮始终读得清。

        📌 判据：**`filter: blur()` 的元素，边缘一定会淡** —— 它要靠「放大到边缘
        移出视口」来藏，而那个放大倍数必须跟着模糊半径一起长大。忘了跟着调，
        就是这次这个「四周透出后面的组件」。
      */}
      {/*
        ⚠️ 这一层要**交叉淡入淡出**，不能直接换 `background-image`。

        原先它是一块 div，背景图跟着当前照片走 —— 换下一张时那个字符串当场就换了，
        于是整屏的模糊底色是**硬切**的。而它铺满整个屏幕，硬切的那一下比主图那点
        位移显眼得多，看起来就像「翻页根本没有过渡」。

        外面那一层留着管开与关的淡入淡出（`atSource`），里面这一层管翻页 ——
        两件事分开，各自只做各自的。
      */}
      <div
        aria-hidden
        className="absolute inset-0 transition-opacity duration-(--duration-slower)"
        style={{ opacity: atSource ? 0 : 1 }}
      >
        <MediaCrossfade
          stepKey={photo.id}
          direction={direction}
          /* 背景不位移，只换色 —— 见 `shiftPx` 那一段。 */
          shiftPx={0}
          className="absolute inset-0"
        >
          <div
            className="absolute inset-0 scale-110 bg-cover bg-center blur-[80px]"
            style={{
              backgroundImage: `url(${photo.thumbUrl})`,
              backgroundColor: "var(--background)",
            }}
          />
        </MediaCrossfade>
      </div>
      <div
        aria-hidden
        className="absolute inset-0 bg-black/60 backdrop-blur-2xl transition-opacity duration-(--duration-slower)"
        style={{ opacity: atSource ? 0 : 1 }}
      />

      <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
        {/*
          ⚠️ **只在放大之后才出现**（`view.zoom > MIN_SCALE`）。

          100% 时它点了没有任何效果 —— 而一个「按下去没反应」的按钮，比没有这个
          按钮更让人怀疑是不是坏了。它要回答的问题是「我放大过头了，怎么回去」，
          而那个问题只在放大之后才存在。

          它**不进 `atSource` 那套禁用**（展开与收起期间它照样能按）：收起本来就要
          回到起点，那时按它只是把倍率先归零，两者不冲突。
        */}
        {view.zoom > MIN_SCALE ? (
          <IconButton label="回到 100%" onClick={resetZoom}>
            <ScalingIcon className="size-5" />
          </IconButton>
        ) : null}

        <IconButton
          label={infoOpen ? "收起信息" : "查看拍摄信息"}
          active={infoOpen}
          onClick={() => setInfoOpen((open) => !open)}
        >
          <InfoIcon className="size-5" />
        </IconButton>
        <IconButton label="关闭" onClick={requestClose}>
          <XIcon className="size-5" />
        </IconButton>
      </div>

      {hasPrev ? (
        <NavButton
          side="left"
          label="上一张"
          onClick={() => onNavigate(index - 1)}
        />
      ) : null}
      {hasNext ? (
        <NavButton
          side="right"
          label="下一张"
          onClick={() => onNavigate(index + 1)}
        />
      ) : null}

      {/*
        舞台。点是它才关闭 —— 图片自己会拦下点击（见下），所以「点空白关闭」
        与「拖拽查看」不会互相干扰。

        ⚠️ `cursor-grab` 只在放大之后才对：1 倍时它什么也拖不动，
        那个光标会让人以为丢了什么。
      */}
      {/*
        ══════════════════════════════════════════════════════════════════════
          ⚠️ 适龄遮罩套在**舞台**这一层，不是套在图片那个盒子上
        ══════════════════════════════════════════════════════════════════════
        站主要的：详情里用「右下角那个显示/隐藏按钮」那种交互（`AgeMask`）。

        直觉是把 `AgeMask` 包住图片 —— **那会坏掉两件事**：

          · `AgeMask` 的根带 `overflow-hidden`，而图片要放大到 6 倍、要能拖出
            它那个盒子 —— 包住就全裁在盒子里了；
          · 更要命的是，`AgeMask` 的按钮是 `absolute right-2 bottom-2`，
            而图片那一层带着 `transform: scale(zoom)` —— 按钮会跟着一起放大，
            放到 4 倍就变成一个巨大的椭圆（后台灯箱的注释里记过这条）。

        套在舞台这一层两个问题一起没了：舞台是 `size-full`、不参与缩放，
        所以 `overflow-hidden` 裁的只是灯箱边界（那本来就是屏幕边界），
        而按钮稳稳待在**灯箱的右下角** —— 正是站主要的位置。

        ⚠️ 这里**没有** `key={photo.id}`，而这是有意的。

        它原先有，用来让「揭开了没有」在翻页时复位。但那个 key 会连同舞台一起重挂，
        翻页过渡因此从来没跑起来（见 `revealed` 那一段）。复位改由受控状态承担：
        记录按照片 id 存，翻到没记录的一张自然就是没揭开。

        ⚠️ 也不要为了同样的目的给这一层换一个只包住状态的子组件 —— 舞台、
        遮罩、按钮都在这一层下面，任何一处重挂都会把过渡打断。
      */}
      <AgeMask
        rating={photo.ageRating}
        revealed={isRevealed(photo.id)}
        onRevealedChange={(next) => onRevealedChange(photo.id, next)}
        className="z-10 flex size-full items-center justify-center"
      >
      <div
        ref={stageRef}
        className={
          view.zoom > MIN_SCALE
            ? "relative flex size-full cursor-grab items-center justify-center active:cursor-grabbing"
            : "relative flex size-full items-center justify-center"
        }
        onClick={requestClose}
      >
        <div
          style={{
            width: fitted.width,
            height: fitted.height,
            transform,
            transformOrigin: "center",
            /*
              ⚠️ 判据是 `phase === "opening"`，**不是** `flip !== null`。

              两者在展开时恰好同真，但在收起时**正好相反**：收起时 `flip` 也非
              null（图片要回到那一格），而那时恰恰**必须**有过渡。按 `flip` 判的话，
              收起会变成一次瞬移 —— 而那看起来像是「没做返回动画」。
            */
            transition:
              phase === "opening"
                ? "none"
                : "transform var(--duration-slower) var(--ease-entrance)",
            willChange: "transform",
          }}
          className="relative"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={onDoubleClick}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {/*
            翻页时两张图同时在场上：旧的往一侧淡出、新的从另一侧淡入。
            此前是按 `key={photo.id}` 直接重挂，也就是**硬切** —— 而打开与关闭却有
            500ms 的展开动画，同一段交互一头很讲究、一头很生硬。

            ⚠️ 图片用 `absolute inset-0 m-auto` 加**显式宽高**，不用 `size-full`：
            翻页时外面这个容器会立刻跳到新图的尺寸，正在退出的旧图如果也撑满，就会在
            退场第一帧跟着跳一下。显式宽高让 AnimatePresence 保留的那一份维持原样。
            （不能用 `-translate-x-1/2` 居中 —— motion 的 `x` 写的就是 transform。）
          */}
          {/*
            ⚠️ 外面这一层要给 `absolute inset-0`，不能让它当一块**静态零高**的盒子。

            静态盒子的变换照样会带着里面的绝对定位元素一起动，所以它「理论上是通的」——
            但它同时意味着这一层的高度是 0，它是不是被算进了绘制区域、会不会被父级的
            某条规则裁掉，全都不在这个组件的掌控里。铺成与舞台等大的一层之后，
            「两张图交叠在同一块地方」这件事就是**写下来**的，不靠推理。
          */}
          {/*
            ThumbHash 占位层，常驻于图片下方，而非在 `load` 事件后摘除：
            中清图换原图亦为一次 `src` 切换，切换期间同样是透明底，摘掉占位
            即会闪一下空。真图不透明时该层不可见，仅是额外一层被覆盖的底色。

            老照片无此列（`placeholder` 为 null）时退回灯箱自身的模糊背景，
            仍不会出现纯白：此处不做额外兜底，避免平白覆盖一层灰色。
          */}
          {placeholder === null ? null : (
            <div
              aria-hidden
              className="absolute inset-0 rounded-lg bg-cover bg-center"
              style={{ backgroundImage: `url(${placeholder})` }}
            />
          )}

          <MediaCrossfade
            stepKey={photo.id}
            direction={direction}
            className="absolute inset-0"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={original.objectUrl ?? photo.mediumUrl}
              alt={photo.title || "相册里的照片"}
              draggable={false}
              style={{ width: fitted.width, height: fitted.height }}
              className="absolute inset-0 m-auto rounded-lg object-contain shadow-2xl"
            />
          </MediaCrossfade>
        </div>
      </div>
      </AgeMask>

      {/* 进度圆环。原图就位之后它自己消失 —— 它回答的问题是「还要等吗」。 */}
      {original.objectUrl === null && !original.failed ? (
        <OriginalProgress progress={original.progress} total={original.total} />
      ) : null}

      {photo.title || photo.description ? (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-6 z-10 mx-auto max-w-[80ch] px-4 text-center transition-opacity duration-(--duration-slower)"
          style={{ opacity: !atSource && !infoOpen ? 1 : 0 }}
        >
          {photo.title ? (
            <p className="text-sm font-medium text-white">{photo.title}</p>
          ) : null}
          {photo.description ? (
            <p className="mt-1 text-xs leading-relaxed text-white/70">
              {photo.description}
            </p>
          ) : null}
        </div>
      ) : null}

      {/*
        ⚠️ **始终挂载**，靠 `translate-x` 进出 —— 不是 `infoOpen ? <InfoPanel/> : null`。

        条件挂载做不到滑出：组件在那一帧就没了，没有东西可以过渡。而这里要的
        「从侧边出来、回去」两段动画，用「一直在 DOM 里 + 一个位移」是最直接的写法，
        不需要像灯箱的展开/收回那样拆阶段（那边拆阶段是因为**卸载**本身要延后，
        而这里根本不用卸载）。
      */}
      <InfoPanel
        photo={photo}
        zoom={view.zoom}
        showShotOn={showShotOn}
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
      />
    </div>,
    document.body,
  );
}

/* -------------------------------------------------------------------------- */
/* 原图                                                                        */
/* -------------------------------------------------------------------------- */

type OriginalState = {
  /** 这份状态属于哪个地址。换图之后对不上就当作刚开始 —— 见下面的说明。 */
  url: string;
  objectUrl: string | null;
  /** 0–1。`total === 0` 时这个值没有意义（长度未知）。 */
  progress: number;
  /** 服务端给出的长度。0 表示没给 —— 那时进度只能显示成不确定态。 */
  total: number;
  failed: boolean;
};

/**
 * 把原图取到内存里，顺路报告进度。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么先下成 Blob，而不是直接把 `img.src` 指向原图
 * ══════════════════════════════════════════════════════════════════════════
 * 因为 `<img>` **不报告下载进度**（只有「在加载」与「加载完了」两个状态）。
 * 站主要那个圆环，就必须自己把字节读出来 —— `fetch` + `ReadableStream` 是唯一
 * 能同时拿到「已收到多少」与「一共多少」的办法。
 *
 * 代价是原图在内存里存了两份：Blob 一份、解码之后的位图一份。对一张 20 MB 的
 * 手机原图，这是几十兆的常驻 —— 单张、且切图时立刻回收（下面的 cleanup），
 * 在一个个人站点上可以接受。换来的是**确定**：进度到 100% 的那一刻，原图一定
 * 已经在内存里，切过去是零延迟、零二次请求。
 *
 * ⚠️ 失败时不抛给调用方 —— 光箱已经有中清图了，「原图没拿到」是一件可以忍受
 * 的事（退回中清图继续看），不该让整张照片打不开。
 */
function useOriginalImage(url: string): OriginalState {
  const [state, setState] = React.useState<OriginalState>(() => ({
    url,
    objectUrl: null,
    progress: 0,
    total: 0,
    failed: false,
  }));

  /*
    ⚠️ 与上面的视图状态同一个手法：重置是**算**出来的，而不是在 effect 开头
    写一句 `setState(初始值)`。这样换照片的那一帧直接就是「还没有原图」，
    不会先闪一下上一张的进度。
  */
  const original: OriginalState =
    state.url === url
      ? state
      : { url, objectUrl: null, progress: 0, total: 0, failed: false };

  React.useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    let cancelled = false;

    const load = async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok || !response.body) throw new Error("取原图失败");

        const total = Number(response.headers.get("content-length") ?? 0);
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;

          chunks.push(value);
          received += value.length;

          if (total > 0 && !cancelled) {
            setState({
              url,
              objectUrl: null,
              progress: Math.min(1, received / total),
              total,
              failed: false,
            });
          }
        }

        objectUrl = URL.createObjectURL(
          new Blob(chunks as BlobPart[], {
            type: response.headers.get("content-type") ?? "image/jpeg",
          }),
        );

        if (!cancelled) {
          setState({ url, objectUrl, progress: 1, total, failed: false });
        }
      } catch (error) {
        if (cancelled || (error as Error).name === "AbortError") return;
        console.error("[gallery] 原图没取到，退回中清图:", url, error);
        setState({ url, objectUrl: null, progress: 0, total: 0, failed: true });
      }
    };

    void load();

    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  return original;
}

/**
 * 加载进度圆环。
 *
 * ⚠️ 长度未知时（服务端没给 `content-length`）走**不确定态**：转一段固定长度的
 * 弧，而不是拿一个编出来的百分比糊弄人。一个走得理直气壮的假进度，比没有进度
 * 更让人恼火。
 */
function OriginalProgress({
  progress,
  total,
}: {
  progress: number;
  total: number;
}) {
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const determinate = total > 0;

  return (
    <div
      className="absolute bottom-6 left-6 z-20 flex items-center gap-3"
      role="status"
      aria-live="polite"
    >
      <svg viewBox="0 0 44 44" className="size-11 -rotate-90">
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="3"
        />
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="white"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={
            determinate ? circumference * (1 - progress) : circumference * 0.75
          }
          className={determinate ? undefined : "animate-spin"}
          style={determinate ? undefined : { transformOrigin: "center" }}
        />
      </svg>

      <span className="text-[11px] text-white/80">
        {determinate ? `原图 ${Math.round(progress * 100)}%` : "正在载入原图"}
      </span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 信息面板                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 拍摄参数。
 *
 * ⚠️ 每一项单独判断有没有，而不是「有相机就显示整块」：EXIF 是**逐字段稀疏**的，
 * 常见的组合是「有相机型号、没有镜头」（手机），或「有全部参数、没有时间」（相机
 * 时区没设）。不逐项判断，界面上就会出现「相机：」后面什么都没有的空行。
 */
function InfoPanel({
  photo,
  zoom,
  showShotOn,
  open,
  onClose,
}: {
  photo: GalleryPhotoContract;
  zoom: number;
  showShotOn: boolean;
  /** 在不在视野里。**面板一直是挂载的**，这个只决定它滑到哪一侧。 */
  open: boolean;
  onClose: () => void;
}) {
  const camera = [photo.cameraMake, photo.cameraModel]
    .filter(Boolean)
    .join(" ")
    .trim();

  const hasExposure =
    photo.takenAt !== null ||
    photo.lensModel !== null ||
    photo.focalLengthMm !== null ||
    photo.aperture !== null ||
    photo.exposureTime !== null ||
    photo.iso !== null ||
    photo.locationName !== "";

  return (
    <aside
      /*
        ⚠️ `inert` 是**必需**的，不是保险。

        收起之后面板只是被移出了视口 —— 它仍然在无障碍树里、仍然能被 Tab 键
        走到、里面的按钮仍然可点。而一个「看不见却点得到」的按钮是这一整块里
        最容易留下的坑：键盘用户会掉进一个空面板里出不来。
        `inert` 一次性关掉焦点、点击与无障碍暴露（React 19 支持这个属性）。
      */
      inert={!open}
      /*
        ⚠️ 过渡放在 `transform` 上，**不是** `right` 或 `width`：
        后两者每一帧都要重新布局（reflow），而 transform 只走合成。
        这条面板是盖在照片上的，掉帧看得出来。
      */
      className="absolute top-0 right-0 z-20 flex h-full w-[min(22rem,100vw)] flex-col gap-6 overflow-y-auto bg-black/75 p-6 pt-20 text-white backdrop-blur-md transition-transform duration-(--duration-slow) ease-standard"
      style={{ transform: open ? "translateX(0)" : "translateX(100%)" }}
      onClick={(event) => event.stopPropagation()}
    >
      <div>
        <h2 className="text-base font-medium">{photo.title || "未命名照片"}</h2>
        {photo.description ? (
          <p className="mt-2 text-xs leading-relaxed text-white/70">
            {photo.description}
          </p>
        ) : null}
      </div>

      <Section title="文件">
        <Row label="格式" value={formatImageFormat(photo.mimeType)} />
        <Row label="分辨率" value={`${photo.width} × ${photo.height}`} />
        <Row label="大小" value={formatBytes(photo.sizeBytes)} />
        <Row label="当前缩放" value={`${Math.round(zoom * 100)}%`} />
      </Section>

      {camera || hasExposure ? (
        <Section title="拍摄">
          {photo.locationName === "" ? null : (
            <Row label="地点" value={photo.locationName} />
          )}
          {photo.takenAt ? (
            <Row label="时间" value={formatTakenAt(photo.takenAt)} />
          ) : null}
          {camera ? <Row label="相机" value={camera} /> : null}
          {photo.lensModel ? <Row label="镜头" value={photo.lensModel} /> : null}
          {photo.focalLengthMm !== null ? (
            <Row label="焦距" value={formatFocalLength(photo.focalLengthMm)} />
          ) : null}
          {photo.aperture !== null ? (
            <Row label="光圈" value={formatAperture(photo.aperture)} />
          ) : null}
          {photo.exposureTime ? (
            <Row label="快门" value={formatExposure(photo.exposureTime)} />
          ) : null}
          {photo.iso !== null ? <Row label="ISO" value={String(photo.iso)} /> : null}

          {/*
            与上面那几行不同，它不是「某一条 EXIF 字段的值」，而是一句**结论**
            （「这是 Apple 设备拍的」）—— 所以它不套 `Row` 的标签/值骨架。

            ⚠️ 它放在这一节的**最后**，而不是插在机型那一行旁边：那一行说的是
            「设备叫什么」，这一句说的是「所以呢」，中间隔着几行参数反而更清楚。
          */}
          <ShotOnBadgeFor
            cameraModel={photo.cameraModel}
            enabled={showShotOn}
            className="mt-1 block"
          />
        </Section>
      ) : null}

      {photo.tags.length > 0 ? (
        <Section title="标签">
          <div className="flex flex-wrap gap-1.5">
            {photo.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-white/25 px-2.5 py-1 text-[11px] text-white/80"
              >
                {tag}
              </span>
            ))}
          </div>
        </Section>
      ) : null}

      <button
        type="button"
        onClick={onClose}
        className="mt-auto self-start text-xs text-white/60 underline-offset-4 hover:text-white/90 hover:underline"
      >
        收起信息
      </button>
    </aside>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-2 text-[10px] tracking-widest text-white/45 uppercase">
        {title}
      </h3>
      <div className="flex flex-col gap-1.5">{children}</div>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-xs">
      <span className="shrink-0 text-white/50">{label}</span>
      <span className="truncate text-right text-white/90">{value}</span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 小件                                                                        */
/* -------------------------------------------------------------------------- */

function IconButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={
        active
          ? "rounded-full bg-white/90 p-2 text-black transition-colors hover:bg-white"
          : "rounded-full bg-black/40 p-2 text-white transition-colors hover:bg-black/60"
      }
    >
      {children}
    </button>
  );
}

function NavButton({
  side,
  label,
  onClick,
}: {
  side: "left" | "right";
  label: string;
  onClick: () => void;
}) {
  const Icon = side === "left" ? ChevronLeftIcon : ChevronRightIcon;

  return (
    <button
      type="button"
      aria-label={label}
      onClick={(event) => {
        // 不让这次点击冒泡到遮罩 —— 否则翻页的同时会把详情关掉。
        event.stopPropagation();
        onClick();
      }}
      className={
        side === "left"
          ? "absolute left-2 z-20 rounded-full bg-black/40 p-2.5 text-white transition-colors hover:bg-black/60 sm:left-6"
          : "absolute right-2 z-20 rounded-full bg-black/40 p-2.5 text-white transition-colors hover:bg-black/60 sm:right-6"
      }
    >
      <Icon className="size-6" />
    </button>
  );
}

/** 按原始比例把一张图装进给定的框。只缩不放。 */
function fitWithin(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const ratio = Math.min(maxWidth / width, maxHeight / height, 1);

  return { width: width * ratio, height: height * ratio };
}
