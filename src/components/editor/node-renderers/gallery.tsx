"use client";

import { ImageOffIcon } from "lucide-react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { GridIcon, ImagesIcon, RowsIcon } from "lucide-react";
import * as React from "react";

import { BlockEllipsis } from "@/components/editor/block-ellipsis";
import { usePickerBridge, type PickedImage } from "@/components/media/use-picker";
import { selectDecoratorOnMouseDown } from "@/lib/lexical/decorator-selection";

import { writeGallery } from "@/lib/lexical/create-nodes";
import type { GalleryImage } from "@/lib/lexical/node-shapes";
import { thumbhashToDataUrl } from "@/lib/thumbhash";
import { cn } from "@/lib/utils";

/**
 * 横向照片组。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ `images` 里的元素形状是**我方定义的**
 * ══════════════════════════════════════════════════════════════════════════
 * 上游只给了 `images: []` 这个空数组与它的默认值，**没有给元素形状**。
 *
 * 所以这里定一份，字段与 `media` 表**同名同义**（`url` / `alt` / `width` /
 * `height` / `thumbhash`），另外带上 `id`：
 *
 *   { id, url, alt, width?, height?, thumbhash? }
 *
 * 为什么要 `id`：这个节点是**引用**一张已上传的图，不是把图复制进来。
 * 将来做「点开后换一张」时，得能找回原来那一行。
 *
 * ⚠️ 为什么把 `width` / `height` / `thumbhash` **冗余存进节点**，而不是只存 id
 * 让人去 join `media` 表：前台渲染这一块时不该为了排版再去查库。瀑布流按比例
 * 排版、占位图先铺一层，这两件事都需要当场拿到尺寸 —— 而 `media` 那边删一张图
 * 不该让一篇文章渲染不出来。
 */

/**
 * 把 `images` 里认不出的条目滤掉。
 *
 * ⚠️ 不抛错。这一块是文章正文的一部分，一个坏条目让它整篇渲染不出来，代价远大于
 * 少显示一张图。判据只有一条：**有没有一个能用的 `url`** —— 没有地址的图片条目
 * 画不出任何东西。
 */
export function usableImages(images: unknown): GalleryImage[] {
  if (!Array.isArray(images)) return [];

  return images.filter(
    (item): item is GalleryImage =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as { url?: unknown }).url === "string" &&
      (item as { url: string }).url !== "",
  );
}

function Photo({
  image,
  className,
}: {
  image: GalleryImage;
  className?: string;
}) {
  const placeholder = thumbhashToDataUrl(image.thumbhash ?? null);

  return (
    /*
      ⚠️ 用 `img` 而不是 `next/image`：地址来自节点里存的公开路径，且这个组件要同时
      活在编辑器和前台 —— 编辑器里没有图片尺寸登记，`next/image` 会告警。
    */
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={image.url}
      alt={image.alt ?? ""}
      /*
        有尺寸就写上去，让浏览器**先占好位置**再加载。不写的话图片加载完会把下面的
        内容整体推下去 —— 一张照片组推一次，正文跳得很明显。
      */
      width={typeof image.width === "number" ? image.width : undefined}
      height={typeof image.height === "number" ? image.height : undefined}
      loading="lazy"
      decoding="async"
      className={className}
      /*
        占位图铺在图片**底下**（`backgroundImage` 而不是 `src`）：真图一到就把它
        盖住，不需要任何 JS 去切换，也不会出现「先看到模糊块再闪一下」。
      */
      style={
        placeholder
          ? { backgroundImage: `url(${placeholder})`, backgroundSize: "cover" }
          : undefined
      }
    />
  );
}

/**
 * 两种版式的 `layout` 取值。
 *
 * ⚠️ 横排那个值**不能是 `"grid"`** —— 渲染件的判据是「是不是明确要网格」，
 * 其余一律按横条排（见下面 `asGrid`）。所以这个常量代表的是「横条」，
 * 而 `"grid"` 是另一支。
 */
export const LAYOUT_ROW = "carousel";
/**
 * 网格。
 *
 * 导出其不是为了好看：工具条该侧要写回其。而写回的值必须与此处判据里认的
 * 是同一个字符串 —— 两处各写一遍 `"grid"`，改一处忘一处的结果是「点了网格，
 * 版式没变，也不报错」。
 */
export const LAYOUT_GRID = "grid";

export function toGalleryImages(media: readonly PickedImage[]): GalleryImage[] {
  return media.map((item) => ({
    id: item.id,
    url: item.url,
    ...(item.alt === null || item.alt === "" ? {} : { alt: item.alt }),
    ...(item.width === null ? {} : { width: item.width }),
    ...(item.height === null ? {} : { height: item.height }),
    ...(item.thumbhash === null ? {} : { thumbhash: item.thumbhash }),
  }));
}

