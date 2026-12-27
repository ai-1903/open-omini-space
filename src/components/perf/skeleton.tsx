import type * as React from "react";

import { LoaderGlyph } from "@/components/perf/brand-loader";
import { cn } from "@/lib/utils";

/**
 * 加载中的两种呈现，以及它们与那个开关的关系。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  开关不在这里读，也**不该**在这里读
 * ══════════════════════════════════════════════════════════════════════════
 * 站主那个开关（外观 → 高级显示效果 → 骨架屏）已经挂成了 `<html data-skeleton>`，
 * `globals.css` 里那几条规则接管了剩下的。这三个组件只负责「用对类名与 data 槽位」。
 *
 * 在这里再读一次设置会有两个来源，而两个来源迟早不一致 —— 那种不一致表现成
 * 「设置关了、这一页还在闪」，最难查。
 *
 * ── 关掉骨架屏之后是什么 ────────────────────────────────────────────────
 * 站主 2026-09-15 定的：**降级成转圈**，而不是留一片空白。
 *
 * 所以 `Loading` 会把骨架屏和一枚转圈**同时**渲染出来，谁露面交给 CSS：
 *
 *   骨架屏开    骨架块脉动，转圈藏起来
 *   骨架屏关    骨架块透明（空间仍然占着），转圈出来
 *
 * 一次判断都不用在 JS 里做，也就不会出现「首帧闪一下骨架屏」。
 *
 * ⚠️ 骨架块透明之后**仍然占着原来的空间**（那条规则用的是 `opacity` 不是
 * `display`）—— 这正是转圈能落在正确位置上的原因：它是绝对定位铺在那一块上的。
 */

/*
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 一条会反复踩的坑：不透明的加载遮罩必须带 `tint-page`
 * ══════════════════════════════════════════════════════════════════════════
 * 骨架屏本身是半透明的方块（`bg-muted-foreground/15`），没有问题。
 * **出问题的是那种要「盖住内容」的不透明遮罩** —— 比如 `skeleton-shapes.tsx` 里那层
 * 让内容晚 100 毫秒出现的 `skeleton-veil`。
 *
 * 原因：晨昏主题的辉光是画在 `body` 上的**另一层**。一块不透明的页面底色盖上去，
 * 辉光就被整块盖掉了，露出来是一块生硬的深色 —— 而它恰好出现在「页面正在加载」
 * 这个最显眼的位置。（2026-09-15 站主报的就是这个。）
 *
 * 所以写这类遮罩时，底色那一串里**必须**带上 `tint-page`：它让这层走与页面
 * **同一批 CSS 规则**，于是辉光换了它跟着换，不会走散。自己挑一个相近的颜色是
 * 治标 —— 站主换一次主题强度，它就对不上了。
 *
 * 判据一句话：**这一层是不是不透明的？** 是，就得带上 `tint-page`。
 */

/**
 * 一块占位。
 *
 * 高度、圆角、间距由调用方给 —— 骨架屏要**像真东西**，而那些尺寸只有调用方知道。
 * 对不上的话，内容到位时会跳一下，那比没有骨架屏更糟。
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "block animate-pulse rounded bg-muted-foreground/15",
        className,
      )}
    />
  );
}

/**
 * 转圈。
 *
 * ⚠️ 用 `animate-spin` 而不是 `animate-pulse`：全站那个「关掉骨架屏」的规则
 * 只按 `.animate-pulse` 匹配，转圈不会被它按停 —— 而转圈**恰恰只在关掉之后**
 * 才露面，被按停就等于什么都没了。
 *
 * `motion-reduce:animate-none` 另外管着「减少动态效果」那一档：那时它静止，
 * 但仍在页面上，读者知道这里在等。
 */
export function Spinner({
  label = "正在加载",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-2", className)}>
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        fill="none"
        className="size-5 animate-spin text-muted-foreground motion-reduce:animate-none"
      >
        <circle
          cx="12"
          cy="12"
          r="9"
          stroke="currentColor"
          strokeWidth="2.5"
          className="opacity-25"
        />
        <path
          d="M21 12a9 9 0 0 0-9-9"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * 一块「正在加载」的区域：骨架屏 + 兜底的转圈。
 *
 * ⚠️ 它自己**不认识**任何形状。骨架屏长什么样由 `children` 决定，这个组件只做
 * 两件事：把两者叠在同一个位置上，以及让 CSS 去决定谁露面。
 *
 * 于是「关掉骨架屏会怎样」这个决定只有一处，全站每一块加载区都自动跟着走 ——
 * 这正是「新页面不需要为它做适配」的那一半。
 */
export function Loading({
  children,
  label,
  className,
}: {
  /** 骨架屏的形状。 */
  children: React.ReactNode;
  label?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      {children}

      <span
        data-slot="skeleton-spinner"
        /* 默认藏起来；`data-skeleton="off"` 时由 globals.css 放出来。 */
        className="absolute inset-0 hidden place-items-center"
      >
        {/*
          ⚠️ 关掉骨架屏之后出现的**不是一枚转圈**，而是全站那一套加载动画。

          站主要的是一致的等待：没有声明骨架屏的页面、关掉骨架屏之后的骨架位、
          以及换页中，三处看到的是同一个东西。三处各写一样的话会各自长歪 ——
          而它们说的本来就是同一件事。
        */}
        <LoaderGlyph className="size-16" />
        <span className="sr-only">{label}</span>
      </span>
    </div>
  );
}
