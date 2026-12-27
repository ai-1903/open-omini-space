"use client";

import { ImageLightbox, useImageLightbox } from "@/components/media/image-lightbox";
import { useImageInLink } from "@/components/media/image-interaction";
import { ModalPresence } from "@/components/ui/modal-presence";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import * as React from "react";

import { selectDecoratorOnMouseDown } from "@/lib/lexical/decorator-selection";
import {
  IMAGE_LAYOUT_ATTR,
  IMAGE_LAYOUT_CENTER,
  IMAGE_LAYOUT_FULL,
  imageLayoutOfState,
  type ImageLayout,
} from "@/lib/lexical/image-layout";
import { thumbhashToDataUrl } from "@/lib/thumbhash";
import { cn } from "@/lib/utils";

/**
 * 一张图。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这一个渲染件**一直缺着**，而缺了它不报任何错
 * ══════════════════════════════════════════════════════════════════════════
 * `image` 是 `@haklex/rich-headless` 的 `headlessDecorator()` 造出来的，它的
 * `decorate()` 默认返回 `null` —— 也就是**一个空 div**。装了渲染件才有东西。
 *
 * 而它此前不在 `node-renderers/index.tsx` 那张表里（Chat、File、Gallery、公式、
 * LinkCard、DownloadCard 都在，唯独没有它）。于是：从相册选择器插一张图，
 * **节点确实插进去了**（`paragraph, image, paragraph`，实测过），编辑器里却是
 * 一片空白；前台同样是空白。
 *
 * 症状的迷惑之处在于**每一步看起来都是对的**：选择器打开了、选中了、插入没报错、
 * 保存也没报错、数据里确实有那个节点。只有渲染那一格是空的 —— 而空白既可以是
 * 「没插进去」也可以是「插进去了没画出来」，从界面上分不出是哪一种。
 *
 * 📌 所以这次同时加了一条探针（`probe-node-renderers.ts`）：把「作者能插进去的
 * 装饰节点」逐个检查 `decorate` 有没有被装上。**下一次漏装会当场红**，而不是等到
 * 有人插了一张图发现是空白。
 *
 * 
 * 版式（居中 / 通栏）与「点一下选中其」
 * 
 * 版式存在节点的 NodeState 上（`lib/lexical/image-layout.ts` 解释了为什么、以及
 * 为什么还必须给上游补两段序列化补丁）。该渲染件有两条来路，版式也就有
 * 两种读法：
 *
 * · 编辑器：`decorate()` 把 `exportJSON()` 完完整摊开传进来，于是 `$` 该键就在
 * 本次 props 里（其正是 NodeState 的序列化位置），读其即可；
 * · 前台正文：`rich-content/index.tsx` 直接从库里的 JSON 读出版式、作为 `layout`
 * 传进来 —— 该路不经过 Lexical，未节点实例可问。
 *
 * 鼠标按下时把该块选成节点选区，右侧浮出的工具条才有目标可跟。该步只在
 * 编辑器里接（`editor.isEditable()`）：前台摆一个点了只有蓝色轮廓的图，是在暗示
 * 一个不存在的操作。
 */

/** 节点上的字段。全部可选 —— 与上游 `exportJSON()` 的形状一致。 */
type ImageFields = {
  src?: unknown;
  altText?: unknown;
  width?: unknown;
  height?: unknown;
  caption?: unknown;
  thumbhash?: unknown;
/**
 * 版式，由 `rich-content/index.tsx` 该条前台路径显式传入。
 *
 * 编辑器该条不传其，走下面的 `$` —— 两条来路各自只有一种形状，不在此处合并。
 */
  layout?: unknown;
/**
 * NodeState 的序列化位置。`decorate()` 展开 `exportJSON()` 时其就在此处。
 *
 * 属性名是 `$`，不是本实现起的名字 —— 该是 Lexical 的约定（见
 * `NODE_STATE_KEY`）。
 */
  $?: unknown;
 /** 由渲染件表在 `decorate` 里额外传进来。选中与写回都靠其定位。 */
  nodeKey?: string;
};

/**
 * 该次渲染用哪种版式。
 *
 * 显式传了 `layout` 就用其（前台该条路）；否则从 `$` 读（编辑器该条路）。
 */
function resolveLayout(props: ImageFields): ImageLayout {
  if (props.layout === IMAGE_LAYOUT_FULL) return IMAGE_LAYOUT_FULL;
  if (props.layout === IMAGE_LAYOUT_CENTER) return IMAGE_LAYOUT_CENTER;

  return imageLayoutOfState(props.$);
}

