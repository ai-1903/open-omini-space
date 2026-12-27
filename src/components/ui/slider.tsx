"use client";

import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 滑动条。
 *
 * ── 颜色跟着品牌色，与开关刻意相反 ──────────────────────────────────────
 * 已走过的那一段是 `--primary`，后台改了品牌色它就跟着变。开关是另一回事 —— 它表达
 * 的是「开 / 关」这个二元状态，颜色写死（见 `ui/switch.tsx`）。这条线大致是：
 * **表达状态的用固定色，表达取值的用主题色。**
 *
 * ── 外观全在 globals.css ────────────────────────────────────────────────
 * 轨道、滑块、已走过部分的绘制都在 `.range-slider` 那一块里 —— 自绘 range 必须写
 * `::-webkit-slider-thumb` 这类伪元素，而伪元素没法用工具类表达。这里只负责一件事：
 * 按当前值算出**已走过部分占多少**，写进 `--slider-fill`。
 *
 * 为什么不交给 CSS 自己算：WebKit 至今没有一个可用的 `::-webkit-slider-progress`，
 * 唯一可靠的办法是把轨道画成两段色的渐变，而渐变的分界点只能由外部给出。
 */
export function Slider({
  className,
  value,
  min = 0,
  max = 100,
  ...props
}: Omit<React.ComponentProps<"input">, "type">) {
  const low = Number(min);
  const high = Number(max);
  const current = Number(value);

  const percent =
    Number.isFinite(low) &&
    Number.isFinite(high) &&
    Number.isFinite(current) &&
    high > low
      ? ((current - low) / (high - low)) * 100
      : 0;

  return (
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      // 自定义属性要断言一下类型：React 的 CSSProperties 不认识 `--*` 键。
      style={{ "--slider-fill": `${percent}%` } as React.CSSProperties}
      className={cn("range-slider", className)}
      {...props}
    />
  );
}
