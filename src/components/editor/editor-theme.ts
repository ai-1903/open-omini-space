import type { EditorThemeClasses } from "lexical";

import { CODE_HIGHLIGHT_THEME } from "@/lib/code-highlight";

/**
 * 编辑器里各类节点的样式。
 *
 * ── 为什么这些值要和 `components/markdown.tsx` 对齐 ─────────────────────
 * 后台写出来的东西必须长得像前台显示出来的东西。两边用的是同一套 Tailwind
 * 类，改动其中一处时另一处会显得不对 —— 那正是我们要的信号。若这里自成一套
 * 数值，作者在后台看到的是一个样子，访客看到的是另一个样子，而**没有任何
 * 一处代码是明显错的**，只是它们不一致。
 *
 * 节点的**结构**（哪些标签能出现）在 `lib/lexical/config.ts` 的节点集里定，
 * 这里只管它们长什么样。
 */
export const CONTENT_EDITOR_THEME: EditorThemeClasses = {
  paragraph: "my-4 text-base leading-7 text-foreground/90",

  heading: {
    h1: "mt-10 mb-4 text-3xl font-semibold tracking-tight",
    h2: "mt-9 mb-3 text-2xl font-semibold tracking-tight",
    h3: "mt-8 mb-2 text-xl font-semibold tracking-tight",
    h4: "mt-6 mb-2 text-base font-semibold",
    h5: "mt-6 mb-2 text-base font-semibold",
    h6: "mt-6 mb-2 text-sm font-semibold",
  },

  list: {
    /*
      一级列表同样保留缩进，与待办清单对齐。

      待办项的圆圈与文字由 content.css 的 [role="checkbox"] 负责
      （padding-inline-start 1.55em），待办项文字起点因此比普通列表更靠里。
      本项把无序/有序列表的左边距从 ml-5 提到 ml-7，使同一篇文章内的首层缩进
      处于同一档；否则插入两种列表后，两类列表左边缘不齐。
    */
    ul: "my-4 ml-7 list-disc space-y-1.5 text-base leading-7 text-foreground/90 marker:text-muted-foreground",
    ol: "my-4 ml-7 list-decimal space-y-1.5 text-base leading-7 text-foreground/90 marker:text-muted-foreground",
    listitem: "pl-1",
    nested: {
      listitem: "list-none",
    },
    /*
      任务列表。

      ⚠️ 更正一句此前的错话：这里原先写着「复选框由 Lexical 自己渲染成
      `<input type=checkbox>`」，**不对**。Lexical 造的是一个裸 `<li>`，只加上
      `role="checkbox"` 与 `aria-checked`；那个圈完全由 CSS 画，而它画不画得出、
      有没有宽度，直接决定**点不点得中**（点击判定按 `::before` 的宽度算）。
      实现与理由在 `styles/content.css` 的「任务清单」那一节。

      所以这里只管**文字**的样子（划掉），几何一概不碰。

      ⚠️ **不要再加 `opacity-60`。** 完成态先前是「划掉 + 压暗」，压暗那一下让绿色
      的圈和勾一起褪色，看上去像被蒙了一层。站主要的是**色板里那个 green 本来的
      样子**（2026-09-19 明确）：勾要实、要亮，只把文字划掉就够了。
    */
    listitemChecked: "line-through",
  },

  quote:
    "my-5 border-l-2 border-border pl-4 text-muted-foreground italic [&>p]:my-2",

  hr: "my-8 border-t border-border/60",

  link: "font-medium text-foreground underline decoration-foreground/30 underline-offset-4",

  text: {
    bold: "font-semibold text-foreground",
    italic: "italic",
    underline: "underline underline-offset-2",
    strikethrough: "text-muted-foreground line-through",
    /*
      内联代码。外观在 `styles/content.css` 的 `.inline-code` 里：
      背景是黑/白 12%～15% 的遮罩加饱和度滤镜，不再有描边，也不再是「死灰」底色。
      编辑器与前台共用同一个类名，两边不会各长一半。
    */
    code: "inline-code",
    subscript: "align-sub text-[0.8em]",
    superscript: "align-super text-[0.8em]",
    highlight: "rounded bg-primary/15 px-0.5",
  },

  /*
    代码块。`@lexical/code` 渲染 `<code>` 时不一定带 `language-*` 类，
    所以这里同时覆盖外层 `pre` 与内层 `code` 的观感。
  */
  code: "block overflow-x-auto rounded-xl border border-border/60 bg-muted/50 p-4 font-mono text-[13px] leading-6",
  /*
    代码块 token 类名与前台共用 globals.css 的 .hljs-* 配色。
    键为 CodeHighlightNode 的 highlightType，值为该类名自身。
  */
  codeHighlight: {
    ...CODE_HIGHLIGHT_THEME,
    atrule: "hljs-keyword",
    comment: "hljs-comment",
    keyword: "hljs-keyword",
    string: "hljs-string",
  },

  /*
    表格的**边框与底色不在这里** —— 它们按「样式变体」分叉，而 theme 值只能是
    字符串，没法按节点属性给不同的类名。那几个样式在 `styles/content.css` 里，
    按节点 DOM 上的 `data-variant` 选中。

    这里只留两种变体共用的排版（内边距、对齐）—— 它们与线条无关。
  */
  table: "my-5 w-full text-sm",
  tableRow: "",
  /*
    上下内边距压到 6px（原来是 10px）。表格是**比对的工具**，行与行挨得近才看得出来
    差异；原来那个高度让一张三行的表占掉大半屏，读它要来回扫视线。
  */
  tableCell: "px-3 py-1.5 align-top",
  tableCellHeader: "px-3 py-1.5 text-left font-medium",

  /*
    ── 自定义节点 ────────────────────────────────────────────────────────
    这几个是 `@haklex/rich-headless` 带进来的扩展节点，Markdown 里没有对应
    语法 —— 它们只能由编辑器插入。样式走的是与全站一致的那套底色 / 边框。
  */
  spoiler: "rounded bg-muted/70 px-1 transition-colors hover:bg-transparent",
  "katex-inline": "px-0.5",
  "katex-block": "my-6 overflow-x-auto text-center",
  mermaid: "my-6 overflow-x-auto rounded-xl border border-border/60 p-4",
  gallery: "my-6",
  "link-card":
    "my-6 block rounded-xl border border-border/60 p-4 transition-colors hover:bg-muted/50",
  details: "my-5 rounded-xl border border-border/60 p-4",
};