export function ImageView(props: ImageFields) {
  const { src, altText, width, height, caption, thumbhash } = props;
  const [editor] = useLexicalComposerContext();
  const lightbox = useImageLightbox();
  const linked = useImageInLink();
  const previewable = !editor.isEditable() && !linked;

  const url = typeof src === "string" ? src : "";

  if (url === "") {
    /*
      地址为空说明这个节点是被手工造出来的（正常插入一定会给地址）。
      什么都不渲染会留下一块看不出有东西的空白，而作者不知道该删掉什么。
    */
    return (
      <p className="my-4 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
        这张图没有地址
      </p>
    );
  }

  const alt = typeof altText === "string" ? altText : "";
  const text = typeof caption === "string" && caption !== "" ? caption : null;
  const placeholder = thumbhashToDataUrl(
    typeof thumbhash === "string" ? thumbhash : null,
  );
  const layout = resolveLayout(props);

 /*
     只在编辑器里接该事件。前台该份只读编辑器桩只有 `isEditable` 一个方法，
    其余一概未 —— 拿其去 `editor.update()` 会当场抛「is not a function」。
 */
  const nodeKey = props.nodeKey;
  const selectOnMouseDown =
    editor.isEditable() && nodeKey !== undefined
      ? selectDecoratorOnMouseDown(editor, nodeKey)
      : undefined;

 /*
    两种版式只差两件事：图占多宽、要不要限高。

    · 居中（默认，与本次改动之前一字不差）：`mx-auto` + `w-auto` + `max-h-[36rem]`，
      图片按原始比例缩到正文宽度以内，上下留 36rem 的限高。
    · 通栏：`w-full`，去掉限高 —— 「通栏」的意思就是让图铺满正文该栏。仍然
      `object-contain`，所以宽高比不会被拉坏。
 */
  const full = layout === IMAGE_LAYOUT_FULL;

  return (
    <figure
      className="my-5"
      {...{ [IMAGE_LAYOUT_ATTR]: layout }}
      onMouseDown={selectOnMouseDown}
    >
      {/*
        ⚠️ 用 `img` 而不是 `next/image`：地址来自节点里存的公开路径，且这个渲染件
        要同时活在编辑器与前台 —— 编辑器里没有图片尺寸登记，`next/image` 会告警。

        与 `gallery.tsx` 里那一处同一个判据，两处刻意保持一致。
      */}
      {/* eslint-disable-next-line @next/next/no-img-element -- 见上 */}
      <img
        src={url}
        alt={alt}
        /*
          有尺寸就写上去，让浏览器**先占好位置**再加载。不写的话图片加载完会把
          下面的内容整体推下去 —— 正文里每张图推一次，读起来很跳。
        */
        width={typeof width === "number" ? width : undefined}
        height={typeof height === "number" ? height : undefined}
        loading="lazy"
        decoding="async"
        role={previewable ? "button" : undefined}
        tabIndex={previewable ? 0 : undefined}
        aria-label={previewable ? `查看大图：${alt || "图片"}` : undefined}
        onClick={previewable ? () => lightbox.setOpenIndex(0) : undefined}
        onKeyDown={previewable ? (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          lightbox.setOpenIndex(0);
        } : undefined}
        className={cn(
          previewable && "cursor-zoom-in focus-visible:outline-2 focus-visible:outline-ring",
          "max-w-full rounded-xl border border-border/60 object-contain",
          full ? "h-auto w-full" : "mx-auto max-h-[36rem] w-auto",
        )}
        /*
          占位图铺在图片**底下**（`backgroundImage` 而不是 `src`）：真图一到就把它
          盖住，不需要任何 JS 去切换，也不会出现「先看到模糊块再闪一下」。
        */
        style={
          placeholder === null
            ? undefined
            : { backgroundImage: `url(${placeholder})`, backgroundSize: "cover" }
        }
      />

      {text === null ? null : (
        <figcaption className="mt-2 text-center text-xs leading-relaxed text-muted-foreground">
          {text}
        </figcaption>
      )}
      <ModalPresence>
        {lightbox.openIndex === null ? null : (
          <ImageLightbox images={[{ id: url, url, alt, ageRating: "all" }]} index={0} direction={1}
            onClose={() => lightbox.setOpenIndex(null)} onNavigate={() => undefined}
            isRevealed={lightbox.isRevealed} onRevealedChange={lightbox.setRevealedFor} />
        )}
      </ModalPresence>
    </figure>
  );
}
