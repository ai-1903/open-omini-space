import { ImageOffIcon } from "lucide-react";

import {
  presetCoverFor,
  type CoverPlaceholderMode,
} from "@/lib/settings/covers";
import { Lazy } from "@/components/perf/lazy";
import { Skeleton } from "@/components/perf/skeleton";
import { cn } from "@/lib/utils";

/**
 * 公开列表左侧的文章封面，4:3 裁切。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它决定「画什么」，也决定「画不画」
 * ══════════════════════════════════════════════════════════════════════════
 * 顺序是：有封面就画封面；没有封面才轮到「无封面占位」那个设置。三档分别是——
 *
 *   不显示     什么都不渲染，标题直接顶到最左边。**不是留一个空框** —— 空框在列表里
 *              看起来像图片加载失败，而不像「这里本来就该是空的」。
 *   显示默认图 代码画的淡色底图加一个图片图标。它跟随主题色，所以深色模式下不需要
 *              第二份资源，也不会被误当成内容的一部分。
 *   使用预设图 从站主上传的预设里取一张，按文章 id 决定取哪张（见 `presetCoverFor`）。
 *
 * ── 与后台那个 `MediaThumb` 的区别 ──────────────────────────────────────
 * 那个**永远**画一个框：后台列表是一张要跨行对齐的表格，某几行没有缩略图会让标题的
 * 起始位置参差不齐。公开列表是一列卡片，缺一张图不影响对齐，所以这里可以什么都不画。
 * 两处的取舍不同，因此是两个组件而不是一个带开关的组件。
 */
export function ArticleCoverThumb({
  cover,
  mode,
  presets,
  articleId,
  className,
}: {
  /**
   * 封面 —— ⚠️ **只有画得出来所需的两样**，不是 `Media` 整行。
   *
   * 这是文章列表契约里 `cover` 的形状（见 `lib/data/collections.ts`）。组件真正
   * 需要的判断只有两个：地址是什么、是不是视频。把 `mimeType` 整行透出来的话，
   * 「是不是视频」那句 `startsWith("video/")` 会在每个调用方各写一遍。
   */
  cover: { url: string; isVideo: boolean } | null;
  /** 三档里的哪一档。 */
  mode: CoverPlaceholderMode;
  /** 预设封面。只在 `mode` 为 `preset` 时用得上。 */
  presets: readonly string[];
  /** 用来在预设里挑一张。同一个 id 永远挑到同一张。 */
  articleId: string;
  className?: string;
}) {
  if (cover) {
    return (
      <Frame className={className}>
        {cover.isVideo ? (
          /*
            视频封面只读元数据。列表里每一行都缓冲一遍视频没有必要，而
            `preload="metadata"` 只拉文件头，够画出第一帧。
          */
          <video
            src={cover.url}
            muted
            playsInline
            preload="metadata"
            className="size-full object-cover"
          />
        ) : (
          /*
            ⚠️ 这一层必须给 `size-full`。

            `Lazy` 会在孩子外面多套一层，而 `size-full` / `h-full` 这一类靠的是
            「一路都有确定高度」。这里的定高来自 `Frame` 的 `aspect-[4/3]`，
            中间那一层不接上的话，链子就断在那儿、图会塌成零高。
            （同一个坑在首页相册上踩过一次，见 `components/perf/lazy.tsx` 的注释。）
          */
          <Lazy className="size-full" fallback={<Skeleton className="size-full" />}>
            {/* eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生 */}
            <img
              src={cover.url}
              alt=""
              loading="lazy"
              className="size-full object-cover"
            />
          </Lazy>
        )}
      </Frame>
    );
  }

  if (mode === "system") {
    return (
      <Frame className={className}>
        <span className="grid size-full place-items-center bg-muted text-muted-foreground/40">
          {/*
            图标取自 lucide（本项目的图标包），不是手画的 SVG。选 `image-off`
            而不是 `image`：那个把方框、圆点和折线叠在一个 20px 的框里，缩到这个尺寸
            线条会互相挤在一起；这一枚笔画更少，意思也更准 —— 这里没有封面。
          */}
          <ImageOffIcon className="size-5" aria-hidden />
        </span>
      </Frame>
    );
  }

  if (mode === "preset") {
    const preset = presetCoverFor(presets, articleId);

    // 选了「使用预设图」但一张都没有：与「不显示」同样处理。服务端会拒绝保存这个
    // 状态，所以走到这儿的多半是数据被手工改过 —— 那时什么都不画是唯一安全的呈现。
    if (preset) {
      return (
        <Frame className={className}>
          {/* eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生 */}
          <img
            src={preset}
            alt=""
            loading="lazy"
            className="size-full object-cover"
          />
        </Frame>
      );
    }
  }

  return null;
}

/**
 * 4:3 的框。
 *
 * `bg-muted` 先垫一层底色：图片在加载完成之前是透明的，没有底色的话会看到卡片自己的
 * 背景闪一下。这里的图都不是关键内容，不值得为它做一个骨架屏。
 */
function Frame({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        /*
          ⚠️ `tint-surface` 与那层 `bg-muted` 是一起的。

          图片没到之前这一格露的就是那层底色，而 `bg-muted` 是**不透明**的 ——
          不带 `tint-surface` 的话，晨昏主题下它会是一块不跟着走的死色。
          这与列表骨架屏那层遮罩是同一类失误，判据也一样：不透明的层就得带上。
        */
        "tint-surface relative aspect-[4/3] shrink-0 overflow-hidden rounded-lg border border-border/70 bg-muted",
        className,
      )}
    >
      {children}
    </div>
  );
}
