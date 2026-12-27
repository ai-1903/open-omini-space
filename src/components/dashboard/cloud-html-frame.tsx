"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 云端下发的一段 HTML（可以自带 CSS）的渲染壳。
 *
 *  为什么是 iframe + srcDoc，而不是 dangerouslySetInnerHTML
 * 这段内容来自另一台服务器（activate 的云控），不是本站的代码。把它插进本站的
 * DOM，它就继承了本站的源：里面一个 `<style>` 能改掉整个后台的排版，一个
 * `<form action>` 能带着站长的会话打本站的接口。站内 Markdown 那条路之所以敢直接
 * 渲染，是因为它先过白名单；这里是「一整段 HTML」，没有可白名单的东西。
 *
 * iframe 是浏览器层的隔离：那份文档另有自己的源，CSS 与表单都留在框里，出不来。
 *
 * ── sandbox 的口径 ────────────────────────────────────────────────────────
 * 给三项：`allow-same-origin`、`allow-popups`、`allow-popups-to-escape-sandbox`，
 * 绝不给 `allow-scripts`：
 *
 *   · 没有 `allow-scripts` → 文档里的 `<script>`、`onclick=`、`javascript:` 一律不
 *     执行。这是本组件唯一真正的安全前提，别为了「让内容自适应高度」把这一项加上。
 *   · 有 `allow-same-origin` → 父页面才读得到 `contentDocument`，两件事靠它：
 *     跟随主题（改框里 `<html>` 的类名）与量内容高度。这一对之所以安全，正是因为
 *     缺了脚本那一半 —— 「同源 + 脚本」才是能跳出 sandbox 的组合。
 *   · 另两项合起来只放开一个动作：框里的链接（以及声明了新窗口的表单）由用户点中
 *     之后，浏览器另开一个新标签页把目标地址打开。放开之前，点链接只在框内换页；
 *     放开之后有了出口。差别仅此一处 —— 内容本身依旧不能主动开窗，开窗属于脚本
 *     能力，而脚本一项未给。
 *
 *   `allow-popups-to-escape-sandbox` 的含义是新窗口不再继承本框的 sandbox：落到
 *   新标签页的是一份正常页面，由浏览器按普通站点对待。于是三者的边界写清楚：
 *   能开新窗口，不能执行脚本，不能导航父页。落点地址写在框里的 HTML 中，投放方
 *   必须把链接限定为本产品的页面（更新说明、帮助文档一类），不能指向任意第三方
 *   地址；父页面一侧不受影响 —— 导航顶层一项仍然关着，框里改不掉父页面地址，
 *   也执行不了任何脚本。
 *
 *   · 其余令牌全关：不能导航顶层、不能提交表单、不能下载。
 *
 * 用 `srcdoc` 而不是 `src`：内容在服务端就取好了，不必让浏览器再打一次远端请求，
 * 也就不会「内容还没到，先闪一个白框」。
 *
 *  深色不刷新、也不闪白
 * 文档只在内容变化时重建（`srcDoc` 由 `useMemo` 固定）。切主题不重建文档，只改
 * 框里 `<html>` 的类名 —— 与本站自己是同一套约定（`next-themes` 的
 * `attribute="class"`，深色是 `.dark`）。重建文档会白闪一下，那正是这里要避开的。
 *
 * 判据直接读 `<html>` 上的类，而不是问 `useTheme()`：那个 hook 在挂载之后才解出
 * `resolvedTheme`，用它的第一帧永远是浅色 —— 深色主题下恰好就是那一下白闪。
 *
 * 另外两处兜住「白」：
 *
 *   1. 基础样式是 `<head>` 里的第一段，浏览器首帧按它画；
 *   2. `<iframe>` 元素自身带 `color-scheme`，文档还没解析出来时它的默认底色就已经
 *      是深色；
 *   3. 基础样式里 `html, body` 的背景取系统色 `Canvas`，随 `color-scheme` 自动取深浅
 *      两个值 —— 不写死一份浅色再写一份深色（那样迟早有一处漏掉）。
 *
 * 内容自带颜色时以内容为准：此处只给「底色、字色、行高、字族、媒体自适应宽度」
 * 只给上述底线，不覆盖具体选择器。
 */

/** 高度上限。云控是一段说明，不是一页 —— 超过该高度就在框内滚。 */
const MAX_HEIGHT = 480;

