"use client";

import * as React from "react";

/**
 * 把一个浮层摆在触发元素旁边，同时保证它留在屏幕里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它
 * ══════════════════════════════════════════════════════════════════════════
 * 编辑器里那几个浮层（插入菜单、插入表单、链接卡片选择器）一开始都是这么摆的：
 *
 *     position: fixed; left: rect.left; top: rect.bottom + 6
 *
 * 那是「锚点在哪就摆在哪」—— 可锚点是**工具栏里的一个按钮**，而工具栏会换行、
 * 会吸附，作者也可能把窗口拖窄。锚点一靠近右边缘或下边缘，浮层就有一部分被推到
 * 屏幕外，而那部分**没有滚动条能到达**（`fixed` 定位的东西不参与页面滚动）。
 *
 * 于是表现为「窗口溢出了屏幕」：看不见的那部分字段填不了，按钮也点不到。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两个刻意的做法
 * ══════════════════════════════════════════════════════════════════════════
 * ① **左右夹紧、上下翻转**。左右是夹到视口内；上下则优先摆在下方，下方放不下
 *    就翻到上方 —— 单纯夹紧会让浮层盖住它的触发按钮，而作者正要点那个按钮。
 *
 * ② **首帧先隐藏**。浮层的高度只有渲染出来才知道，所以第一次测量必然发生在它
 *    已经进入 DOM 之后。先显示再纠正的话会看到它跳一下；用 `visibility: hidden`
 *    占住位置，测完再亮，就没有那一跳。
 *
 *    （用 `visibility` 而不是 `display: none`：后者量出来的高度是 0。）
 */

/** 浮层与视口边缘之间至少留这么多。 */
const MARGIN = 8;

/** 浮层与触发元素之间的间隙。 */
const GAP = 6;

export type PopoverPlacement = "bottom" | "top";

/**
 * 冻结在文档坐标系里的锚点。
 *
 * 编辑器光标无对应元素，位置只在打开浮层时量一次。坐标取文档坐标（视口坐标加
 * 滚动偏移），滚动与改窗口时由钩子换算回视口坐标，因而不必重读选区。
 */
export type PopoverDocumentRect = {
  left: number;
  top: number;
  bottom: number;
  /**
   * 重新量取锚点位置（文档坐标系）。给出时滚动与改窗口都优先按当前排版重算，
   * 量不到再退回上面的冻结值。
   *
   * 光标与链接都无固定元素可供重测，而改窗口引起的换行会让位置变化；提供该
   * 回调后浮层仍能贴着原位置。
   */
  remeasure?: () => PopoverDocumentRect | null;
};

export type PopoverPosition = {
  left: number;
  top: number;
  placement: PopoverPlacement;
  /*
    ⚠️ 「还没量」与「没有锚点」是两件事，必须分开，否则两者的处理会混成一种。

    前者要**隐藏着占位**（量到高度再亮），后者要**按文档流摆放**（根本不该脱离
    文档流）。合成一个 `null` 的话，只能二选一：要么没锚点时浮层凭空消失，要么
    没量到时先按文档流闪一下再跳到 fixed。
  */
  measured: boolean;
};

/**
 * @param anchor     触发这个浮层的元素；为 `null` 时不做定位（浮层按文档流摆放）。
 * @param anchorRect 冻结的文档坐标锚点；给出时优先于 `anchor`，用于光标一类无元素的锚点。
 * @param panelRef   浮层自身，用来量高度与宽度。
 * @param width      浮层宽度（像素）。给出时第一帧即按该值夹紧；缺省改用浮层实测宽度，
 *                   首帧隐藏着测量，量完再显示。
 * @param maxHeight  浮层高度上限（像素）。给出时参与上下翻转判断；缺省取实测高度
 *                   （样式层已有更小的上限时，实测值已经受该上限约束）。
 * @param stayWithin 横向夹紧的容器。给出时浮层左右不越出该元素的可视矩形，用于让
 *                   浮层留在编辑器正文区内；缺省只夹视口与右侧悬浮栏。
 */
/**
 * 右侧悬浮栏的标记。
 *
 * 浮层要避开的不只是视口边缘，还有页面上被别的东西占住的一条。编辑器右侧有一
 * 条固定的设置栏（`components/editor/article-editor.tsx` 里的 aside），该栏是 `z-20`。
 * 浮层虽然写着 `z-50`，但工具栏一层是 `sticky z-20`，自己构成一个层叠上下文，
 * 浮层的层级出不去，比不过 DOM 里更靠后的 aside。症状是「点开插入，面板被右边
 * 一栏盖住一半」。
 *
 * 判据用标记，而不是把 aside 的元素逐层传进来：用本钩子的地方有四处，其中三处
 * 拿不到该元素（三处都在工具栏内部，而 aside 是页面的兄弟）。传一个新 prop 下去
 * 要穿过工具栏与停靠层两层，而漏传的表现是「某一处浮层又被盖住」。
 */
