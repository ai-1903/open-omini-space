"use client";

import { motion, useReducedMotion } from "motion/react";
import * as React from "react";

import { EditorToolbar } from "@/components/editor/editor-toolbar";
import { EASE, motionDurationMs } from "@/lib/motion";

/**
 * 工具栏的停靠条：没吸住时是**无框的一条**，吸附到顶栏之下后**长出**悬浮的表面。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不是「一直是悬浮胶囊」
 * ══════════════════════════════════════════════════════════════════════════
 * 悬浮外观的全部意义在于**它与页面内容脱开了**。可页面刚打开、工具栏还在正文
 * 上方的时候，它并没有脱开 —— 那时候它就是页面的一部分，套一个胶囊框只是在
 * 没有悬浮关系的场合演一遍悬浮。
 *
 * 所以表面只在真的吸住之后才出现。这同时也是「它现在是不是浮着的」这条信息
 * 的载体：作者不用去看滚动条，看工具栏有没有长出框就知道了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 位置必须避开后台顶栏
 * ══════════════════════════════════════════════════════════════════════════
 * 后台顶栏是 `sticky top-0 z-40`，高 3.5rem（开发模式带横幅时 6rem）。工具栏
 * 原先写的是 `top-3` —— 那个位置**整个躲在顶栏底下**，z-index 又低（20 < 40），
 * 于是吸附之后被顶栏盖住，看起来像凭空消失。
 *
 * 正确的位置是「顶栏高度 + 一道缝」。顶栏高度由后台外壳以
 * `--dashboard-header-h` 公布（侧边栏也在用它让位），这里直接吃那个变量 ——
 * 开发模式横幅把顶栏撑高时，工具栏跟着一起下移，不用改两处。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 量高度时不要 parseFloat 那个变量
 * ══════════════════════════════════════════════════════════════════════════
 * `--dashboard-header-h` 的值是 `3.5rem` / `6rem` —— **rem，不是 px**。
 * `parseFloat("3.5rem")` 得到 3.5，当成像素用就是「顶栏只有 3.5 像素高」，
 * 而判据会因此几乎立刻成立、工具栏在还没吸住的时候就长出框来。
 *
 * 所以让浏览器自己算：造一个同高的隐藏元素量 `offsetHeight`。单位是什么都无所谓。
 */

/** 悬浮时离顶栏留的缝。 */
const STICKY_GAP = 24;

/**
 * 悬浮位置的**硬下限**。
 *
 * ⚠️ 它不是「另一档余量」，是**兜底**。上面的 `STICKY_GAP` 是加在顶栏高度上的，
 * 而顶栏高度来自 `--dashboard-header-h` —— 那个变量万一在某个渲染路径上取不到，
 * 它会回落到 `3.5rem`（56px），于是工具栏落在一个「以为顶栏只有 56px」的位置上。
 *
 * 顶栏本身占掉的高度不该少于 60px，所以这里写死一条线：无论上面算出什么，
 * 悬浮位置都不高于 60px。取不到变量时工具栏是**偏低**而不是钻进顶栏里 ——
 * 偏低只是难看，钻进去是坏掉。
 */
const MIN_TOP = 60;

/**
 * 悬浮位置（CSS 表达式）。
 *
 * ⚠️ 它与下面 effect 里那个 `Math.max(measured + STICKY_GAP, MIN_TOP)` 是
 * **同一个数的两份表达** —— 一份给 CSS、一份给 `IntersectionObserver` 当
 * rootMargin。两边必须从同一批常量来，否则判据会在工具栏真正吸住之前或之后才
 * 成立，形变与吸附错开一瞬。
 */
const STICKY_TOP = `max(calc(var(--dashboard-header-h, 3.5rem) + ${STICKY_GAP}px), ${MIN_TOP}px)`;

/**
 * 形变的时长。取**最慢那一档**。
 *
 * ⚠️ 这个值不与滚动速度挂钩，是刻意的。吸住 / 弹开是**离散**的两个状态，
 * 中间没有滚动量可以映射 —— 如果时长跟滚动速度走，快速滚动时形变会被压到
 * 一两帧里，作者只看到工具栏「闪」了一下，那正是这条动画要避免的。
 *
 * 固定取最慢一档，无论滚多快都一定看得完整。500ms 对一条工具栏来说偏慢，
 * 但它发生在一个**状态切换**上而不是每次滚动上，所以不会烦人；真嫌慢就换成
 * `--duration-slow`（300ms），别去写死毫秒数。
 */
const MORPH_S = motionDurationMs("--duration-slower", 500) / 1000;