/**
 * 量不到高度时用的高度。
 *
 * 宁可给一个可能偏矮/偏高的固定值，也不给 0：0 高等于「站长那边发了内容，
 * 这一侧什么都没显示」，而且看不出来是坏了。有滚动条至少还看得到。
 */
const FALLBACK_HEIGHT = 240;

/**
 * sandbox 令牌。只此三项，理由见文件头。
 *
 * 写成常量而不是内联字面量：这一段是组件唯一的安全前提，改它的人应当看到旁边那段
 * 说明 —— 内联在 JSX 里时，diff 里只是一行字符串。
 *
 * 后两项成对出现才有用：只给 `allow-popups` 时，新窗口仍然带着 sandbox，里面照样
 * 开不了脚本；加上 `allow-popups-to-escape-sandbox` 才是「新标签页按正常页面打开」。
 * 两项都不改变「框里未开 `allow-scripts`」的判定 —— 不要为了「让链接能开」而连带
 * 补上脚本一项。
 */
const SANDBOX_TOKENS = [
  "allow-same-origin",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
].join(" ");

/**
 * 注入文档的基础样式。
 *
 * 一条外部资源都不引：这张表要在内容自己的 CSS 之前生效，而一个 `<link>` 会让
 * 首帧等到网络回来。
 *
 * 颜色用系统色（`Canvas` / `CanvasText` / `LinkText`）：它们由 `color-scheme` 决定
 * 深浅，于是「跟随主题」只需要在根上翻一个 `color-scheme`，不必把本站的两套令牌
 * 抄一遍。
 *
 * `prefers-color-scheme` 那两条是给「父页面还没把类名写进来」的那一瞬间兜底的：
 * 那时 `:root` 上没有 `.dark` / `.light`，只能听系统的。
 */
const BASE_STYLES = `
:root {
  color-scheme: light dark;
}
:root.light { color-scheme: light; }
:root.dark { color-scheme: dark; }
@media (prefers-color-scheme: light) {
  :root:not(.dark) { color-scheme: light; }
}
@media (prefers-color-scheme: dark) {
  :root:not(.light) { color-scheme: dark; }
}
html, body {
  margin: 0;
  padding: 0;
  background: Canvas;
  color: CanvasText;
}
body {
  font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC",
    "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 14px;
  line-height: 1.65;
  overflow-wrap: break-word;
}
img, video, canvas, svg, iframe { max-width: 100%; height: auto; }
a { color: LinkText; text-underline-offset: 2px; }
pre, code, kbd, samp {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.95em;
}
pre { overflow-x: auto; }
table { max-width: 100%; }
:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
`;

/**
 * 拼出 `srcDoc`。
 *
 * 不套 `<body>`。 内容是「一整段 HTML」，可能自带 `<style>`：浏览器在
 * 「head 之后」遇到 `<style>` 会把它并回 head，遇到文本才补出 body。套一层 body 的
 * 话，自带 `<style>` 的那份照样能用，但自带整篇 `<html>` 的那份会被嵌进 body 里，
 * 解析结果更难预测。不套反而两种写法都落得下来。
 */
function buildSrcDoc(html: string): string {
  return [
    "<!DOCTYPE html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>${BASE_STYLES}</style>`,
    "</head>",
    html,
    "</html>",
  ].join("");
}

/**
 * 把量到的高度收进 [0, MAX_HEIGHT]。
 *
 * `null` 只表示「不是一个可用的数」。量出的真的就是 0（内容里只有一段 `<style>`、
 * 没有能显示的盒子）时如实返回 0 —— 那与「量不到」是两件事，不该都撑成兜底高度。
 */
function clampHeight(measured: number): number | null {
  if (!Number.isFinite(measured)) return null;

  return Math.min(MAX_HEIGHT, Math.max(0, Math.ceil(measured)));
}

/** 本站当前真正显示着的深浅。判据与 `globals.css` 的 `@custom-variant dark` 同一条。 */
function currentScheme(): "light" | "dark" {
  return document.documentElement.classList.contains("dark")
    ? "dark"
    : "light";
}

