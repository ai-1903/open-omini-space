import { CONTENT_EDITOR_THEME as THEME } from "@/components/editor/editor-theme";

/**
 * 主题类：按节点从 `CONTENT_EDITOR_THEME` 取类名，交给树渲染挂上去。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么必须有这一层
 * ══════════════════════════════════════════════════════════════════════════
 * 正文的排版**不在 `styles/content.css` 里**，它在主题表里 —— `paragraph`、
 * `heading`、`list`、`quote`、`code` 那些值就是一串 Tailwind 类。
 *
 * 编辑器由 `LexicalComposer` 的 `theme` 逐节点挂上去；而前台走的是自己的树遍历
 * （`core.tsx`），**遍历器不挂，那些类就一个都不生效**。
 *
 * 2026-09-19 的「前台全乱」就是这么来的：0.20.6-rc.1 换上树渲染之后，每一个结构性
 * 节点（`h1` / `p` / `li` / `ul` / `td` / `code`）都不带类。而它们的类串在产物 CSS
 * 里**一条不少**，只是没有元素引用 —— 所以症状是「全都没样式」而不是「构建出错」。
 *
 * ── 判据从哪来 ────────────────────────────────────────────────────────────
 * 下面每一条都对着 Lexical 自己的 `createDOM` 抄的，不是照主题表猜的：
 *
 *   `@lexical/rich-text`   heading（`theme.heading[tag]`）、quote
 *   `@lexical/list`        ul / ol / li —— 含嵌套与任务清单那两条分支
 *   `@lexical/code-core`   code（挂在 `<code>` 上）、codeHighlight
 *   `@lexical/table`       table / tableCell / tableCellHeader
 *   `lexical/nodes`        paragraph、text（按 format 位）
 *
 * ⚠️ **改这里之前先去那几个文件核对一遍。** 容易错的不是类串，是**规则**：谁加、
 * 加几条、什么条件下加。写错了不报错，只是长得不一样。
 */

/** 主题值可以是字符串或字符串数组（Lexical 两种都收）。取不到就是 `undefined`。 */
function join(value: unknown): string | undefined {
  if (typeof value === "string") return value === "" ? undefined : value;

  if (Array.isArray(value)) {
    const joined = value.filter((item): item is string => typeof item === "string").join(" ");

    return joined === "" ? undefined : joined;
  }

  return undefined;
}

/**
 * 拼若干段类名，丢掉空的。
 *
 * ⚠️ 返回 `undefined` 而不是空串 —— 空串会让 React 渲染出 `class=""`，在抓下来的
 * HTML 里和「有类但都是空的」分不开，而探针正是靠抓 HTML 判断的。
 */
function classes(...parts: (string | undefined)[]): string | undefined {
  const joined = parts.filter((part): part is string => part !== undefined && part !== "").join(" ");

  return joined === "" ? undefined : joined;
}

/**
 * 行内格式位 → 主题键。
 *
 * ⚠️ **顺序是 Lexical 的，不是我的。** `setTextThemeClassNames` 按
 * `TEXT_TYPE_TO_FORMAT` 的键序往 DOM 上追加类，这里照抄，好让前后台抓下来的
 * `class` 串**逐字相同** —— 顺序不同时肉眼看不出来，但探针比对会一直是红的。
 *
 * `capitalize` / `lowercase` / `uppercase` 三个位主题表里没有值，故不列。
 */
const TEXT_MARKS = [
  ["bold", 1],
  ["code", 16],
  ["highlight", 128],
  ["italic", 2],
  ["strikethrough", 4],
  ["subscript", 64],
  ["superscript", 32],
  ["underline", 8],
] as const;

export const themeClass = {
  paragraph: () => join(THEME.paragraph),

  heading: (tag: string) => join(THEME.heading?.[tag as "h1"]),

  quote: () => join(THEME.quote),

  link: () => join(THEME.link),

  hr: () => join(THEME.hr),

  code: () => join(THEME.code),

  /** 代码块里的一个 token。认不出的类型取不到值，那是对的。 */
  codeHighlight: (token: string) => join(THEME.codeHighlight?.[token]),

  table: () => join(THEME.table),

  tableRow: () => join(THEME.tableRow),

  tableCell: (header: boolean) => join(header ? THEME.tableCellHeader : THEME.tableCell),

  /** `ul` / `ol`；`check` 是任务清单，主题里另有一条 `checklist`。 */
  list: (tag: "ul" | "ol", check: boolean) =>
    classes(join(THEME.list?.[tag]), check ? join(THEME.list?.checklist) : undefined),

  /**
   * 列表项。三种情形是**叠加**的，缺一条就看得出来：
   *
   *   `listitem`       所有 `li` 都加（缩进）
   *   `nested.listitem` `li` 自己含一张子列表时加 —— 去掉它自己的标记，
   *                     否则父项前面会多出一个点，而子列表又自己带一套
   *   `listitemChecked` / `listitemUnchecked`
   *                     父级是任务清单时按勾选状态**二选一**
   */
  listItem: ({ nested, check, checked }: { nested: boolean; check: boolean; checked: boolean | null }) =>
    classes(
      join(THEME.list?.listitem),
      check ? join(checked ? THEME.list?.listitemChecked : THEME.list?.listitemUnchecked) : undefined,
      nested ? join(THEME.list?.nested?.listitem) : undefined,
    ),

  /** 一个文本节点的全部行内格式，拼成一条串。 */
  text: (format: number) =>
    classes(
      ...TEXT_MARKS.filter(([, bit]) => (format & bit) !== 0).map(([mark]) => join(THEME.text?.[mark])),
    ),
};

/*
  ⚠️ **这里没有「按节点类型名取主题」那一条，是故意的。**

  Lexical 并不在渲染时通用地查 `theme[node.getType()]` —— 每个节点在自己重写的
  `createDOM` 里取自己那一项（见 `LexicalReconciler` 里那句 `$createDOM(node, editor)`，
  它只转发给节点，不做任何主题查找）。

  于是主题表里那几个自定义节点的条目 —— `spoiler`、`katex-inline`、`katex-block`、
  `link-card`、`gallery`、`details`、`mermaid` —— **编辑器根本没有应用**：

    剧透   `spoiler.ts` 把 `createDOM` 换成了一个裸 `<span data-spoiler>`，
            压根不读 `config`
    公式   `@haklex/rich-headless` 给的是 `headlessDecorator(...)`，装饰结点
    卡片   相册 / 链接卡片 / 下载卡片都是装饰结点，观感由各自的 React 渲染件自带

  所以前台也不该挂。挂了的话前台会比编辑器**多**一层边距与边框 —— 那正是这次要修的
  那类不一致，只是方向反过来。

  提示区、横幅、标签同理：它们的外观在 `content.css` 里按 `data-block` / `data-tone`
  选，与主题表无关。
*/