/** 表面四周撑开的距离。它同时是「缩 / 展」的那段位移。 */
const PAD_INLINE = 12;
const PAD_BLOCK = 8;

/**
 * 形变的进度值，由 motion 写在这个元素上，子元素继承。
 *
 * 用**一个 0→1 的进度**驱动整套形变，而不是逐条属性各写一个 animate：
 * 背景、圆角、内边距、模糊都从它算出来，改一处时机就等于改了全部，
 * 不会出现「框已经出来了，圆角还在长」这种错拍。
 *
 * 走 CSS 自定义属性还有一层理由：颜色得留在 token 上（`var(--border)` 这些），
 * 而 motion 的 `ease` 收的是数值、颜色它也没法从 `var()` 里插值。把进度交给
 * motion、把颜色交给 CSS 的 `calc` / 继承，两边各管自己擅长的那半。
 *
 * ⚠️ 「motion 能不能动画化一个自定义属性」这件事是**查过源码**的，不是想当然。
 * 三个环节（motion-dom 13.2.0）：
 *
 *   1. `render/html/utils/build-styles.mjs` 把 `--` 开头的键单独收进 `vars`；
 *   2. `render/html/utils/render.mjs` 用 `elementStyle.setProperty(key, vars[key])`
 *      写出去，注释原话是「They can only be assigned using `setProperty`」；
 *   3. 起始值由 `HTMLVisualElement.readValue` 从 `getComputedStyle()` 读，读不到
 *      时 `|| 0` 回落成**数字**，而 `animation/utils/is-animatable.mjs` 对数字
 *      返回 true —— 于是 0 → 1 是一次合法的数值插值。
 *
 * 这个项目里没有第二处这么用（查过），所以把它记下来：将来要是 motion 大版本
 * 变了行为，这里是最先要复验的地方。
 */
const MORPH_VAR = "--toolbar-morph";