export function CloudHtmlFrame({
  html,
  title,
  className,
}: {
  /** 云端下发的 HTML。空串 / 空白 / null 一律不渲染 —— 不给空内容留一个空框。 */
  html: string | null | undefined;
  /** 读屏软件用来描述该区域的话。 */
  title: string;
  className?: string;
}) {
  const frameRef = React.useRef<HTMLIFrameElement | null>(null);
  const observerRef = React.useRef<ResizeObserver | null>(null);

  /*
    `null` = 还没量到。量到之前按 0 高画（不可见），量到之后一次跳到实际高度 ——
    不会出现「先撑到上限再缩回来」那种抖动。
  */
  const [height, setHeight] = React.useState<number | null>(null);
  const [scheme, setScheme] = React.useState<"light" | "dark">("light");

  const content = (html ?? "").trim();

  const srcDoc = React.useMemo(
    () => (content === "" ? "" : buildSrcDoc(content)),
    [content],
  );

  /** 把当前深浅写进框里的 `<html>`。不重建文档，因此不闪。 */
  const applyTheme = React.useCallback(() => {
    const next = currentScheme();

    setScheme(next);

    const root = frameRef.current?.contentDocument?.documentElement;

    if (!root) return;

    /*
      逐个增删，不整份替换 `className`：内容自己可能给 `<html>` 挂了类
      （`<html class="theme-x">`），整份替换会把它抹掉，而那种错在界面上只表现为
      「样式忽然不对」。
    */
    root.classList.toggle("dark", next === "dark");
    root.classList.toggle("light", next === "light");
  }, []);

  const measure = React.useCallback(() => {
    const root = frameRef.current?.contentDocument?.documentElement;

    if (!root) {
      setHeight((current) => current ?? FALLBACK_HEIGHT);
      return;
    }

    const next = clampHeight(root.scrollHeight);

    if (next === null) {
      setHeight((current) => current ?? FALLBACK_HEIGHT);
      return;
    }

    setHeight((current) => (current === next ? current : next));
  }, []);

  /*
    文档解析完之后：上主题、量高度、然后盯住后续变化。

    盯的是 `documentElement` 与 `body` 两个盒子 —— 图片解码完成、字体替换、窗口变窄
    导致折行，都会让其中一个变大或变小。只量一次的话，最常见的现象是「图片加载完
    之后下面被裁掉一截」。
  */
  const handleLoad = React.useCallback(() => {
    const doc = frameRef.current?.contentDocument;

    applyTheme();

    if (!doc) {
      setHeight((current) => current ?? FALLBACK_HEIGHT);
      return;
    }

    measure();

    observerRef.current?.disconnect();

    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      measure();
    });

    observer.observe(doc.documentElement);

    if (doc.body) observer.observe(doc.body);

    observerRef.current = observer;
  }, [applyTheme, measure]);

  /*
    主题切换：只改类名，不重建文档。盯 `<html>` 上的属性，与换主题的那一侧对齐。

    这里不在挂载时调一次 `applyTheme()`：那是一次「在 effect 里直接改状态」，
    会让首帧多一次重渲染；而首帧本来也不需要 —— 挂载时框高是 0（不可见），真正要
    上主题的时刻是 `onLoad`（文档解析完、框里那个 `<html>` 才存在）。
    系统深浅在「还没写类名」的那一瞬间由注入的 `prefers-color-scheme` 兜住。
  */
  React.useEffect(() => {
    const target = document.documentElement;

    if (typeof MutationObserver === "undefined") return;

    const observer = new MutationObserver(() => {
      applyTheme();
    });

    observer.observe(target, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"],
    });

    return () => {
      observer.disconnect();
    };
  }, [applyTheme]);

  React.useEffect(
    () => () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    },
    [],
  );

  if (srcDoc === "") return null;

  return (
    <iframe
      ref={frameRef}
      title={title}
      srcDoc={srcDoc}
      sandbox={SANDBOX_TOKENS}
      /*
        刻意不加 `loading="lazy"`：`srcdoc` 不发起网络请求，懒加载没有收益；
        而框在量到高度之前是 0 高，被判定成「离视口还远」时那次 load 会被推迟 ——
        症状正好是「那一块一直不出现」。
      */
      referrerPolicy="no-referrer"
      onLoad={handleLoad}
      /*
        `colorScheme` 是给「文档还没画出来」那几帧兜底的：框的默认底色跟着它，深色
        主题下不会先闪一块白。高度量到之前是 0，避免先按上限画出来。
      */
      style={{ colorScheme: scheme, height: height ?? 0 }}
      className={cn(
        "block w-full max-w-full border-0 bg-transparent",
        height === null ? "invisible" : null,
        className,
      )}
    />
  );
}
