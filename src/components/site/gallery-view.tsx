"use client";

import * as React from "react";

import { GalleryMasonry } from "@/components/site/gallery-masonry";
import {
  isIllustration,
  useGalleryOptions,
} from "@/components/site/gallery-options";
import { PhotoLightbox } from "@/components/site/photo-lightbox";
import type { StepDirection } from "@/components/ui/media-crossfade";
import type { GalleryPhotoContract } from "@/lib/data/collections";

/**
 * 相册的交互外壳：瀑布流 + 点开之后的详情。
 *
 * ── 为什么这一层是客户端组件，而数据在服务端取 ──────────────────────────
 * 「现在看的是第几张」是一个纯客户端的状态，而照片列表要查库。两者分开：
 * 页面（服务端）把数据取好递进来，这里只管「打开哪一张」。
 *
 * ── 详情为什么要知道「从哪儿点开的」──────────────────────────────────────
 * 展开动画的起点。位置在点击的那一刻从被点那一格量出来（`getBoundingClientRect`），
 * 与索引一起存进 state —— 滚动之后那个位置就失效了，所以不能事后再取。
 */
export function GalleryView({
  photos,
  showShotOn,
}: {
  photos: readonly GalleryPhotoContract[];
  /** 站主那个开关（设置 → 外观 → 相册），一路传到瀑布流与详情。 */
  showShotOn: boolean;
}) {
  const [opened, setOpened] = React.useState<{
    index: number;
    rect: DOMRect | null;
    /**
     * 这一次换页往哪边翻。方向在**这里**产生 —— `onNavigate` 是在按下「上一张 / 下一张」
     * 时被调用的，那一刻方向是已知的；详情那边只收到一个新的下标，反推不出来
     * （而且反推要在渲染期间写 ref，本仓库的 lint 把它设成了 error）。
     */
    direction: StepDirection;
  } | null>(null);

  const { hideIllustration } = useGalleryOptions();

  /*
    过滤在客户端做：开关存在浏览器里，服务端读不到。名单与判据都在
    gallery-options.tsx，本层只负责用。

    瀑布流与详情必须拿到同一个数组：详情按下标取照片，而过滤掉几张之后，服务端
    递下的列表与画面上的位置已经对不上了。
  */
  const visible = React.useMemo(
    () =>
      hideIllustration
        ? photos.filter((photo) => !isIllustration(photo.tags))
        : photos,
    [photos, hideIllustration],
  );

  useGalleryGuard();

  /*
    ⚠️ `close` 必须是**稳定**的（`useCallback` 空依赖），不是图省事的箭头函数。

    详情那边用它启动收回动画的计时器，而那个计时器的依赖里刻意只有阶段 ——
    如果这个函数每次渲染都换一个，计时器会被反复重置，症状是「点了关闭，
    图片停在那里不动」。那看起来像过渡没配好，而根因在调用方。

    `onOpen` 与 `onNavigate` 没有这条约束：它们只从事件处理函数里调，不参与计时。
  */
  const close = React.useCallback(() => setOpened(null), []);

  return (
    <>
      <GalleryMasonry
        photos={visible}
        showShotOn={showShotOn}
        onOpen={(index, rect) => setOpened({ index, rect, direction: 1 })}
      />

      {opened !== null && visible[opened.index] ? (
        <PhotoLightbox
          photos={visible}
          index={opened.index}
          sourceRect={opened.rect}
          showShotOn={showShotOn}
          direction={opened.direction}
          onNavigate={(next) =>
            setOpened((current) =>
              current === null
                ? null
                : {
                    index: next,
                    rect: null,
                    direction: next >= current.index ? 1 : -1,
                  },
            )
          }
          onClose={close}
        />
      ) : null}
    </>
  );
}

/**
 * 相册页的三道门槛：禁右键、拦 F12 与查看源代码、页面上不放任何下载入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这是**门槛**，不是安全边界 —— 写在前面，免得后面的人高估它
 * ══════════════════════════════════════════════════════════════════════════
 * 它拦得住的是**顺手拿图**：右键「图片另存为」、拖拽到桌面、F12 里翻一眼。
 * 它拦不住的是任何一个打定主意的人：
 *
 *   - 浏览器菜单 → 更多工具 → 开发者工具（不经键盘）；
 *   - 查看网页源代码 → 那上面根本没有图片地址（我们的 DOM 由 JS 渲染）；
 *   - **直接请求 `/uploads/<key>`** —— 路径就在 RSC 载荷与网络面板里，curl 一下就拿到；
 *   - 截图、录屏（**没有任何方案能防这两样**）。
 *
 * ⚠️ 而且蝴蝶锁的 proxy 特意**不拦 `/uploads/**`**（那是为了让已上传的图在锁定期间
 * 仍然可访问）—— 所以别把「解锁之后才看得到」当成一层保护。
 *
 * ── 站主的口径 ──────────────────────────────────────────────────────────
 * 2026-09-12 原话：「原图保护以后会有 S3/R2 私有读写加到文件管理那里，**这里就禁止
 * 右键、不渲染入口和拦截 F12 就行**」。也就是说他知道这是门槛，真保护在存储那一层。
 *
 * ── 为什么只在相册页装 ──────────────────────────────────────────────────
 * 不装到全站：文章正文里的复制粘贴、代码块选中都是正常操作，一起拦掉会让人以为
 * 站点坏了。这一页的语境是「看图」，那里的右键本来就只有一个用途。
 */
function useGalleryGuard() {
  React.useEffect(() => {
    const blockContextMenu = (event: MouseEvent) => event.preventDefault();

    const blockKeys = (event: KeyboardEvent) => {
      // F12。注意它不需要任何修饰键，所以这一条与下面几条分开写。
      if (event.key === "F12") {
        event.preventDefault();
        return;
      }

      const withModifier = event.ctrlKey || event.metaKey;

      // Ctrl/Cmd + Shift + I / J / C —— 开发者工具与控制台。
      if (
        withModifier &&
        event.shiftKey &&
        ["I", "J", "C"].includes(event.key.toUpperCase())
      ) {
        event.preventDefault();
        return;
      }

      // Ctrl/Cmd + U —— 查看源代码。
      if (withModifier && event.key.toLowerCase() === "u") {
        event.preventDefault();
      }
    };

    /*
      键盘那条用**捕获阶段**（第三个参数 `true`）：相册页自己也监听 keydown
      （光箱的方向键与 Esc），而冒泡阶段上谁先注册谁先跑 —— 捕获阶段能保证
      这一道闸在看图逻辑之前生效。
    */
    document.addEventListener("contextmenu", blockContextMenu);
    document.addEventListener("keydown", blockKeys, true);

    return () => {
      document.removeEventListener("contextmenu", blockContextMenu);
      document.removeEventListener("keydown", blockKeys, true);
    };
  }, []);
}