export function EditorToolbarDock() {
  const reduceMotion = useReducedMotion();

  const stickyRef = React.useRef<HTMLDivElement | null>(null);
  const sentinelRef = React.useRef<HTMLDivElement | null>(null);

  const [stuck, setStuck] = React.useState(false);
  /** 顶栏高度 + 缝。`null` = 还没量出来。 */
  const [stickyTop, setStickyTop] = React.useState<number | null>(null);

  /*
    ── 量顶栏高度 ────────────────────────────────────────────────────────
    量出来的像素值有两个用途：给 IntersectionObserver 当 rootMargin，以及
    和 CSS 里那个 `calc(...)` 对齐。两处必须**是同一个数**，否则判据会在工具栏
    真正吸住之前或之后才成立，形变与吸附错开一瞬。
  */
  React.useEffect(() => {
    /*
      ⚠️ 宿主取**吸顶元素的父元素**，不是它自己。

      探针要量的 `--dashboard-header-h` 由后台外壳以行内样式公布，所以它必须落在
      外壳里面才继承得到。而父元素就在外壳里 —— 见下面那条「不能有包裹层」的说明，
      这一层父子关系恰好是现成的。
    */
    const host = stickyRef.current?.parentElement;

    if (!host) return;

    const probe = document.createElement("div");

    probe.style.cssText =
      "position:absolute;left:-9999px;top:0;height:var(--dashboard-header-h, 3.5rem)";
    host.appendChild(probe);

    const measured = probe.offsetHeight;

    probe.remove();

    setStickyTop(Math.max(measured + STICKY_GAP, MIN_TOP));
  }, []);

  /*
    ── 判「吸住了没有」 ──────────────────────────────────────────────────
    用 IntersectionObserver 而不是监听 scroll：后者每一帧都要读一次位置，
    而这里要的只是**一条线有没有被越过** —— 那正是观察者擅长的事，且不占用
    滚动线程。

    做法是在工具栏前面放一个 1px 高的哨兵。`rootMargin` 把视口顶边往下推到
    吸住的那条线上：哨兵一旦越过它，工具栏就正好开始吸住。
  */
  React.useEffect(() => {
    const sentinel = sentinelRef.current;

    if (!sentinel || stickyTop === null) return;

    const observer = new IntersectionObserver(
      ([entry]) => setStuck(!entry.isIntersecting),
      { rootMargin: `-${stickyTop}px 0px 0px 0px`, threshold: 0 },
    );

    observer.observe(sentinel);

    return () => observer.disconnect();
  }, [stickyTop]);

  return (
    /*
      ══════════════════════════════════════════════════════════════════════
      ⚠️ 这里**不能有包裹层** —— 哨兵与吸顶元素必须是同一个父元素的直接子元素
      ══════════════════════════════════════════════════════════════════════
      `position: sticky` 的元素只能在它的**包含块**（最近的块级祖先，也就是父元素）
      范围内偏移。

      先前这里裹了一层 `<div ref={hostRef}>` 用来量顶栏高度，于是吸顶元素的父元素
      变成了那层薄壳 —— 它的高度**恰好只等于工具栏自己**。包含块没有余量，元素就
      没有任何可偏移的空间，于是它**完全不吸顶**，跟着父元素一起滚出页面。

      这个错法看起来像「sticky 没生效」，而根因是「它生效了但没有地方可去」——
      两者的排查方向完全不同。所以量高度改成借吸顶元素**现成的父元素**当宿主
      （见上面那个 effect），不再为它造一层。
    */
    <>
      {/*
        ⚠️ `-mb-px` 把哨兵那 1px 的高度抵掉。

        零高度的元素能不能触发 IntersectionObserver 是浏览器实现细节（边界上
        的空矩形），不如给它 1px 实在。但那样工具栏就被往下推了 1 像素 ——
        负外边距把它拉回来，净占位是 0。
      */}
      <div ref={sentinelRef} aria-hidden className="-mb-px h-px w-full" />

      <motion.div
        ref={stickyRef}
        className="sticky z-20 mb-3 flex justify-center"
        style={{ top: STICKY_TOP }}
        initial={false}
        animate={{ [MORPH_VAR]: stuck ? 1 : 0 }}
        transition={{
          duration: reduceMotion ? 0 : MORPH_S,
          ease: EASE.standard,
        }}
      >
        <div
          className="relative flex flex-wrap items-center justify-center gap-1"
          /*
            内边距从 0 长到某个值 —— 表面是**撑开**的，不是「本来就那么大、
            只是变了个色」。这是「缩」那一下的全部来源。
          */
          style={{
            paddingInline: `calc(var(${MORPH_VAR}, 0) * ${PAD_INLINE}px)`,
            paddingBlock: `calc(var(${MORPH_VAR}, 0) * ${PAD_BLOCK}px)`,
          }}
        >
          {/*
            ── 表面层 ────────────────────────────────────────────────────
            单独一层，而不是把边框底色加在容器上。

            理由有两个：容器要留给 `EditorToolbar` 自己排版（它是 flex-wrap 的
            一条，容器的 padding 归形变用）；而**圆角从 0 长到 `--radius-2xl`**
            这件事只能落在一层干净的元素上 —— 加在容器上时，圆角是容器自己的，
            它的子元素（那些按钮）会跟着被裁。

            圆角走 `--radius-2xl`，跟着「设置 - 外观 - 高级显示效果」的圆角档位变。

            ⚠️ 模糊写成 `blur(calc(...))` 而不是挂一个 `backdrop-blur-md` 类：
            类名给的是恒定模糊，而透明度为 0 的元素在某些浏览器里**仍然会应用
            背景模糊**（backdrop-filter 与 opacity 的合成顺序是规范里的灰色地带）。
            写成随进度算的长度就没有这个不确定性 —— 没吸住时模糊确实是 0。

            ⚠️⚠️ 下面那层工具栏**必须**是定位元素（`relative z-10`）。

            这是这套做法最容易踩的一脚，而且症状与原因隔得很远：**吸住之后整个工具栏
            的按钮全不见了**。

            因为表面层是 `absolute` —— 一个**定位**元素。CSS 的绘制顺序里，定位元素
            （第 8 步）**晚于**普通流内容（第 4 / 7 步）绘制，与它们在文档里的先后
            无关。所以这层 95% 不透明的底会**盖在按钮上面**。

            没吸住时它的 `opacity` 是 0，什么都看不出来；一旦吸住、进度到 1，那块底
            就严严实实把它们遮住了 —— 于是现象是「切成悬浮样式的那一刻按钮消失」。

            给工具栏那一层加上定位之后，两个都是定位元素、`z-index` 又不同，绘制顺序
            回到文档顺序：写在后面的画在上面。
          */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 border border-border bg-card/95 shadow-md"
            style={{
              opacity: `var(${MORPH_VAR}, 0)`,
              borderRadius: `calc(var(--radius-2xl) * var(${MORPH_VAR}, 0))`,
              backdropFilter: `blur(calc(var(${MORPH_VAR}, 0) * 12px))`,
              WebkitBackdropFilter: `blur(calc(var(${MORPH_VAR}, 0) * 12px))`,
            }}
          />

          <div className="relative z-10">
            <EditorToolbar />
          </div>
        </div>
      </motion.div>
    </>
  );
}
