"use client";

import * as React from "react";

import { isImeKeyEvent } from "@/lib/ime";

/**
 * 让一个自己解读键盘的输入框**忽略输入法拿去做组字的那些按键**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  纯函数那半边不够用，差的是这一件事
 * ══════════════════════════════════════════════════════════════════════════
 * `lib/ime.ts` 的 `isImeKeyEvent` 只看**这一次事件自己**带的标记。它在 Chrome
 * 与 Firefox 上够用，在 Safari 上差一次按键：
 *
 *   组字 → 按 Enter 确认候选词
 *     Chrome / Firefox：compositionend 排在 keydown **之后**
 *                       → 那次 keydown 的 isComposing 还是 true，判得出来
 *     Safari：          compositionend 排在 keydown **之前**
 *                       → 那次 keydown 的 isComposing 已经是 false，**漏判**
 *
 * 漏判的后果正是这个 hook 要防的那件事：用户按 Enter 选词，标签框把它当成提交。
 * 所以要跨事件记一点状态：组字刚结束的那一次按键，也算输入法的。
 *
 * ── `settle` 那个窗口为什么要超时兜底 ──────────────────────────────────
 * 「组字刚结束」这个标记只该影响**紧随其后的那一次**按键。消费掉之后就清，
 * 这样不会连着吞两次。
 *
 * 但还有一条兜底计时器：万一某个浏览器在 compositionend 之后压根不发那次
 * keydown（Chrome 就是，它把 keydown 排在前面），标记会一直挂着，然后吞掉用户
 * **真的想按**的下一次 Enter。60 毫秒足够覆盖浏览器把两个事件排在相邻位置的情形，
 * 又短到人的手来不及在中间再按一次。
 */

/**
 * 「组字刚结束」这个标记的存活上限。
 *
 * ⚠️ 60 这个数**没有在真机上标定过** —— 本侧没有浏览器，写它的时候用的是
 * 「覆盖事件相邻、又短于人的反应」这条推理。若日后真在某个输入法上发现
 * 第一次 Enter 被吞，先怀疑这个数。
 */
const SETTLE_MS = 60;

export type ImeGuard = {
  /** 接到输入框的 `onCompositionStart` 上。 */
  onCompositionStart: () => void;
  /** 接到输入框的 `onCompositionEnd` 上。 */
  onCompositionEnd: () => void;
  /**
   * 在 `onKeyDown` 的**第一行**调用。返回 `true` 表示这次按键归输入法，
   * 调用方应当直接 `return` —— 连 `preventDefault()` 都不要做。
   */
  shouldIgnore: (event: React.KeyboardEvent) => boolean;
};

export function useImeGuard(): ImeGuard {
  const composing = React.useRef(false);
  const justEnded = React.useRef(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const onCompositionStart = React.useCallback(() => {
    composing.current = true;

    // 开始新一次组字时，上一次留下的尾巴不该再影响判断。
    justEnded.current = false;
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
  }, []);

  const onCompositionEnd = React.useCallback(() => {
    composing.current = false;
    justEnded.current = true;

    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      justEnded.current = false;
      timer.current = undefined;
    }, SETTLE_MS);
  }, []);

  React.useEffect(
    () => () => {
      if (timer.current !== undefined) clearTimeout(timer.current);
    },
    [],
  );

  const shouldIgnore = React.useCallback((event: React.KeyboardEvent) => {
    // ① 标准判据：这次事件自己说它在组字。
    if (isImeKeyEvent(event.nativeEvent)) return true;

    // ② 组字中的每一次按键（`isComposing` 在某些浏览器上不是每次都为真）。
    if (composing.current) return true;

    // ③ Safari 那条时序：组字刚结束的那一次按键。**读一次就清**，
    //    免得它把用户之后真的想按的那一下也吞掉。
    if (justEnded.current) {
      justEnded.current = false;
      return true;
    }

    return false;
  }, []);

  return { onCompositionStart, onCompositionEnd, shouldIgnore };
}
