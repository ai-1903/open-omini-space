"use client";

import { motion, useReducedMotion } from "motion/react";

import { DEFAULT_QUOTE } from "@/lib/settings/loading";
import type { LoaderStyle } from "@/lib/settings/loading";
import { cn } from "@/lib/utils";

/**
 * 全站统一的加载动画：一颗品牌色的圆点，底下铺一层极淡的辉光，外面扩散着雷达环。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它在什么时候出现
 * ══════════════════════════════════════════════════════════════════════════
 * 三处，而且是**同一份**：
 *
 *   1. 没有声明骨架屏的页面（自定义前台地址那一类）
 *   2. 关掉骨架屏之后，所有骨架块的位置（见 `perf/skeleton.tsx` 的 `Loading`）
 *   3. 页面切换中
 *
 * 一处一份的话，三者会各自长成不同的样子 —— 而那三处都是「同一个站点在等」，
 * 读者不该看到三种等待。
 *
 * ── 为什么是雷达环 ──────────────────────────────────────────────────────
 * 转圈说的是「在转」，雷达环说的是「在探」。后者的时间感更短：环一直在从中心
 * 扩散出去，看上去是「有东西正在回来」，而不是「机器在忙」。
 *
 * ⚠️ 圆点与辉光用**品牌色**（`--primary`），环用它的低透明度版本。
 * 这不是装饰 —— 加载态是全站唯一没有任何内容的时刻，品牌色在那里承担的是
 * 「这是我的站」这件事。
 */
