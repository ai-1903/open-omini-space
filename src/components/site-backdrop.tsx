"use client";

import { AnimatedBackdrop } from "@/components/backgrounds/animated-backdrop";
import { backgroundToCss, type Background } from "@/lib/validation/background";

/**
 * 全屏背景。
 *
 * 只做一件事：把 `site_settings` 里的 `appearance.background` 铺满视口。纯色、
 * 渐变、图片是内联样式就能表达的，直接铺；动态效果要挂 canvas 与动画循环，
 * 交给 `AnimatedBackdrop`。
 *
 * ── 为什么没有遮罩层，也没有亮度分析 ──────────────────────────────────
 * 早先的版本会先分析背景亮度，再叠一层 50% 的黑或白遮罩来保证前景可读。
 * 那是为了配合「半透明白玻璃」的输入框 —— 白玻璃压在白背景上会糊，所以必须
 * 先把背景压暗。
 *
 * 现在玻璃改成了半透明黑，对比度由前景组件自己承担，遮罩就没有存在的必要了。
 * 连带地，画布取亮度、中位数判定、`data-backdrop-tone` 那一整套也随之删掉 ——
 * 没人消费的结果就是死代码。少一层 DOM、少一次 canvas 读取、少一个需要判断的
 * 变量。
 *
 * 动态效果是个例外：canvas 自带深色底（见 `AnimatedBackdrop`），因为它必须
 * 保证自己的对比度，而不能指望上层页面是什么颜色。
 *
 * 背景层不做任何缩放或模糊：曾经加过 `scale-105 + blur`，但那会让元素尺寸超出
 * 视口（实测 756×469 的视口下元素变成 794×492），`cover` 于是在放大后的元素里
 * 又裁一次，两次裁切叠加，看起来就是「背景显示不全」。
 */
export function SiteBackdrop({ background }: { background: Background }) {
  if (background.type === "none") return null;

  return (
    <div
      aria-hidden
      className="fixed inset-0 -z-10 overflow-hidden"
      style={backgroundToCss(background)}
    >
      {background.type === "effect" ? (
        <AnimatedBackdrop
          effect={background.effect}
          intensity={background.intensity}
        />
      ) : null}
    </div>
  );
}