export function GalleryView({
  images,
  layout,
  nodeKey,
}: {
  images: unknown;
  layout: unknown;
  /** 由渲染件表在 `decorate` 里额外传进来。改这一块要靠它定位。 */
  nodeKey?: string;
}) {
  const [editor] = useLexicalComposerContext();
  const editable = editor.isEditable();
  const picker = usePickerBridge();

  const list = usableImages(images);

  /*
    ⚠️ 判据写成「是不是明确要网格」，而不是枚举取值。

    多出来的取值应当落到**默认那个观感**上，而不是变成一个认不出的第三种形态。
    而上游给的默认 `layout` 恰恰是 `"grid"` —— 所以网格是那个「默认」，
    其余一律按横向条排。
  */
  const asGrid = layout === LAYOUT_GRID;

 /*
    点该块 = 选中该块（右侧工具条靠其出现）。见 `decorator-selection.ts`。

     右上角该省略号按钮自身的动作不能被该步吃掉：其在按下时已经把默认行为
    拦掉了，此处再判一次「按的是不是按钮」—— 判据是事件目标往上找有未
    可点的东西，而不是「目标是不是该按钮」，因为按钮里还包着一个 `<svg>`。

     还有一条 DOM 包含判断：选图弹层是 portal 到 `body` 的，但 React 的合成
    事件会沿组件树冒泡，也会经过该层。少了 `contains` 判断，弹层里点一下
    输入框就会被当成「点了相册」，焦点当场被抢走 —— 而该现象看起来完全不像是
    「该块的点击处理写错了」。
 */
  const select = editable && nodeKey !== undefined
    ? selectDecoratorOnMouseDown(editor, nodeKey)
    : undefined;

  const onBlockMouseDown =
    select === undefined
      ? undefined
      : (event: React.MouseEvent<HTMLDivElement>) => {
          const target = event.target;

          if (!(target instanceof Node)) return;
          if (!event.currentTarget.contains(target)) return;
          if (target instanceof Element && target.closest("button, a")) return;

          select(event);
        };

  /*
    块边上的省略号。

    ⚠️ 只在编辑器里给。前台摆一个点不动的按钮是在许一个空诺 —— 与下载卡片、
    链接卡片那两处同一个判据。
  */
  const menu =
    editable && nodeKey !== undefined ? (
      <BlockEllipsis
        label="相册"
        items={[
          {
            label: "重新选择",
            icon: ImagesIcon,
            onSelect: () => {
              void (async () => {
                /*
                  ⚠️ 把**当前这一块里的**图按顺序传过去，选择器打开时它们就是勾上的。

                  不传的话重开一次是从零开始的：作者先前挑的五张全丢，得凭记忆再挑
                  一遍，顺序也未必对得上 —— 那比「不让改」还糟。

                  📌 传的是 `{ id, url }`，不是完整的 `Media`：选择器只需要 `id`
                  来判「这一张选没选中」、需要顺序来排角标。
                */
                const picked = await picker.pickMany(
                  "images",
                  list.map((image) => ({ id: image.id ?? "", url: image.url })),
                );

                // 取消 = 这一趟不算数，不是「清空」。
                if (picked === null) return;

                writeGallery(editor, nodeKey, {
                  images: toGalleryImages(picked),
                });
              })();
            },
          },
          asGrid
            ? {
                label: "改为横排",
                icon: RowsIcon,
                onSelect: () =>
                  writeGallery(editor, nodeKey, { layout: LAYOUT_ROW }),
              }
            : {
                label: "改为网格",
                icon: GridIcon,
                onSelect: () =>
                  writeGallery(editor, nodeKey, { layout: LAYOUT_GRID }),
              },
        ]}
      />
    ) : null;

  /*
    ── 三支 ──────────────────────────────────────────────────────────────
    空态也从「提前 return」改成了一支 —— 它同样要在包装层里面，否则一块空的
    相册连省略号都没有，作者就只能删掉重插。
  */
  const body =
    list.length === 0 ? (
      <span className="my-4 flex items-center gap-2 rounded-lg border border-dashed border-border px-3.5 py-2.5 text-sm text-muted-foreground">
        <ImageOffIcon className="size-4 shrink-0" aria-hidden />
        空相册
      </span>
    ) : asGrid ? (
      <span className="my-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {list.map((image, index) => (
          <Photo
            key={image.id ?? `${image.url}-${index}`}
            image={image}
            className={cn(
              "h-32 w-full rounded-lg object-cover",
              // 单张时铺满一整行 —— 三列网格里孤零零一张缩在角落很别扭。
              list.length === 1 && "sm:col-span-3 sm:h-64",
            )}
          />
        ))}
      </span>
    ) : (
      /*
        横条那一支：横向滚动而不是换行。相册在一篇文章里的作用是「一次给几张」，
        换行会让它变成一块占满屏幕的方块，把正文冲散；横着一条则读起来像一条带子，
        看不完可以滑。滚动条本身不该出现（`scrollbar-width: none`），
        因为一条照片带旁边挂一根滚动条很难看，而滑动这件事靠内容被截断就看得懂。
      */
      <span className="my-5 -mb-1 flex snap-x snap-mandatory gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {list.map((image, index) => (
          <Photo
            key={image.id ?? `${image.url}-${index}`}
            image={image}
            className="h-40 w-auto max-w-none shrink-0 snap-start rounded-lg object-cover"
          />
        ))}
      </span>
    );

  /*
    ⚠️ 包装层只为了定位与悬停，**不带任何外边距**。

    内边距与外边距都留在里面那三个元素上 —— 它们的 `my-5` 与 `-mb-1` 是量过的，
    搬到这一层会把相邻段落的间距一起改掉，而那种改动在别的块上看得见。
  */
  return (
    <div className="group relative" onMouseDown={onBlockMouseDown}>
      {body}
      {menu}
      {picker.element}
    </div>
  );
}