export function LoaderGlyph({
  kind,
  className,
}: {
  /**
   * 强制用哪一种样式。
   *
   * ⚠️ 只有**预览**才传它。真的加载态一律不传，由 `<html data-loader>` 与
   * `globals.css` 去挑 —— 那种挑法不读设置，所以水合之前就是对的。
   *
   * 预览必须能强制：它要显示的是「站主**正在挑**的那一种」，而不是「当前生效的
   * 那一种」—— 后者在按下保存之前根本没变，预览也就成了一个摆设。
   */
  kind?: LoaderStyle;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();

  /*
    ⚠️ 强制了样式时**只渲染那一种**，而不是三份都渲染再想办法压掉两份。

    CSS 没有「最近的那个祖先说了算」这回事：`[data-loader="雷达"] .loader-style[data-kind="雷达"]`
    与 `[data-loader="圆环"] .loader-style[data-kind="圆环"]` 是两条**同特异性**的规则，
    在预览里（外层是雷达、预览自己指定圆环）会**同时命中**，于是两种动画一起显示。
    想让其中一条输掉得去加特异性或者靠顺序，两种都是脆的。

    少渲染两份就没有这回事。
  */
  const kinds = kind ? [kind] : (["radar", "ring", "ios"] as const);

  return (
    <span
      aria-hidden
      data-loader={kind}
      className={cn("relative grid size-24 place-items-center", className)}
    >
      {/*
        ⚠️ 三种样式**全都渲染**，谁露面交给 CSS（见 globals.css 的 [data-loader]）。

        这是与骨架屏那一条同一个做法：加载动画出现在水合之前，那时读设置会得到
        两个来源，而两个来源迟早不一致。挂在 `<html>` 上由 CSS 挑，组件本身
        不认识设置，也就没得可错。
      */}

      {/* 雷达：中心一点 + 向外扩散的环 + 一层极淡的辉光。 */}
      {kinds.includes("radar") ? (
        <span data-kind="radar" className="loader-style contents">
        <span
          className="loader-glow absolute inset-0 rounded-full"
          style={{
            background:
              "radial-gradient(circle, var(--loader-accent) 0%, transparent 70%)",
          }}
        />
        {reduceMotion
          ? null
          : [0, 0.6, 1.2].map((delay) => (
              <motion.span
                key={delay}
                className="absolute size-10 rounded-full border border-[var(--loader-accent-soft)]"
                /*
                  ⚠️ 首尾**都必须是透明的**，中间才浮到 0.5。

                  一开始写的是「起始 opaque、结束透明」，于是每转完一圈就跳回起点 ——
                  那一瞬间整个环会**闪一下**才消失（站主报的正是这个）。

                  成因是 `repeat: Infinity` 的循环方式是**跳回起始关键帧**，不是反向播。
                  把起始也写成透明，跳回去就什么都看不见，循环点自然消失。
                */
                initial={{ scale: 1, opacity: 0 }}
                animate={{ scale: [1, 1.7, 2.6], opacity: [0, 0.5, 0] }}
                transition={{
                  duration: 1.8,
                  delay,
                  repeat: Infinity,
                  ease: "easeOut",
                }}
              />
            ))}
        <motion.span
          className="relative size-2.5 rounded-full bg-[var(--loader-accent)]"
          animate={reduceMotion ? undefined : { scale: [1, 1.18, 1] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
        />
        </span>
      ) : null}

      {/*
        圆环：一段圆弧绕圈。它与「雷达」的区别是**时间感**——
        圆弧有明确的「还差多少」，雷达环没有。两种都留着，让站主按语气挑。
      */}
      {kinds.includes("ring") ? (
        <span data-kind="ring" className="loader-style contents">
        <motion.span
          className="absolute size-9 rounded-full border-2 border-muted-foreground/20 border-t-[var(--loader-accent)]"
          animate={reduceMotion ? undefined : { rotate: 360 }}
          transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
        />
        </span>
      ) : null}

      {/* 渐变环：一整圈由深到淡。比上面那个更「厚」，像是在描一圈光。 */}
      {kinds.includes("ios") ? (
        <span data-kind="ios" className="loader-style contents">
        <motion.span
          className="absolute size-9 rounded-full border-2 border-transparent"
          style={{
            background:
              "conic-gradient(from 0deg, transparent 0%, var(--loader-accent) 85%)",
            mask: "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 0)",
            WebkitMask:
              "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 0)",
          }}
          animate={reduceMotion ? undefined : { rotate: 360 }}
          transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
        />
        </span>
      ) : null}
    </span>
  );
}

/**
 * 页内进度条。
 *
 * ⚠️ **不是真的进度**，是一条**不确定**的条：来回扫。真实的加载进度在 HTTP 那一层
 * 拿不到，而画一条「走到 70% 就停住」的假进度，读者一眼就看得出来它在骗人 ——
 * 那比一条来回扫的条更让人焦躁。
 *
 * 位置由调用方给：站主要的它在屏幕**中下区域**，不在顶端。
 */
export function LoadingBar({ className }: { className?: string }) {
  const reduceMotion = useReducedMotion();

  return (
    <span
      aria-hidden
      data-slot="loading-bar"
      className={cn(
        "relative block h-0.5 w-40 overflow-hidden rounded-full bg-muted-foreground/15",
        className,
      )}
    >
      <motion.span
        className="absolute inset-y-0 w-1/3 rounded-full bg-[var(--loader-accent)] opacity-70"
        animate={reduceMotion ? { x: "0%" } : { x: ["-100%", "300%"] }}
        transition={{
          duration: 1.6,
          repeat: reduceMotion ? 0 : Infinity,
          ease: "easeInOut",
        }}
      />
    </span>
  );
}

/**
 * 一整块加载态：雷达点、进度条、以及随口念的那一句。
 *
 * 那一句话由调用方取好传进来（它是服务端的事），所以这个组件不认识数据库 ——
 * 于是同一份动画能被关掉骨架屏之后的那个分支复用，而那里是纯客户端的。
 */
/**
 * 占满屏幕的那一层：**加载期间不做别的**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它和骨架屏是两个东西，不是一回事
 * ══════════════════════════════════════════════════════════════════════════
 * 骨架屏是「这一块内容还没到，先把它的形状占住」——它出现在**页面里**，
 * 覆盖的是一块区域，周边照常是页面。
 *
 * 这一层是「整页还没到」——它盖住**整个屏幕**，期间什么都不显示。
 * 用哪个的判据是「等的是这一块，还是这一页」：
 *
 *   换页、首次进来   整页还没到     -> 这一层
 *   评论区、图片、列表的一屏  一块还没到 -> 骨架屏（`perf/skeleton.tsx`）
 *
 * 两者都从 `LoaderGlyph` 取那一枚动画，所以等的感觉是一致的。
 *
 * ── 位置 ────────────────────────────────────────────────────────────────
 * 雷达点在**正中央**，进度条与那一句一言在**下半部分**。这是刻意的分工：
 * 中央那一枚说的是「在进行」，下半部分那两样说的是「在等什么」——
 * 三样堆在一起会互相抢。
 */
export function FullscreenLoader({
  quote,
  label,
  className,
}: {
  quote?: { content: string; source: string | null } | null;
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        /*
          ⚠️ `tint-page` 必须带上。这一层铺满全屏，不带的话它只是一块纯色，
          晨昏的辉光会被整块盖掉 —— 与骨架屏那层遮罩是同一类失误。
        */
        "tint-page fixed inset-0 z-[110] flex flex-col bg-background",
        className,
      )}
    >
      {/* 上半：动画落在这一块的中央。 */}
      <div className="flex flex-1 items-center justify-center">
        <LoaderGlyph />
      </div>

      {/* 下半：进度条与那一句。给一个固定的下边距，它就不会贴着屏幕底。 */}
      <div className="flex flex-col items-center gap-5 pb-[18svh]">
        {label ? (
          <p className="text-sm text-muted-foreground">{label}</p>
        ) : null}
        <LoadingBar />
        <QuoteBlock quote={quote} />
      </div>
    </div>
  );
}

/** 那一句一言。两份都渲染，开关交给 CSS —— 与真的加载态是同一条规则。 */
function QuoteBlock({
  quote,
}: {
  quote?: { content: string; source: string | null } | null;
}) {
  return (
    <p className="max-w-md px-6 text-center text-sm leading-relaxed text-pretty">
      <span data-slot="loading-quote-random" className="text-muted-foreground">
        {quote ? (
          <>
            {quote.content}
            {quote.source ? (
              <span className="mt-1 block text-xs text-muted-foreground/70">
                {quote.source}
              </span>
            ) : null}
          </>
        ) : null}
      </span>

      <span data-slot="loading-quote-default" className="text-muted-foreground">
        {DEFAULT_QUOTE.content}
        <span className="mt-1 block text-xs text-muted-foreground/70">
          {DEFAULT_QUOTE.source}
        </span>
      </span>
    </p>
  );
}

export function BrandLoader({
  quote,
  style,
  showBar = true,
  showQuote = true,
  className,
}: {
  quote?: { content: string; source: string | null } | null;
  /**
   * 强制某一种样式。**只有预览传它** —— 真的加载态由 `<html data-loader>` 挑。
   */
  style?: LoaderStyle;
  /** 这两个是给预览用的；真的加载态由 `<html>` 上那两条属性决定，不传。 */
  showBar?: boolean;
  showQuote?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center gap-6 py-20", className)}>
      <LoaderGlyph kind={style} />

      {showBar ? <LoadingBar /> : null}

      {/*
        ⚠️ 两份**都渲染**，一份显示一份藏着，由 CSS 按开关挑 —— 与上面三种样式
        同一个理由：这里读不到设置，也不该读。

        「关掉一言」不是把那一行留空，而是换成一句固定的。加载态里那一行字是画面
        配重的一部分：只有一枚圆点与一条进度条的话，下半屏是空的，整块看上去像
        没画完。
      */}
      {showQuote ? <QuoteBlock quote={quote} /> : null}
    </div>
  );
}
