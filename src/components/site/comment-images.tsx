"use client";

import { AgeMask } from "@/components/media/age-mask";
import {
  ImageLightbox,
  useImageLightbox,
  type LightboxImage,
} from "@/components/media/image-lightbox";
import { ModalPresence } from "@/components/ui/modal-presence";
import type { CommentImage } from "@/lib/services/comments";

/**
 * 一条评论的配图：九宫格预览 + 点击看全屏。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里只留下「评论才有的那部分」
 * ══════════════════════════════════════════════════════════════════════════
 * 全屏看图本身在 `components/media/image-lightbox.tsx` —— 它不认识评论，正文插图用的是
 * 同一个。这个文件负责的是评论特有的三件事：
 *
 *   1. **九宫格**。按原比例排的话，一张竖拍的照片会把一整屏顶下去，几张横竖混排的图会
 *      拼成一片参差的洞。评论区是**文字**的场合，图片该是附带的：正方形网格让每张图占
 *      同样大的一块，「有几张图」一眼数得出来。代价是预览看不全，所以点开有全屏。
 *   2. **一组图一次性交给灯箱**，于是九宫格里点第几张就从第几张开始翻。
 *   3. 揭开状态由 `useImageLightbox` 持有 —— 同一张图在格子里与全屏里是**同一份**状态。
 *
 * ── 为什么图片外面套的是 `AgeMask` 而不是自己画一层遮罩 ──────────────────
 * 适龄遮罩的视觉与档位映射集中在 `age-mask.tsx`。在这里再画一层，将来改警示色或改文案
 * 就必然只改到其中一处，而漏掉的那一处只在「有人真的给评论配图设了分级」时才看得出来。
 */
export function CommentImages({
  images,
  authorName,
}: {
  images: CommentImage[];
  /** 作者名，用于无障碍标签。 */
  authorName: string;
}) {
  const lightbox = useImageLightbox();

  if (images.length === 0) return null;

  /**
   * 灯箱要的是它自己那份形状（只需要 id/url/alt/档位）。
   *
   * 转一次而不是让 `CommentImage` 直接当 `LightboxImage` 用：那个类型是**评论的**，
   * 它带着宽高、排序等灯箱用不到的字段，而让灯箱依赖评论的类型就等于把耦合换个方向
   * 又接回去了。
   */
  const lightboxImages: LightboxImage[] = images.map((image) => ({
    id: image.id,
    url: image.url,
    alt: image.alt,
    ageRating: image.ageRating,
  }));

  return (
    <>
      {/* 三列固定 —— 朋友圈与推文都是三列，而它让 1 / 2 / 4 / 9 张都排成整齐的方阵。 */}
      <ul className="mt-2 grid max-w-sm grid-cols-3 gap-1.5">
        {images.map((image, index) => (
          <li key={image.id}>
            <AgeMask
              rating={image.ageRating}
              revealed={lightbox.isRevealed(image.id)}
              onRevealedChange={(next) =>
                lightbox.setRevealedFor(image.id, next)
              }
              className="aspect-square rounded-lg border border-border/60"
            >
              <button
                type="button"
                onClick={() => lightbox.setOpenIndex(index)}
                aria-label={`查看 ${authorName} 的第 ${index + 1} 张图片`}
                className="block size-full cursor-zoom-in"
              >
                {/* 地址由服务端生成，尺寸不定，所以不走 next/image。 */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image.url}
                  alt={image.alt ?? ""}
                  className="size-full object-cover"
                />
              </button>
            </AgeMask>
          </li>
        ))}
      </ul>

      {/* 外面这层托住退场 —— 见 components/ui/modal-presence.tsx。 */}
      <ModalPresence>
        {lightbox.openIndex === null ? null : (
          <ImageLightbox
            images={lightboxImages}
            index={lightbox.openIndex}
            direction={lightbox.direction}
            onClose={() => lightbox.setOpenIndex(null)}
            onNavigate={lightbox.navigate}
            isRevealed={lightbox.isRevealed}
            onRevealedChange={lightbox.setRevealedFor}
            label={authorName}
          />
        )}
      </ModalPresence>
    </>
  );
}
