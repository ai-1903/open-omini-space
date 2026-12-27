"use client";

import * as React from "react";
import { useImageInLink } from "@/components/media/image-interaction";

import { AgeMask } from "@/components/media/age-mask";
import { ThumbhashBackdrop } from "@/components/media/thumbhash-backdrop";
import { ImageLightbox, useImageLightbox } from "@/components/media/image-lightbox";
import { ModalPresence } from "@/components/ui/modal-presence";
import type { ArticleImageMeta } from "@/lib/site-article";
import { cn } from "@/lib/utils";

/**
 * 正文里的一张插图：点开看全屏。
 *
 * ── 为什么它是一个客户端组件 ────────────────────────────────────────────
 * 正文的其他部分都在服务端渲染（见 `markdown.tsx` 的说明：标记语言不进客户端）。但
 * 「点开看大图」需要一个点击目标与一份打开状态，而那两样只在客户端存在。所以边界划在
 * **图片这一个标签上**：文字照旧在服务端渲染，只有插图这一小块 hydrate。
 *
 * ── 它为什么只有一张图，没有左右翻页 ────────────────────────────────────
 * 灯箱本身支持翻页（`images` 是一个数组），但这里只传一张。原因是**渲染器看不到整篇
 * 文章的图片清单**：`img` 渲染函数每次只拿到自己那一张，而把整篇的图收集起来要在渲染
 * 过程中反向往上汇总，那是另一套机制。评论配图那边不存在这个问题（一条评论的图本来就是
 * 一次查出来的），所以翻页在那里是有的。
 *
 * 给一张图配一个能翻页的灯箱，需要先有「这一篇有哪些图」——真要做的话，位置是
 * `Markdown` 在构建渲染器之前先扫一遍源码里的图片地址，然后把它作为数组传下来。
 */
export function MarkdownImage({
  src,
  alt,
  meta,
}: {
  src: string;
  alt: string | null;
  /**
   * 这张图在媒体库里的那一行。查不到就是 `undefined` —— 外站图片、手工贴的地址
   * 都属于这一类，那时按全龄段处理、没有占位也没有尺寸。
   */
  meta?: ArticleImageMeta;
}) {
  const lightbox = useImageLightbox();
  const linked = useImageInLink();
  const Trigger = linked ? "span" : "button";
  const [loaded, setLoaded] = React.useState(false);

  const ageRating = meta?.ageRating ?? "all";

  /*
    ⚠️ `loading="lazy"` **留着**，而且它就是这一处的懒加载。

    图片这一类东西不需要外面再套一层「进视口才挂载」：浏览器的 `lazy` 本来就是
    「没滚到就不请求」。再套一层只会多一个包裹节点，而包裹节点会剪断高度链条
    （那次事故见 `components/perf/lazy.tsx` 的注释）。

    真正缺的是下面那两样 —— 图没到之前，这一块得**先占住它该占的高度**，
    并且**显示出这张图的颜色**。没有它们，图到达的那一刻整篇文章会往下跳一截。
  */
  return (
    <>
      <AgeMask
        rating={ageRating}
        revealed={lightbox.isRevealed(src)}
        onRevealedChange={(next) => lightbox.setRevealedFor(src, next)}
        className="my-6 rounded-xl border border-border/60"
      >
        <Trigger
          type={linked ? undefined : "button"}
          onClick={linked ? undefined : () => lightbox.setOpenIndex(0)}
          aria-label={linked ? undefined : "查看大图"}
          className={cn("relative block w-full", !linked && "cursor-zoom-in")}
        >
          {/*
            占位那一层铺在底下，`absolute` —— 它不参与布局，高度由上面那张图撑。
            图到了之后淡入盖住它。
          */}
          <ThumbhashBackdrop
            hash={meta?.thumbhash ?? null}
            className="absolute inset-0 rounded-xl"
          />

          {/* 不一定是 next/image：正文里的地址是作者随手贴的，无法列举进 remotePatterns。 */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt ?? ""}
            loading="lazy"
            /*
              ⚠️ 有尺寸就一定写上，哪怕 CSS 已经把宽度拉满。

              这两个属性现在是浏览器用来**预留高度**的依据（它据此算 `aspect-ratio`）。
              不写的话，图没到之前这一块是零高，到达的那一刻整篇文章往下推一截 ——
              而正文的阅读位置就是被那一下推走的。
            */
            width={meta?.width ?? undefined}
            height={meta?.height ?? undefined}
            onLoad={() => setLoaded(true)}
            /*
              已经在缓存里的图不会再触发 `onLoad`，所以用 ref 兜一次 ——
              否则回看一篇读过的文章时，图永远是透明的。
            */
            ref={(element) => {
              if (element?.complete) setLoaded(true);
            }}
            className={cn(
              "relative w-full transition-opacity duration-(--duration-slower) ease-entrance",
              loaded ? "opacity-100" : "opacity-0",
            )}
          />
        </Trigger>
      </AgeMask>

      {/* 外面这层托住退场 —— 见 components/ui/modal-presence.tsx。 */}
      <ModalPresence>
        {lightbox.openIndex === null ? null : (
          <ImageLightbox
            images={[{ id: src, url: src, alt, ageRating }]}
            index={0}
            /* 只有一张图，翻页不会被触发；给一个方向让参数完整。 */
            direction={1}
            onClose={() => lightbox.setOpenIndex(null)}
            // 只有一张图，这里不会被调用；传一个空实现比让参数可选更省一层判断。
            onNavigate={() => undefined}
            isRevealed={lightbox.isRevealed}
            onRevealedChange={lightbox.setRevealedFor}
          />
        )}
      </ModalPresence>
    </>
  );
}
