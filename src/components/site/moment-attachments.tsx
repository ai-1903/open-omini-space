"use client";

import { AgeMask } from "@/components/media/age-mask";
import {
  ImageLightbox,
  useImageLightbox,
  type LightboxImage,
} from "@/components/media/image-lightbox";
import { ModalPresence } from "@/components/ui/modal-presence";
import type { Media } from "@/lib/db/schema";
import { mediaUrl, useMediaUrl } from "@/lib/media/url";

/**
 * 一条瞬息的图片与视频。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一个网格，视频跨满整行 —— 因为**顺序是作者排的**
 * ══════════════════════════════════════════════════════════════════════════
 * 附件在库里带着 `sort_order`（见 `moment_media`），那是作者在编辑器里定下的次序。
 * 把图片与视频分成两组分别渲染（「先放九宫格，再放播放器」）会让这个次序在某些组合下
 * 被打乱，而那种错乱看起来只是「排列有点怪」，不会有人往数据上想。
 *
 * 所以这里是**一个** `grid-cols-2`，按顺序铺：
 *
 *   图片  占一格，正方形（`aspect-square` + `object-cover`）
 *   视频  占两格（`col-span-2`），16:9，带原生控件
 *
 * 视频跨两格不只是为了好看：一个 16:9 的播放器塞进半屏宽的方格里，原生控件会挤成一团
 * 而看不清帧。
 *
 * ── 只有一张图时它占满整行 ──────────────────────────────────────────────
 * 半屏宽的正方形在只有一个附件时显得像缩略图 —— 而那条瞬息的全部内容就是这张图。
 * 所以只有一个附件时它跨两格，去掉正方形约束、给一个高度上限。
 *
 * ── 与 `CommentImages` 的关系 ───────────────────────────────────────────
 * 图片那一格的处理（`AgeMask` 包一层、点开进灯箱、按 id 记揭开状态）与评论配图是同一
 * 套，用的是同一批组件。区别只在网格的列数与视频的存在 —— 评论的配图是**附带**的，
 * 所以三列小格；瞬息的附件是**正文的一部分**，所以两列大格。
 */
export function MomentAttachments({ attachments }: { attachments: Media[] }) {
  const lightbox = useImageLightbox();
  const mediaBase = useMediaUrl("/");

  /* 服务端首帧用相对地址，水合后补成完整地址；suppress 只压掉属性差异警告。 */
  const resolvedUrl = (url: string) =>
    mediaUrl(url, mediaBase === "/" ? undefined : mediaBase);

  if (attachments.length === 0) return null;

  const images: LightboxImage[] = attachments
    .filter((item) => !item.mimeType.startsWith("video/"))
    .map((item) => ({
      id: item.id,
      url: item.url,
      alt: item.alt === "" ? null : item.alt,
      ageRating: item.ageRating,
    }));

  const isSingle = attachments.length === 1;

  /** 这个附件在**图片**序列里的位置。视频返回 -1（它不进灯箱）。 */
  const imageIndexOf = (id: string) => images.findIndex((image) => image.id === id);

  return (
    <>
      <ul
        className={
          isSingle
            ? "mt-3 grid grid-cols-1"
            : "mt-3 grid grid-cols-2 gap-2"
        }
      >
        {attachments.map((item) => {
          const isVideo = item.mimeType.startsWith("video/");
          const index = imageIndexOf(item.id);

          if (isVideo) {
            return (
              <li key={item.id} className={isSingle ? undefined : "col-span-2"}>
                <AgeMask
                  rating={item.ageRating}
                  revealed={lightbox.isRevealed(item.id)}
                  onRevealedChange={(next) =>
                    lightbox.setRevealedFor(item.id, next)
                  }
                  className="aspect-video overflow-hidden rounded-xl border border-border/60"
                >
                  {/*
                    `preload="metadata"` 只拉文件头画出第一帧。

                    用默认的 `preload="auto"` 的话，一条带三个视频的瞬息会在页面打开的
                    瞬间同时开三路下载 —— 而读者可能一个都不打算看。这与照片页那边视频
                    缩略图的取舍是同一条。

                    这里**不**自动播放：一条时间流上可能同时有几个视频，全部自动播放的
                    结果是它们一起出声。播放是一件由读者发起的事。
                  */}
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    className="size-full object-contain"
                  />
                </AgeMask>
              </li>
            );
          }

          return (
            <li key={item.id}>
              <AgeMask
                rating={item.ageRating}
                revealed={lightbox.isRevealed(item.id)}
                onRevealedChange={(next) =>
                  lightbox.setRevealedFor(item.id, next)
                }
                className={
                  isSingle
                    ? "max-h-[32rem] overflow-hidden rounded-xl border border-border/60"
                    : "aspect-square overflow-hidden rounded-xl border border-border/60"
                }
              >
                <button
                  type="button"
                  onClick={() => lightbox.setOpenIndex(index)}
                  aria-label={`查看第 ${index + 1} 张图片`}
                  className="block size-full cursor-zoom-in"
                >
                  {/* 地址由运行时上传产生，尺寸不定，所以不走 next/image。 */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={resolvedUrl(item.url)}
                    suppressHydrationWarning
                    alt={item.alt}
                    /*
                      一屏可能有九张图，而读者未必会滚到下面几张 —— 首屏之外的那些
                      等快到了再取。`decoding="async"` 让解码不挡住主线程。

                      这一处原先漏了（同页的其他图片都有），而漏掉的表现是**看不出来
                      的慢**：图片照样显示，只是页面打开时要同时下好几张。
                    */
                    loading="lazy"
                    decoding="async"
                    className={
                      isSingle
                        ? "max-h-[32rem] w-full object-contain"
                        : "size-full object-cover"
                    }
                  />
                </button>
              </AgeMask>
            </li>
          );
        })}
      </ul>

      {/* 外面这层托住退场 —— 见 components/ui/modal-presence.tsx。 */}
      <ModalPresence>
        {lightbox.openIndex === null ? null : (
          <ImageLightbox
            images={images}
            index={lightbox.openIndex}
            direction={lightbox.direction}
            onClose={() => lightbox.setOpenIndex(null)}
            onNavigate={lightbox.navigate}
            isRevealed={lightbox.isRevealed}
            onRevealedChange={lightbox.setRevealedFor}
            label="这条瞬息的图片"
          />
        )}
      </ModalPresence>
    </>
  );
}