const DEFAULT_AVOID = "[data-editor-rail]";

export function usePopoverPosition({
  anchor,
  anchorRect,
  panelRef,
  width,
  maxHeight,
  avoid = DEFAULT_AVOID,
  prefer = "bottom",
  stayWithin = null,
}: {
  anchor: HTMLElement | null;
  /**
   * 冻结的文档坐标锚点。给出时优先于 `anchor`，用于光标一类无元素的锚点。
   */
  anchorRect?: PopoverDocumentRect | null;
  panelRef: React.RefObject<HTMLElement | null>;
  width?: number;
  maxHeight?: number;
  /** 要被让开的元素选择器。传空串表示不避让。 */
  avoid?: string;
  /**
   * 空间够时摆在锚点的哪一侧。
   *
   * 悬浮快捷条要用 `top`。该条浮在选中文字的上方，面板若往下开就会盖住刚选中的
   * 一行，而作者正看着该行决定上什么色。
   */
  prefer?: PopoverPlacement;
  /** 横向夹紧的容器。缺省只夹视口与右侧悬浮栏。 */
  stayWithin?: HTMLElement | null;
}): PopoverPosition | null {
  const frozenAnchor = anchorRect ?? null;

  /*
    ⚠️ 锚点存在时先给一份**未测量**的初值，而不是 `null`。

    这一份让浮层第一帧就渲染出来（隐藏着），于是 effect 里量得到它的高度。
    如果初始是 `null`、浮层按文档流摆放，那它第一帧的宽度会受父容器影响，
    量出来的高度也就不是最终那个 —— 翻转判据会用到这个错的值。
  */
  const [position, setPosition] = React.useState<PopoverPosition | null>(
    anchor !== null || frozenAnchor !== null
      ? { left: 0, top: 0, placement: "bottom", measured: false }
      : null,
  );

  /*
    ⚠️ `measure` 会读 DOM，所以它必须在**事件里**或 effect 里被调用，不能在渲染
    期调 —— 后者是 React 编译器那条 lint 明令禁止的（读 ref 属于读取渲染期之外的
    可变状态）。
  */
  const measure = React.useCallback(() => {
    if (anchor === null && frozenAnchor === null) {
      setPosition(null);
      return;
    }

    let rect: { left: number; top: number; bottom: number };

    if (frozenAnchor !== null) {
      /*
        文档坐标减当前滚动偏移，得到此刻的视口位置。给出重测回调时先按当前排版
        重算一次文档坐标（改窗口换行会让光标与链接移动），量不到再用冻结值。

        重测不读选区，作者在浮层打开期间移动光标不会改变锚点。
      */
      const current = frozenAnchor.remeasure?.() ?? frozenAnchor;

      rect = {
        left: current.left - window.scrollX,
        top: current.top - window.scrollY,
        bottom: current.bottom - window.scrollY,
      };
    } else if (anchor !== null) {
      const box = anchor.getBoundingClientRect();

      if (box.width === 0 && box.height === 0) {
        // 锚点不在文档里（已经被卸载）—— 再摆也无意义。
        setPosition(null);
        return;
      }

      rect = { left: box.left, top: box.top, bottom: box.bottom };
    } else {
      setPosition(null);
      return;
    }

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    /*
      宽度优先取调用方给的值。缺省时量浮层自身：首帧浮层已在 DOM 里但 hidden，
      offsetWidth 已经是布局后的宽度。
    */
    const panelWidth = width ?? panelRef.current?.offsetWidth ?? 0;

    /*
      先让开右侧一栏，再夹进视口，顺序不能反。

      顺序反了（先夹进视口、再让开）会让开之后又超出去，而夹紧一步已经做完了。
    */
    const rail = avoid === "" ? null : document.querySelector<HTMLElement>(avoid);
    const railRect = rail?.getBoundingClientRect() ?? null;
    /*
      两种情形都不避让：栏收起来了、栏横贯整幅宽度。

      收起靠 `translate-x-[calc(100%+1.5rem)]`：元素仍在文档里，
      `getBoundingClientRect()` 照样给出一份矩形，只是挪到了屏幕外。少了本判据，
      栏收着时浮层仍按旧矩形往左让，凭空多挪一大截。

      横贯整幅的情形要单独说：窗口宽度不足 `lg` 时栏不成立，编辑器给该块的是
      `max-lg:w-full max-lg:mt-4`，该块因而落到正文下方，成为一整条占满宽度的
      元素。此时左缘落在 0 附近，让开之后的右界成为负数，夹紧一步把浮层钉在视口
      最左侧，而触发按钮位于工具栏右侧，两者相隔整屏。

      判据是「栏的左缘左侧放得下该浮层」。放不下就说明该元素横贯整幅，避让无从
      谈起；此时按视口夹紧，浮层至少仍贴着触发按钮。
    */
    const railVisible =
      railRect !== null &&
      railRect.width > 0 &&
      railRect.left < viewportWidth &&
      railRect.right > 0 &&
      railRect.left - GAP - panelWidth >= MARGIN;

    const railRight = railVisible ? railRect.left - GAP : viewportWidth - MARGIN;

    /*
      容器边界与视口取更窄的一侧。容器量出来为零宽（已卸载或隐藏）时按未给出处理，
      否则浮层会被夹到一处看不见的位置。
    */
    const bound = stayWithin?.getBoundingClientRect() ?? null;
    const boundVisible = bound !== null && bound.width > 0;
    const rightLimit = boundVisible ? Math.min(railRight, bound.right) : railRight;
    const leftLimit = boundVisible ? Math.max(MARGIN, bound.left) : MARGIN;

    // 可用空间比浮层还窄时（窗口被拖得很小），`min` 会小于 `max`。
    // 这时以左边缘为准，至少让标题栏可见可点。
    const maxLeft = Math.max(leftLimit, rightLimit - panelWidth);
    const left = Math.min(Math.max(rect.left, leftLimit), maxLeft);

    const measuredHeight = panelRef.current?.offsetHeight ?? 0;
    const height =
      maxHeight === undefined
        ? measuredHeight
        : Math.min(measuredHeight, maxHeight);

    const below = rect.bottom + GAP;
    const above = rect.top - GAP - height;

    const fitsBelow = below + height <= viewportHeight - MARGIN;
    const fitsAbove = above >= MARGIN;

    /*
      先按 `prefer` 一侧放；该侧放不下、另一侧放得下就翻过去。

      两侧都放不下时（浮层比上下两边的空间都高）留在 `prefer` 一侧并夹进视口。
      该档只能保证顶部可见，剩下的靠浮层自己的滚动区。
    */
    const primary = prefer === "top" ? fitsAbove : fitsBelow;
    const secondary = prefer === "top" ? fitsBelow : fitsAbove;
    const other: PopoverPlacement = prefer === "top" ? "bottom" : "top";
    const placement: PopoverPlacement = primary || !secondary ? prefer : other;

    const top =
      placement === "top"
        ? above
        : Math.min(below, Math.max(MARGIN, viewportHeight - height - MARGIN));

    setPosition({ left, top, placement, measured: true });
  }, [
    anchor,
    frozenAnchor,
    panelRef,
    width,
    maxHeight,
    avoid,
    prefer,
    stayWithin,
  ]);

  /*
    ⚠️ 首帧要等浮层进了 DOM 才量得到高度，所以这一趟必须放在 effect 里。

    `requestAnimationFrame` 再推一帧：样式表可能还没应用完，这时量到的高度
    是「没有样式的高度」，拿它去翻转会翻错。
  */
  React.useEffect(() => {
    const frame = window.requestAnimationFrame(measure);

    return () => window.cancelAnimationFrame(frame);
  }, [measure]);

  /*
    ⚠️ 滚动与改窗口都要重算，且滚动要**捕获阶段**听。

    浮层自己是 `fixed`，而滚动发生在**祖先**里（编辑器的正文区是一个独立的
    滚动容器）。不捕获的话，滚正文时锚点跟着走，浮层却钉在原地。
  */
  React.useEffect(() => {
    if (anchor === null && frozenAnchor === null) return;

    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);

    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [anchor, frozenAnchor, measure]);

  return position;
}

/**
 * 把定位结果变成一段行内样式。
 *
 * ⚠️ 位置还没算出来时**不是不显示，而是隐藏着占位** —— 理由见文件头第 ② 条。
 * 用 `display: none` 的话量不到高度，这个方案就不成立了。
 */
export function popoverStyle(
  position: PopoverPosition | null,
): React.CSSProperties {
  // 没有锚点 —— 交给文档流，不附加任何定位。
  if (!position) return {};

  return {
    position: "fixed",
    left: position.left,
    top: position.top,
    ...(position.measured ? null : { visibility: "hidden" as const }),
  };
}
