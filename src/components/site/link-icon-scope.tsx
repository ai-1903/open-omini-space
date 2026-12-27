"use client";

import * as React from "react";

/**
 * 「这一段正文里的外链要带图标」的作用域。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  与链接卡片那一层是同一套做法，同一个理由
 * ══════════════════════════════════════════════════════════════════════════
 * 用它的组件**不需要知道图标这件事** —— 把正文包进这一层就够了。渲染正文的
 * 组件不 import 图标、不判断哪个链接该带图标、不发请求。那些全在这里。
 *
 * 而判据落在 **DOM** 上而不是数据上，理由是：
 * 正文有两种来源（文章与随笔是 Lexical 文档，瞬息是 Markdown 文本），在数据层
 * 提取就要写两套，而两套必然漂移 —— 其中一套支持某种写法、另一套不支持，症状是
 * 「同样的写法在文章里有图标，在瞬息里没有」。渲染完之后两者都是 DOM。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 图标直接用目标站点自己的 `/favicon.ico`，不经过第三方
 * ══════════════════════════════════════════════════════════════════════════
 * 有几条路可选，这里选的是最省事也最少牵扯的一条：
 *
 *   ✗ 让服务端去抓一次目标站点的 HTML、解析 `<link rel=icon>` —— 那是链接卡片
 *     在做的事，每一条外链一个往返。一篇文章里有二十条外链就是二十次抓取，
 *     而图标只是**装饰**，不值这个代价。
 *   ✗ 走第三方的 favicon 服务 —— 把读者访问了哪些站点告诉一个无关的第三方。
 *   ✓ 浏览器直接取 `https://目标站/favicon.ico` —— 零服务端负载、不经手第三方。
 *
 * 代价要说清楚：无 `/favicon.ico` 的站点拿不到站点图标（很多站点把图标放在
 * 别的路径并只在 HTML 里声明）。此时插入一枚曲别针，尺寸与位置不变，不留破图。
 * 所以降级结果是「曲别针」，不是「一个坏掉的图标」。
 *
 * 📌 站内链接**不加图标** —— 那是同一个站，图标是站点自己的，加在每一处站内
 * 链接前面只会变成噪音。
 */

/*
  ⚠️ 选择器只写 `a[href]`，不写任何 `[data-...]` 前缀。

  这一层**自己就是作用域** —— 扫描是从它的根元素往下走的，所以「只处理这一段
  正文里的链接」已经由 DOM 结构保证了。再要求一个标记属性的话，就变成「谁用了
  这一层，还得记得在自己的容器上写一个标记」—— 而漏写的表现是「图标从来不出现」，
  与「这一层根本没接上」分不开。
*/
const LINK_SELECTOR = "a[href]:not(.link-card-shell)";

/*
  注意：选择器末尾的 `:not(.link-card-shell)` 必须保留。

  链接卡片的整体即为一条 `<a>`。若不排除，本层会把 favicon 插到卡片外壳的开头，即
  卡片最左上角，而卡片内部第一行本已有一个站点图标，同一张卡片上于是出现两个图标，
  多出的一个还落在错误的位置上。

  采用类名而不判结构（例如「内部是否含 img」）：卡片取不到 og:image 或封面时内部
  一张图都没有，结构判据在该情形下失效，而类名始终成立。
*/

/** 挂上去的图片元素上的标记，用来避免重复处理。 */
const MARKER = "data-link-icon";

/** 中转页的路径，与 lib/outbound-link.ts 的 transitHrefFor 共用同一个取值。 */
const TRANSIT_PATH = "/leaving";

/** 曲别针路径，取自 Lucide 的 paperclip 图标。 */
const PAPERCLIP_PATH =
  "m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551";

/** 写入元素、供下一轮扫描比对的真实目标。broken 目标写空串。 */
const TARGET_ATTR = "data-link-icon-for";

const SVG_NS = "http://www.w3.org/2000/svg";

/** 扫描之外还要看 href：外链检测开关的状态决定渲染出来的是目标地址还是中转地址。 */
const OBSERVE_OPTIONS: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["href"],
};

/*
  取一个链接真正指向的站外地址。

  正文里的外链会先经过 OutboundAnchor。外链检测打开时，渲染结果里的 href 是站内
  中转地址 /leaving?to=<目标>，不是目标本身。只按 href 的协议判断，会把每一条外链
  都当成站内链接，图标因此一条都不出现。

  null 表示站内链接或非 http(s) 地址，不插入图标。
  "broken" 表示形似外链但地址无法使用，调用方插入回退图标。
*/
function externalTargetOf(anchor: HTMLAnchorElement): URL | null | "broken" {
  const raw = anchor.getAttribute("href") ?? "";

  if (raw === "") return null;

  let rendered: URL;

  try {
    rendered = new URL(raw, window.location.origin);
  } catch {
    return /^https?:\/\//i.test(raw) ? "broken" : null;
  }

  if (rendered.origin === window.location.origin) {
    if (rendered.pathname !== TRANSIT_PATH) return null;

    const to = rendered.searchParams.get("to") ?? "";

    try {
      const target = new URL(to);

      if (target.protocol !== "http:" && target.protocol !== "https:") {
        return "broken";
      }

      if (target.origin === window.location.origin) return null;

      return target;
    } catch {
      return "broken";
    }
  }

  if (rendered.protocol !== "http:" && rendered.protocol !== "https:") {
    return null;
  }

  return rendered;
}

/** 扫描比对用的目标键。null 表示该链接不该有图标。 */
function targetKeyOf(target: URL | null | "broken"): string | null {
  if (target === null) return null;

  return target === "broken" ? "" : target.href;
}

