"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as React from "react";

import { EASE, motionDurationMs } from "@/lib/motion";

/**
 * 翻页方向：1 下一张，-1 上一张。
 *
 * 它由**知道意图的那一侧**产生 —— 也就是调用 `navigate` 的地方。不要在收到新下标之后
 * 去和旧下标比较反推：那既要在渲染期间写 ref（本仓库的 lint 把它设成了 error），
 * 又多绕一层。
 */
export type StepDirection = 1 | -1;

const ENTER_S = motionDurationMs("--duration-slow", 300) / 1000;
const EXIT_S = motionDurationMs("--duration-base", 200) / 1000;

/**
 * 横向位移的像素数。32 够看出「往哪边翻」，又不至于让图片像在滑屏 —— 两个灯箱里图片
 * 都占了大半屏，位移再大就盖过淡入淡出本身了。
 */
const SHIFT_PX = 32;

/**
 * 换一张图时的左右渐隐渐显。两个灯箱共用这一个。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是两个组件共用一个，而不是各写一份
 * ══════════════════════════════════════════════════════════════════════════
 * 相册详情与图片灯箱是**同一件事的两个实现**（都在看一列图、都能左右翻），此前也各有
 * 各的硬编码曲线 —— 那正是这一层要收掉的东西。翻页动效是它们真正共享的部分，所以定在
 * 这里一份。
 *
 * ── 为什么用 motion 而不是 CSS ──────────────────────────────────────────
 * 因为要的是**两张图同时在场上**：旧的在退、新的在进。CSS 的 `@starting-style` 只管新
 * 元素进场，管不到「旧的先留着、与新的一张重叠一段时间」。这与浮层退场是同一类问题，
 * 所以同样归 motion。
 *
 * ── 调用方要保证的事 ────────────────────────────────────────────────────
 * **被包住的那张图要有显式宽高**，不要用 `inset-0` 撑满。
 *
 * 因为翻页时外面那个容器的尺寸会立刻跳到新图的尺寸，而正在退出的旧图如果也是撑满的，
 * 它会在退场的第一帧就跟着跳成新尺寸 —— 看起来像抖了一下。给它显式宽高之后，
 * `AnimatePresence` 保留的那一份仍然是它最后一次渲染时的数值，旧图因此保持原样退场。
 *
 * ⚠️ 用 `absolute inset-0 m-auto` 配合显式宽高来居中，**不要**用 `-translate-x-1/2`
 * 那一类：motion 的 `x` 写的就是 `transform`，两者会互相覆盖。
 */
export function MediaCrossfade({
  stepKey,
  direction,
  mode = "sync",
  shiftPx = SHIFT_PX,
  className,
  onClick,
  children,
}: {
  /** 换它的值就是换一页。通常传图片 id。 */
  stepKey: React.Key;
  direction: StepDirection;
  /**
   * 横向位移多少像素。**给 0 就是纯粹的交叉淡入淡出**。
   *
   * 铺满整屏的**模糊背景**用 0：它是背景，跟着一起左右挪会让人以为整个界面在动，
   * 而它该做的只是「换一层色」。
   *
   * 而主图那一张用默认值 —— 位移是「往哪边翻」这件事唯一的视觉交代。
   */
  shiftPx?: number;
  /**
   * 两页是**重叠**还是**依次**。
   *
   *   `sync`（默认）—— 旧的退、新的进，同时在场。图片是绝对定位时可以这样，相册详情
   *     用它：两张图叠在同一个舞台中央，交叉过渡最好看。
   *
   *   `wait` —— 旧的退完，新的才开始进。**当外层是 flex 布局时必须用它**：那种情况下
   *     两张图会各占一个 flex 项、并排站开，而不是叠在一起。图片灯箱就是这种结构
   *     （图片与左右两个翻页按钮在同一行里），所以它用这一档。
   *
   * 两者都是「左右渐隐渐显」，只是重叠与否 —— 选哪个由布局决定，不是口味问题。
   */
  mode?: "sync" | "wait";
  className?: string;
  /**
   * 点在**这一层**上的处理。两个灯箱拿它来 `stopPropagation`。
   *
   * ⚠️ 有了它，调用方就不必为了挡一次点击而在外面多包一层 —— 多包的那一层会
   * 插进高度链里，而这里对高度是敏感的（见上面「显式宽高」那一段）。
   */
  onClick?: (event: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotion();

  return (
    /*
      `initial={false}`：进入灯箱时不播这一套 —— 灯箱自己的展开动画已经在做了，
      两套叠在一起会像抖了一下。换页时才播。
    */
    <AnimatePresence initial={false} custom={direction} mode={mode}>
      <motion.div
        key={stepKey}
        custom={direction}
        className={className}
        onClick={onClick}
        /*
          三个变体都写成 `custom` 的函数，方向因此进得来。退场与入场用**不同**的曲线与
          时长（退场更快、加速离开），这是这一层的通用规矩，不因为「是同一张图的替换」
          就例外。
        */
        variants={{
          enter: (dir: StepDirection) => ({
            opacity: 0,
            x: reduceMotion ? 0 : dir * shiftPx,
          }),
          center: {
            opacity: 1,
            x: 0,
            transition: {
              duration: reduceMotion ? 0 : ENTER_S,
              ease: EASE.entrance,
            },
          },
          exit: (dir: StepDirection) => ({
            opacity: 0,
            x: reduceMotion ? 0 : -dir * shiftPx,
            transition: {
              duration: reduceMotion ? 0 : EXIT_S,
              ease: EASE.exit,
            },
          }),
        }}
        initial="enter"
        animate="center"
        exit="exit"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
