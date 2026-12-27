"use client";

import * as React from "react";

/**
 * 文章页的访客水印。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  关于「能不能被隐藏」—— 必须说清楚的事
 * ══════════════════════════════════════════════════════════════════════════
 * **客户端水印无法做到不可移除。** 只要文章以 HTML 送到浏览器，水印就必然存在于访客能
 * 触及的 DOM 里：删节点、写一条 CSS、跑一段脚本，都能让它消失。这是浏览器模型决定的，
 * 不是实现质量的问题。
 *
 * 所以这里的做法是**提高成本**，而不是消除可能：
 *
 *   1. 水印是 canvas 画出来的**背景图**，DOM 里没有可删的文字节点。
 *   2. 拆成多层，删掉一层还有两层；层数变了会被 `MutationObserver` 发现并重建。
 *   3. 类名每次挂载随机生成，写不出「一条 CSS 覆盖所有页面」的通用规则。
 *   4. 禁止选中与指针事件，右键菜单里也没有「删除元素」之外更省事的路径。
 *
 * 这套下来，随手按 F12 删一下是删不掉的（得改 JS 或者写屏蔽脚本）。但**有决心的访客
 * 一定能绕过** —— 想要真正不可绕过，只有服务端把水印烧进图片或 PDF，而文章是 HTML，
 * 没有这条路。
 *
 * ── 另外一件事：IP 是个人数据 ───────────────────────────────────────────
 * 水印上的 IP 取自请求头，**在反向代理后面它是可伪造的**（`x-forwarded-for` 由客户端
 * 提供的前缀优先），所以它未必是真 IP。它是给「顺手转发的人」一点心理成本，不是取证
 * 手段，也不该被当成取证手段使用。
 */

/** 水印层数。删掉一层还有别的；层数不足会被下面的 observer 重建。 */
const LAYERS = 3;

/** 单个平铺块的大小（CSS 像素）。 */
const TILE_WIDTH = 320;
const TILE_HEIGHT = 160;

/**
 * 把一行字画成可平铺的贴图。
 *
 * 用 canvas 而不是 DOM 文字：DOM 文字是**一个节点**，选中整片删掉就没了；背景图上没有
 * 任何可选择、可删除的东西，只能整层去掉 —— 而层不止一层。
 *
 * 颜色取中性灰的半透明值（深色浅色主题下都看得见，又都不会盖住正文）。
 */
function buildTile(text: string): string {
  const canvas = document.createElement("canvas");
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = TILE_WIDTH * ratio;
  canvas.height = TILE_HEIGHT * ratio;

  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.scale(ratio, ratio);
  ctx.font =
    "13px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillStyle = "rgba(128, 128, 128, 0.13)";

  // 斜着画，与正文的水平行形成区分，读起来不会被误当成内容。
  ctx.rotate((-20 * Math.PI) / 180);

  // 画两行错开，平铺之后密度更均匀 —— 只画一行的话，块与块之间会出现明显的空白带。
  ctx.fillText(text, 8, 60);
  ctx.fillText(text, -140, 130);

  return canvas.toDataURL("image/png");
}

export function ArticleWatermark({ text }: { text: string }) {
  const hostRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host || text.trim() === "") return;

    const tile = buildTile(text);

    /*
      类名随机。

      固定的类名意味着一行 `display: none` 就能全站屏蔽掉水印 —— 而随机类名让这件事
      变成「每次访问都要重新看一眼 DOM」，成本就从「记一个规则」变成了「每次都动手」。
    */
    const classNames = Array.from(
      { length: LAYERS },
      () => `wm-${Math.random().toString(36).slice(2, 10)}`,
    );

    /**
     * 把几层水印重新建出来。
     *
     * 直接操作 DOM 而不是走 JSX：这一块的存在意义就是「被删了要能自己回来」，而 React
     * 的调和不会因为我们从外面删了一个节点就把它加回去。交给 effect 全权管理，React
     * 只提供一个空的宿主元素。
     */
    const build = () => {
      host.replaceChildren();

      for (let index = 0; index < LAYERS; index += 1) {
        const layer = document.createElement("div");
        layer.className = classNames[index] ?? "";

        Object.assign(layer.style, {
          position: "absolute",
          inset: "0",
          backgroundImage: `url("${tile}")`,
          backgroundRepeat: "repeat",
          // 每层错开一点，平铺的规律性被打散，看起来更像一层织物而不是一张网格。
          backgroundPosition: `${index * 41}px ${index * 67}px`,
          opacity: index === 0 ? "1" : "0.85",
          pointerEvents: "none",
        });

        host.appendChild(layer);
      }
    };

    build();

    /*
      盯着自己这一层。

      只要子元素少于应有的层数就整个重建 —— 比记住「哪一层被删了」简单，也顺带处理了
      「一次性全删」和「逐层删」两种做法。重建不判断是谁删的，也不尝试阻止：能做的只是
      让它回来。
    */
    const observer = new MutationObserver(() => {
      if (host.childElementCount < LAYERS) build();
    });

    observer.observe(host, { childList: true });

    return () => {
      observer.disconnect();
      host.replaceChildren();
    };
  }, [text]);

  return (
    <div
      ref={hostRef}
      aria-hidden
      /*
        盖住视口，但不吃任何事件、也不参与选中。

        `z-[5]`：在正文之上、页头（`z-40`）与弹窗之下 —— 水印不该挡住任何可点的东西，
        也不该盖住导航。
      */
      className="pointer-events-none fixed inset-0 z-[5] select-none overflow-hidden"
    />
  );
}
