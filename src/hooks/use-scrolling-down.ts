"use client";

import * as React from "react";

/**
 * 是否正在向下滚动。
 *
 * 从 `site-nav-behavior.tsx` 里提出来的，因为现在有两个使用方：真页头（监听窗口）
 * 与后台的「滚动行为示意图」（监听那块小演示区）。两处各写一份的话，示意图演示的
 * 就不再是页头真正在跑的逻辑了 —— 而它存在的全部意义正是「所见即所得」。
 *
 * 传 `enabled: false` 时不注册任何监听，并且直接返回 `false`。
 */

/**
 * ══════════════════════════════════════════════════════════════════════════
 *  迟滞：2026-09-11 站主报「上下滚动时页头一闪一闪」之后加的
 * ══════════════════════════════════════════════════════════════════════════
 * 站主实测：把页头行为从「自动隐藏」换成「吸顶」就不闪了 —— 所以闪的就是这套东西。
 *
 * ── 原来为什么会闪 ────────────────────────────────────────────────────────
 * 第一版**没有迟滞**：一次滚动增量的方向向下、且当前位置超过阈值，就立刻收起；方向
 * 向上就立刻放出来。
 *
 *   向下 5px → 收起（300ms 的位移过渡开始）
 *   向上 5px → 放出（过渡被打断、反向重开）
 *   向下 5px → 收起（又打断）
 *
 * 触控板的惯性滚动会产生一连串这种几十像素、方向来回抖的增量，于是那个过渡被反复打断
 * 重启，**页头在手指还没停的时候就一直在上上下下** —— 看起来就是闪。而那个 header 上
 * 还挂着 `backdrop-blur-xl`：一块正在变换的半透明模糊区域每帧都要重采样背后的内容，
 * 这让抖动更明显。
 *
 * ── 现在怎么修 ────────────────────────────────────────────────────────────
 * **要求某个方向连续累积够 `SWITCH_DELTA` 像素才允许翻转状态**，方向一反过来累积就清零。
 * 于是：真正在滚时（一次事件几十上百像素）一个事件就够、感觉不出延迟；而手抖与惯性回弹
 * （±5px 来回）永远攒不够，页头纹丝不动。
 *
 * 注意这**不是消抖（debounce）**：等一个固定时间再动作，快速连续滚动时依然是错的。
 * 迟滞判的是「方向上的位移够不够」，与时间无关。
 */

/** 位移小于这个值的滚动事件当作噪声丢掉。 */
const NOISE_FLOOR = 4;

/** 滚过这么多像素之后才允许收起。 */
const DEFAULT_THRESHOLD = 96;

/**
 * 同一个方向连续累积这么多像素，才允许翻转「收起 / 放出」。
 *
 * 24 是「一次真实的滚动一定超过、而手抖攒不到」的那个值：慢速拖动一格的增量大约
 * 30–120px，而触控板停顿时的回弹是几像素级别。
 */
const SWITCH_DELTA = 24;

export function useScrollingDown<T extends HTMLElement>(
  enabled: boolean,
  options?: {
    /** 从哪个元素读滚动位置。省略则读窗口。 */
    target?: React.RefObject<T | null>;
    /**
     * 滚过多少像素之后才允许收起。
     *
     * 这个值必须与可滚动的高度相称：96 是按整页的高度定的，放进一个一百多像素高的
     * 演示框里，页头要滚过大半程才开始收，看不出区别。
     */
    threshold?: number;
  },
): boolean {
  const { target, threshold = DEFAULT_THRESHOLD } = options ?? {};

  const [down, setDown] = React.useState(false);

  /*
   * `target` 是每次渲染新建的对象字面量会被当作变化 —— 所以只依赖它内部的 ref
   * 与阈值，不依赖整个 options。ref 对象本身在组件的整个生命周期里是稳定的。
   */
  const elementRef = target ?? null;

  /*
   * 当前是不是收起的，以及这一轮方向上的累积位移。
   *
   * 用 ref 而不是读 `down` 这个 state：滚动事件里读到的 state 是它注册那一刻的快照，
   * 会是旧值。**用 ref 还有一个好处** —— effect 因为 `threshold` 之类变化重跑时，这两个
   * 值不会被重置成初始态，于是不会出现「ref 说没收起、界面却收着」那种错位。
   */
  const hidden = React.useRef(false);
  const run = React.useRef(0);

  React.useEffect(() => {
    if (!enabled) return;

    const element = elementRef?.current ?? null;
    const read = () => (element ? element.scrollTop : window.scrollY);
    const source: HTMLElement | Window = element ?? window;

    let last = read();

    function onScroll() {
      const current = read();
      const delta = current - last;
      last = current;

      /*
        顶端附近永远不收起。

        刚打开页面时用户往下抖一下是很常见的，而那时他根本没有「我要往下读」的意图 ——
        页头在那一刻被抽走，读起来像界面坏了。
      */
      if (current <= threshold) {
        if (hidden.current) {
          hidden.current = false;
          run.current = 0;
          setDown(false);
        }
        return;
      }

      if (Math.abs(delta) < NOISE_FLOOR) return;

      // 方向一变就把累积清零 —— 迟滞的要害在这一行。
      if (delta > 0 !== run.current > 0) run.current = 0;
      run.current += delta;

      if (!hidden.current && run.current >= SWITCH_DELTA) {
        hidden.current = true;
        setDown(true);
      } else if (hidden.current && run.current <= -SWITCH_DELTA) {
        hidden.current = false;
        setDown(false);
      }
    }

    // passive：这个监听从不调用 preventDefault，声明它可以避免浏览器为了等待
    // 「会不会取消滚动」而拖慢滚动本身。
    source.addEventListener("scroll", onScroll, { passive: true });
    return () => source.removeEventListener("scroll", onScroll);
  }, [enabled, elementRef, threshold]);

  /*
   * 「关掉时回到不隐藏」在渲染期派生，而不是在 effect 里 `setDown(false)`。
   *
   * 效果体内同步 setState 会触发一轮级联渲染 —— 而这里根本不需要那轮渲染，因为
   * 关掉时的答案永远是「不隐藏」，直接算出来即可。
   */
  return enabled && down;
}