/** 取不到图标时插入的曲别针。 */
function createFallback(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");

  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "link-favicon link-favicon-fallback");

  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", PAPERCLIP_PATH);
  svg.appendChild(path);

  return svg;
}

export function LinkIconScope({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const rootRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const root = rootRef.current;

    if (!root) return;

    /** 已经挂上去的那些，卸载时要摘掉。 */
    const added: Array<HTMLImageElement | SVGSVGElement> = [];

    /*
      ══════════════════════════════════════════════════════════════════════
      ⚠️ 这里是整个组件最要命的一处：**扫描会改 DOM，而观察者盯着的正是 DOM**
      ══════════════════════════════════════════════════════════════════════
      第一版写成了「每次扫描先全量删掉上一批、再全量插回去」，而观察者看的是
      `childList` —— 于是：

        插入图片 -> 触发观察者 -> 再扫描 -> 删掉所有图片 -> 触发观察者 -> 再扫描 …

      一个**自我维持的环**。有 N 条外链时，每一轮产生 2N 次变更、又引发下一轮，
      浏览器 CPU 直接打满，页面无响应、连刷新都完不成。

      📌 同一个文件的注释里其实写过这个坑（「观察 attributes 会自己触发自己」），
      而我只防了 attributes，没意识到**插入元素本身就是 childList 变更**。

      ── 两道防线 ──────────────────────────────────────────────────────────
      ① 扫描期间**断开观察者**。这从根上切断重入 —— 我们自己写的那几次 DOM
         变更不会再被自己听见。
      ② 只在**真有变化**时才动 DOM。第一版那种「无条件删了重插」即使不断开观察者
         也会一直产生变更；现在只有「新出现的链接」和「已经不在页面上的图标」才
         会被碰。没有新东西时，一次扫描一个字节都不改，环自然停下来。
    */
    const scan = () => {
      // ① 先把自己摘掉，扫完再接回去。
      observer.disconnect();

      try {
        // a. 清掉已经不成立的图标：链接被移出正文了，或者目标地址变了。
        for (let i = added.length - 1; i >= 0; i -= 1) {
          const element = added[i];
          const anchor = element?.parentElement;

          if (element === undefined) continue;

          const target =
            anchor instanceof HTMLAnchorElement ? externalTargetOf(anchor) : null;
          const wanted = targetKeyOf(target);

          if (
            !(anchor instanceof HTMLAnchorElement) ||
            !anchor.isConnected ||
            wanted === null ||
            element.getAttribute(TARGET_ATTR) !== wanted
          ) {
            element.remove();
            added.splice(i, 1);

            if (anchor instanceof HTMLAnchorElement) {
              anchor.removeAttribute(MARKER);
            }
          }
        }

        // ②-b 给还没有图标的那些补上。已经有的一律不碰。
        for (const anchor of root.querySelectorAll(LINK_SELECTOR)) {
          if (!(anchor instanceof HTMLAnchorElement)) continue;
          if (anchor.hasAttribute(MARKER)) continue;

          const target = externalTargetOf(anchor);
          const key = targetKeyOf(target);

          if (key === null) continue;

          anchor.setAttribute(MARKER, "");

          if (target === null || target === "broken") {
            const fallback = createFallback();

            fallback.setAttribute(TARGET_ATTR, key);
            anchor.insertBefore(fallback, anchor.firstChild);
            added.push(fallback);
            continue;
          }

          const image = document.createElement("img");

          image.alt = "";
          image.loading = "lazy";
          // 装饰性的图，读屏软件不该读；alt="" 已表达无意，aria-hidden 再加一道。
          image.setAttribute("aria-hidden", "true");
          image.className = "link-favicon";
          image.setAttribute(TARGET_ATTR, key);
          // 取回之前保持透明，避免失败时闪一下破图；1em 的尺寸始终占位。
          image.style.opacity = "0";

          const swap = () => {
            if (!image.isConnected) return;

            const fallback = createFallback();

            fallback.setAttribute(TARGET_ATTR, key);
            image.replaceWith(fallback);

            const at = added.indexOf(image);

            if (at !== -1) added.splice(at, 1, fallback);
          };

          const settle = () => {
            if (image.naturalWidth <= 1 || image.naturalHeight <= 1) {
              swap();
              return;
            }

            image.style.opacity = "1";
          };

          image.addEventListener("load", settle);
          image.addEventListener("error", swap);
          image.src = `${target.origin}/favicon.ico`;

          anchor.insertBefore(image, anchor.firstChild);
          added.push(image);

          // 缓存命中时 load 可能早于监听器登记，补一次同步判断。
          if (image.complete) settle();
        }
      } finally {
        // 接回去。放在 finally 里：中途抛了也要恢复观察，否则之后内容变了没人管。
        observer.observe(root, OBSERVE_OPTIONS);
      }
    };

    /*
      观察者看 `childList` 与 `href` 属性。

      `attributes` 不能全看：本层会改锚点上的 MARKER，看了会反复触发扫描。
      把属性过滤成 href 之后不存在自触发 —— 本层不改任何链接的 href。
      正文重渲染时，href 可能在中转地址与原地址之间变化，需要重算图标。
    */
    const observer = new MutationObserver(scan);
    observer.observe(root, OBSERVE_OPTIONS);

    const frame = window.requestAnimationFrame(scan);

    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);

      for (const image of added) image.remove();
    };
  }, []);

  return (
    <div ref={rootRef} className={className}>
      {children}
    </div>
  );
}
