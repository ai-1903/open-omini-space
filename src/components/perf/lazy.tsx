"use client";

import { motion, useInView, useReducedMotion } from "motion/react";
import * as React from "react";

import { EASE, motionDurationMs } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * 懒渲染。**进入视口之前，孩子根本不挂载。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它管的是「不渲染」，不只是「看不见」
 * ══════════════════════════════════════════════════════════════════════════
 * 这两件事差得很远，而差别正是这个组件存在的理由：
 *
 *   `opacity: 0` / `visibility: hidden`   元素还在文档里。图片照下载、字体照拉、
 *                                          `<iframe>` 照开、组件照执行 effect。
 *   `content-visibility: auto`            跳过的是**渲染**，网络请求照旧发出去。
 *   不挂载（这个组件）                      什么都没有发生。没渲染、没取数、没请求。
 *
 * 所以要的是第三种。CSS 做不到它 —— 这不是偏好问题，是能力问题。
 *
 * ── 与 `Reveal` 的分工 ──────────────────────────────────────────────────
 * `components/reveal.tsx` 是**纯 CSS 的进场动画**（`animation-timeline: view()`），
 * 它刻意不要 JS、不要 bundle，代价是它只能控制「看得见看不见」。
 * 两者不是替代关系：
 *
 *   `Reveal`  内容**已经在页面里**，只是入场时淡入一点。零成本，能用的地方都用它。
 *   `Lazy`    内容**还不该存在** —— 一屏之外的几十张卡、要查库的评论区。
 *
 * 判据：**这个东西不渲染，能省下一次请求或一次查询吗？** 能，用 `Lazy`；
 * 只是想让滚动时好看一点，用 `Reveal`。
 *
 * ── 为什么用 motion 的 `useInView` 而不是自己写观察器 ────────────────────
 * 它替我们处理了三件容易写错的事：观察器在卸载时断开、`once` 与 `margin` 的语义、
 * 以及 `prefers-reduced-motion` 下不该有进场动画时仍然要**立刻**判为可见
 * （否则关了动效的用户会看到一片空白 —— 那是「少动一点」变成「什么都看不见」）。
 */

/**
 * 提前多少开始渲染。**默认不提前。**
 *
 * 见下面 `rootMargin` 那一段：占位图的存在就是为了覆盖「滚到了但图还没到」
 * 这段时间，所以不需要靠提前挂载去回避它。
 */
const DEFAULT_ROOT_MARGIN = "0px";

export function Lazy({
  children,
  /** 还没进入视口时铺什么。默认什么都不铺 —— 交给调用方给骨架屏。 */
  fallback = null,
  /**
   * 提前多远开始渲染。**默认 0 —— 碰到视口才挂载。**
   *
   * ⚠️ 这里我一开头写错过：当时想「提前三百像素，滚到时图已经下来了，免得看到
   * 一块白」。那个想法把这件事的因果搞反了 —— **占位图的存在就是为了覆盖那段
   * 空档**。既然 ThumbHash 能立刻铺出这张图的颜色，就没有理由为了让空档不出现
   * 而提前加载；提前加载等于把懒加载取消掉，而我们要做的整套「高糊到精图」的
   * 加载动画也就没了意义。
   *
   * 留一个参数是因为**确实有该提前的场合**：那一块又高又重、而占位图铺不满
   * （比如一整个列表页），提前一点点能省掉一次明显的等待。用之前先问一句
   * 「这一段空档，占位图盖得住吗」。
   */
  rootMargin = DEFAULT_ROOT_MARGIN,
  /**
   * 进入过一次之后就不再卸载。
   *
   * ⚠️ 默认 `true`，与图片懒加载的语义一致 —— 卸载再挂载会让图片重新走一遍加载，
   * 那是往回滚时的一次闪烁。只有「内容很重且回来时重建很便宜」才该关掉它。
   */
  once = true,
  /**
   * 进场动画的位移量。给 `0` 就只有淡入。
   *
   * 方向由 `rise` 决定：正值是**从下往上浮**（这是最常见的那种），
   * 负值是从上往下。
   */
  rise = 12,
  /**
   * 进场动画延后多少毫秒。
   *
   * 给一排兄弟节点各差几十毫秒，它们就不是「一起出现」而是「依次出现」——
   * 同屏一起冒出来的一堆东西读起来像页面卡了一下然后全好了。
   *
   * ⚠️ 只在**进入视口那一刻**计一次，不是每次重渲染都重放。
   */
  delay = 0,
  className,
}: {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  rootMargin?: string;
  once?: boolean;
  rise?: number;
  delay?: number;
  className?: string;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  const inView = useInView(ref, {
    once,
    /*
      ⚠️ 类型上这里是 `margin`，不是 `rootMargin` —— motion 用的是
      IntersectionObserver 的那个名字，但挂在它自己的选项上。
    */
    margin: rootMargin as `${number}px`,
  });

  const seconds = motionDurationMs("--duration-slow", 300) / 1000;

  return (
    <div ref={ref} className={className}>
      {inView ? (
        <motion.div
          /*
            ⚠️ `h-full` 不是可有可无的，它是**高度链条的一环**。

            `Lazy` 会在孩子外面多套一层（动画要挂在它身上），而这一层默认高度是
            `auto`。网格项、`h-full` 的卡片这一类东西靠的是「一路都有确定高度」，
            中间插进来一个自适应高度的盒子就把链子剪断了：

              网格项 h-full (200px) → 这一层 (auto) → 孩子 h-full → …

            而 `height: 100%` 在父级高度是 `auto` 时**解析成 `auto`**，于是孩子跟着
            塌下去、一路塌到零 —— 症状是那一格整个空掉，图变成一条线。
            （2026-09-15 首页相册就是这么坏的，站主报的。）

            `h-full` 在这里是安全的：父级高度是 `auto` 时它自己就退化成 `auto`，
            与不写没有分别；父级有确定高度时它才起作用。
          */
          className="h-full"
          /*
            ⚠️ `initial` 只在**第一次**挂载时用得上，而那正是想要的：这个组件从
            「没渲染」跳到「渲染」，淡入就是那一下的交代。

            ⚠️ 开了「减少动态效果」时位移归零、只留淡入 —— 不是把整段动画删掉。
            删掉的话，一块内容会**突然**出现在屏幕上，那对这类用户更难受。
          */
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: rise }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: seconds, ease: EASE.entrance, delay: delay / 1000 }}
        >
          {children}
        </motion.div>
      ) : (
        fallback
      )}
    </div>
  );
}

/**
 * 纯 CSS 的那一档：跳过屏幕外内容的**渲染**，但仍然把它留在文档里。
 *
 * 什么时候用它而不是 `Lazy`：内容很轻、但要保证它在 HTML 里（搜索引擎要读、
 * 或者锚点跳转要能找到它），而且**不产生请求**。它省的是排版与绘制，
 * 不省网络。
 *
 * ⚠️ `containIntrinsicSize` 不是可选的。不写的话，屏幕外那一块的高度会被当成 0，
 * 于是滚动条的长度、锚点跳转的位置、以及 `Lazy` 的兄弟节点全都会按错误的高度算，
 * 滚到那里时页面会猛地跳一下 —— 而那正是这一条想避免的东西。
 *
 * 给的值是**估计值**，不需要准；给一个同量级的数，跳动就看不出来。
 */
export function Deferred({
  children,
  /** 屏幕外时按多高占位。给一个同量级的估计值即可，见上面那段。 */
  estimatedHeight = 400,
  className,
}: {
  children: React.ReactNode;
  estimatedHeight?: number;
  className?: string;
}) {
  return (
    <div
      className={cn("content-visibility-auto", className)}
      style={
        {
          "--deferred-height": `${estimatedHeight}px`,
        } as React.CSSProperties
      }
    >
      {children}
    </div>
  );
}
