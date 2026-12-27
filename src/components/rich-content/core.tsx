import katex from "katex";
import * as React from "react";

import { CodeBlockCopyButton } from "@/components/ui/copy-button";
import { highlightCodeToNodes } from "@/lib/code-highlight";
import { linkCardEnabledOf } from "@/lib/lexical/node-shapes";
import { linkCardUrlFor, linkCardUrlOfHref } from "@/lib/link-card";

import { themeClass } from "./theme-class";


/**
 * 把一份 Lexical state 渲染成 React 元素。**前台正文走这一条，不走 Markdown 投影。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不序列化成 HTML 字符串
 * ══════════════════════════════════════════════════════════════════════════
 * 三条，任何一条都足以否掉它：
 *
 *   一、**评论引用要指向「某一段」**（站主 2026-09-19 明确）。那要求块级节点在
 *   渲染时带稳定锚点。HTML 字符串没有节点身份，这条路从根上做不了。
 *
 *   二、**有状态的块表达不了**：剧透点击才展开、相册要灯箱、图片有适龄遮罩。
 *   序列化成字符串就得再 hydrate 一遍，等于做两遍。
 *
 *   三、**装饰节点的正文本来就在 React 里**（下载卡片、对话、相册、公式），
 *   `createDOM` 与 `exportDOM` 给不出东西 —— 这一点已实测。
 *
 * ── 为什么不直接用只读的 LexicalComposer ─────────────────────────────────
 * 实测过（2026-09-19）：`LexicalComposer` + `RichTextPlugin` 在服务端渲出来只有
 * 一个空的 `contenteditable` 壳，正文一个字都没有 —— Lexical 的 React 树是挂载
 * 之后才渲染的。而正文必须服务端出内容（SEO、RSS、页面描述）。
 *
 * 所以自己走树：拿那份 JSON 递归下去，每种类型交给一个渲染件。
 *
 * ⚠️ **`"use client"` 这条指令是必须的，而它不影响服务端出内容。**
 *
 * 少了它，这个模块会落进服务端模块图，而它 import 的那些东西里（composer context、
 * 弹层 provider）有 `createContext` —— 构建时当场报
 * `(0, i.createContext) is not a function`。
 *
 * 加上它只是划出一道**客户端边界**：客户端组件的首次渲染仍然在服务端跑，产出的
 * HTML 照样进首屏。这与「只读 LexicalComposer 在服务端出一个空壳」是两回事 ——
 * 那个空壳的原因是它的树要等**挂载之后**才渲染，而这里是一个纯函数，调一次就出
 * 内容。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 不要拍扁结构
 * ══════════════════════════════════════════════════════════════════════════
 * 每个块级节点都渲染成一个**独立元素**，并带上 `data-node-index`（它在正文里的
 * 位置路径，如 `"3.2"`）。将来评论引用就是指向这个路径，所以：
 *
 *   - 相邻段落**不合并**
 *   - 列表项要能单独寻址（锚点落在 `li` 上）
 *   - 每个块都要包一层带锚点的元素，哪怕那层看着多余
 *
 * ⚠️ **锚点用位置路径，不用 Lexical 的 node key。** node key 是运行期的东西 ——
 * `editorState.toJSON()` **不序列化它**，所以库里那份 JSON 里根本没有 key 可挂。
 * 路径（第几个孩子的第几个孩子）是那份 JSON 里唯一稳定、且能反查回原节点的东西。
 * 代价是文档一改，后面的路径会挪 —— 引用要跟着处理这件事，那是引用功能自己的题。
 */

/* -------------------------------------------------------------------------- */
/* 形状                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 序列化过的 Lexical 节点。
 *
 * ⚠️ 字段一律当**未知**处理。这份 JSON 是**存进库里的历史数据**，其中有老形状
 * （提示区与横幅的正文原先存在 `content` 字段里、语气叫 `alertType`），也有上游
 * 换过名字的字段。写死一个 interface 会让「读一份三年前的文章」变成运行期的
 * undefined 而不报错 —— 那是这个文件最该防的一类失败。
 */
export type Node = Record<string, unknown> & { type?: string; children?: Node[] };

/**
 * 装饰节点的渲染件表。调用方注入 —— 见 `renderNode` 的 `default` 那一支。
 *
 * 不在这里 import 的理由是**这一支要保持纯净**：它不碰任何客户端运行时，所以能在
 * 纯 Node 环境里跑完、能被服务端渲染、能被探针直接调用。
 */
export type Views = Record<string, (node: Node, path: string) => React.ReactNode>;

/**
 * 一个链接渲染成什么。由调用方注入，理由与 `Views` 同一条：本支要保持纯净。
 *
 * 为什么链接要留一个口子，而不是在此处写死一个 `<a>`：站外链接在前台要过外链检测
 * （`components/site/outbound-anchor.tsx`）。该处可能把地址改写成站内的中转页，
 * `rel` 也要按 `follow` / `ugc` 逐条算。而判站内需要站点设置，只有客户端拿得到，
 * 所以此事不可能长在本纯函数里。
 *
 * 默认一支只做「外链新窗口、站内原地走」，是注入缺席时最不容易出错的一档。
 */
export type Anchor = (props: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) => React.ReactNode;

const PLAIN_ANCHOR: Anchor = ({ href, className, children }) =>
  /^https?:\/\//i.test(href) ? (
    <a href={href} target="_blank" rel="noreferrer" className={className}>
      {children}
    </a>
  ) : (
    <a href={href} className={className}>
      {children}
    </a>
  );

/**
 * 渲染一路要用的两样东西：装饰节点的渲染件，以及链接渲染成什么。
 *
 * 打包成一个参数而不是各传各的：两样都要一路穿透 `renderNode` / `renderChildren` /
 * `renderListItem` 三层，分开传的话每加一样就要动一遍所有签名。
 */
type Surface = { views: Views; anchor: Anchor };

/** Lexical 的行内格式位。与 `from-markdown` 那一侧是同一组。 */
const FORMAT = {
  bold: 1,
  italic: 2,
  strikethrough: 4,
  underline: 8,
  code: 16,
  superscript: 32,
  subscript: 64,
} as const;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function nodes(value: unknown): Node[] {
  return Array.isArray(value) ? (value as Node[]) : [];
}

/** Lexical 把行内样式存在 text 节点的 `style` 上（`$patchStyleText` 写的就是它）。 */
function styleOf(node: Node): React.CSSProperties | undefined {
  const raw = text(node.style).trim();
  if (raw === "") return undefined;

  const style: Record<string, string> = {};

  for (const part of raw.split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;

    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (name === "" || value === "") continue;

    /*
      转成 React 的驼峰键。⚠️ 只做名字转换，**不校验取值** —— 值来自我们自己的
      `$patchStyleText`（写的是 `var(--palette-*)` 这类），在前台由 CSS 变量解析。
      校验取值会让将来加一个变量就得回来改这里。
    */
    style[name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
  }

  return Object.keys(style).length > 0 ? (style as React.CSSProperties) : undefined;
}

/**
 * 公式。
 *
 * ⚠️ **不 import `components/editor/node-renderers/katex.tsx`。** 那个组件第一行就
 * import 了 `katex/dist/katex.min.css`，在 Node 里加载 CSS 会当场抛语法错。而这一支
 * 要走服务端。内容渲染本来就该走 `renderToString`（KaTeX 官方给服务端用的入口），
 * 拿到的是一串 HTML，用 `dangerouslySetInnerHTML` 放进去。
 *
 * 安全性由 KaTeX 自己保证：它输出的是它自己构造的标记，输入是 LaTeX 源码，
 * 不经过任何 HTML 解析。
 */
function Katex({
  equation,
  display,
  className,
}: {
  equation: unknown;
  display: boolean;
  className?: string;
}) {
  const source = text(equation);
  if (source.trim() === "") return null;

  let html: string;

  try {
    html = katex.renderToString(source, { displayMode: display, throwOnError: false });
  } catch {
    /* 公式写坏了不该让整篇文章渲不出来 —— 退回成源码，作者一眼看得出哪里不对。 */
    return <code data-katex-broken="">{source}</code>;
  }

  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

/* -------------------------------------------------------------------------- */
/* 行内                                                                        */
/* -------------------------------------------------------------------------- */

function renderText(node: Node, key: React.Key): React.ReactNode {
  let element: React.ReactNode = text(node.text);

  const format = typeof node.format === "number" ? node.format : 0;

  if (format & FORMAT.code) element = <code>{element}</code>;
  if (format & FORMAT.bold) element = <strong>{element}</strong>;
  if (format & FORMAT.italic) element = <em>{element}</em>;
  if (format & FORMAT.underline) element = <u>{element}</u>;
  if (format & FORMAT.strikethrough) element = <s>{element}</s>;
  if (format & FORMAT.superscript) element = <sup>{element}</sup>;
  if (format & FORMAT.subscript) element = <sub>{element}</sub>;

  /*
    ⚠️ 语义标签是**裸的**，格式类统一挂在外面这一层。

    Lexical 把 `theme.text.*` 写在内部那一层上，这里换个位置 —— 观感一样（都是
    行内盒，类也都是可继承或互不冲突的那几个），但不必为了对齐 DOM 形状而把
    标签嵌套重排一遍。真正要一致的是**哪几个类**，不是它们挂在第几层。
  */
  const marks = themeClass.text(format);
  if (marks) element = <span className={marks}>{element}</span>;

  const style = styleOf(node);
  if (style) element = <span style={style}>{element}</span>;

  return <React.Fragment key={key}>{element}</React.Fragment>;
}

function renderChildren(node: Node, path: string, surface: Surface): React.ReactNode {
  return nodes(node.children).map((child, index) =>
    renderNode(child, index, path === "" ? String(index) : `${path}.${index}`, surface),
  );
}

/**
 * 行内节点（链接、标签、行内公式）混在段落里，与块级分开走。
 *
 * `autolink` 与 `link` 都要收。两者是同一个东西的两种来历：`link` 由工具栏加地址，
 * `autolink` 由编辑器把打出来的地址就地转成链接（见 `editor/plugins/auto-link.tsx`）。
 * 漏掉后者的症状是「作者打出一串地址，编辑器里是链接，读者一侧是一段不能点的普通
 * 文字」。
 */
function isInline(type: string): boolean {
  return (
    type === "text" ||
    type === "link" ||
    type === "autolink" ||
    type === "tag" ||
    type === "katex-inline" ||
    type === "linebreak"
  );
}

/* -------------------------------------------------------------------------- */
/* 块级                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一个块级节点。
 *
 * ⚠️ **锚点挂在语义元素自己身上，不再多套一层 div。**
 *
 * 套一层会改掉 DOM 形状，而 `styles/content.css` 是按 `p`、`blockquote`、`li`、
 * `pre` 这些语义元素写的（那些选择器同时服务前台正文与编辑器）。多一层 div 会让
 * 段落间距、引用左边那条线、列表缩进**全部失配** —— 而这一版的前提是「不动现有
 * 样式」。所以 `data-node-index` 直接落在 `<p>` / `<h2>` / `<blockquote>` 上。
 *
 * 评论引用要的只是一个稳定锚点，挂在哪个元素上无所谓；而 DOM 形状有所谓。
 */
function Block({
  path,
  as: Tag = "div",
  ...rest
}: {
  path: string;
  as?: keyof React.JSX.IntrinsicElements;
  children: React.ReactNode;
} & Record<string, unknown>) {
  const { children, ...attrs } = rest as Record<string, unknown>;

  return (
    <Tag data-node-index={path} {...attrs}>
      {children as React.ReactNode}
    </Tag>
  );
}

/**
 * 代码块语法高亮。
 *
 * 编辑器通过 CodeHighlightNode 保存分词结果，前台在渲染时用同一 lowlight 引擎现算。
 * highlightCodeToNodes 输出带 hljs-* 类名的 React 节点树，类名样式来自 globals.css。
 * 认不出的语言或分词异常时退回纯文本，高亮失败不影响代码块内容显示。
 */
function highlightCode(source: string, language: string): React.ReactNode {
  return highlightCodeToNodes(source, language);
}

/**
 * 「两端分散」的最后一行。
 *
 * 这个块的 `text-align-last: justify` 没有对应的 Lexical 对齐取值，所以它单独存在
 * 节点的状态里、序列化成 `{…,"type":"paragraph","$":{"alignLast":"justify"}}`。
 * 渲染时读回来，落到 `data-align-last` 上 —— 与编辑器同一套，CSS 在
 * `styles/content.css` 里按那个属性接住。
 *
 * ⚠️ 缺了它，短段落的最后一行会退回左对齐。中文段落通常只有两三行，「最后一行」正好
 * 是最显眼的那一行 —— 看起来像完全没生效。
 */
function alignLastAttrs(node: Node): Record<string, string> {
  const state = node.$ as Record<string, unknown> | undefined;

  return state?.alignLast === "justify" ? { "data-align-last": "justify" } : {};
}

/**
 * 一段的行内文字全部摊平。
 *
 * `link` 节点必须摊进来，不能只收 `text`。
 *
 * 作者把一行地址粘进编辑器时，Lexical 先将其认出来、包成一个链接节点，于是该行的
 * 孩子是 `link` 而不是 `text`。只收 `text` 的话整段读出来是空串，判据判不出地址，
 * 该行就渲染成普通段落，卡片再也不出现。
 *
 * 现在卡片的主判据看链接节点本身（见 `bareUrlOf`）。本函数仍要给无链接节点的段落用：
 * Markdown 导入与种子文章里的裸地址是纯文本，库中即为该形状。
 *
 * 与 `lib/link-card/extract.ts` 里的 `hastTextOf` 是同一条规矩，该处摊的是 hast 的
 * `text` 与 `element`。判据只有一份，两种表示各自摊一次。
 */
function inlineTextOf(node: Node): string {
  return nodes(node.children)
    .map((child) => {
      switch (text(child.type)) {
        case "text":
          return text(child.text);
        /* 链接与标签的文字在自己的孩子里。两种链接节点都要收。 */
        case "link":
        case "autolink":
        case "tag":
          return inlineTextOf(child);
        /* 软换行是段落内部的断行，留着。有断行时地址判据不成立，属预期。 */
        case "linebreak":
          return "\n";
        default:
          return "";
      }
    })
    .join("")
    .trim();
}

/**
 * 链接节点的两种类型名。
 *
 * `link` 由工具栏与粘贴造出，`autolink` 是作者打出地址时 AutoLinkPlugin 认出的结果。
 * 两者在序列化 JSON 中的 `type` 不同，但在此处是同一件事：都是一条链接。
 */
const LINK_TYPES = new Set(["link", "autolink"]);

function isLinkNode(node: Node): boolean {
  return LINK_TYPES.has(text(node.type));
}

/** 空白文本子节点。判断「一段是不是只有一条链接」时不计入内容。 */
function isBlankText(node: Node): boolean {
  return text(node.type) === "text" && text(node.text).trim() === "";
}

/**
 * 一段是不是「孤行链接」；是则返回地址。
 *
 * 判据（站主 2026-11 定）：段落里只有一条链接，且该链接的卡片开关开着。开关缺字段
 * （本轮之前的文档）同样算开着，因此旧文章一张卡片都不会少。
 *
 * 为什么以链接节点为准，而不是「整段文字只有一个地址」：
 *
 * 一、后者认不出「给一段文字配了地址、显示文字却不是地址」的写法，而此类写法正是开关
 *    要服务的用法：作者写一行链接，前台把该行渲染成卡片。
 * 二、后者分不清「一条链接要不要卡片」：地址长得像地址，与作者的意图是两件事。
 *
 * 兼容两条：
 *
 * 一、段落里无任何链接节点时，退回「整段文字只有一个地址」。库中仍有此类形状：
 *    Markdown 导入的正文里裸地址是纯文本节点，种子文章也由此进入。
 * 二、链接的开关缺字段时按开启处理（见 `linkCardEnabledOf`）。
 *
 * 行内链接永不渲染卡片：段落里除该链接还有别的字（或别的行内节点）时返回 `null`。
 * 卡片会替换整行，句中一条链接被整行替换，等于把该句拆断。
 *
 * 地址的判据走 `lib/link-card` 的 `linkCardUrlOfHref` / `linkCardUrlFor`，此处不另写
 * 正则：编辑器、瞬息、评论共用同一组判断，各写一份必然漂移。
 */
function bareUrlOf(node: Node): string | null {
  const children = nodes(node.children);
  const links = children.filter(isLinkNode);

  if (links.length === 0) return linkCardUrlFor(inlineTextOf(node));

  if (links.length > 1) return null;

  const [only] = links;

  if (only === undefined) return null;

  /* 链接之外还有内容 —— 行内链接。 */
  if (children.some((child) => child !== only && !isBlankText(child))) return null;

  if (!linkCardEnabledOf(only)) return null;

  return linkCardUrlOfHref(text(only.url));
}

function headingTag(node: Node): keyof React.JSX.IntrinsicElements {
  const tag = text(node.tag);
  if (/^h[1-6]$/.test(tag)) return tag as keyof React.JSX.IntrinsicElements;

  return "h2";
}

/**
 * 一个列表项。
 *
 * ⚠️ `role="checkbox"` 只给**叶子项** —— 与 `@lexical/list` 的 `updateListItemChecked`
 * 同一条判据（它判的是「第一个孩子不是列表」）。含子列表的那一项不加，否则 CSS 会
 * 给它也画一个圈，而它的标记早被 `nested.listitem` 的 `list-none` 去掉了。
 *
 * ⚠️ 用 `aria-checked` 而不是 `checked`：待办列表的标记由 CSS 画（见 `content.css`）。
 */
function renderListItem(
  node: Node,
  key: React.Key,
  path: string,
  surface: Surface,
  check: boolean,
): React.ReactNode {
  const checked = typeof node.checked === "boolean" ? node.checked : null;
  const nested = nodes(node.children).some((child) => text(child.type) === "list");
  const boxed = check && checked !== null && !nested;

  return (
    <li
      key={key}
      data-node-index={path}
      className={themeClass.listItem({ nested, check, checked })}
      {...(boxed ? { role: "checkbox" as const, "aria-checked": checked } : {})}
    >
      {renderChildren(node, path, surface)}
    </li>
  );
}

function renderNode(node: Node, key: React.Key, path: string, surface: Surface): React.ReactNode {
  const type = text(node.type);

  switch (type) {
    case "text":
      return renderText(node, key);

    case "linebreak":
      return <br key={key} />;

    case "paragraph": {
      const url = bareUrlOf(node);

      /*
        孤行链接换成链接卡片。渲染件由调用方注入：core 不 import 渲染件，未注入时退回
        渲染该段正文，总比丢掉好。
      */
      const linkCard = url === null ? undefined : surface.views["auto-link-card"];

      if (url !== null && linkCard) {
        return (
          <div key={key} data-node-index={path}>
            {linkCard({ type: "auto-link-card", url }, path)}
          </div>
        );
      }

      return (
        <Block
          key={key}
          path={path}
          as="p"
          className={themeClass.paragraph()}
          {...alignLastAttrs(node)}
        >
          {renderChildren(node, path, surface)}
        </Block>
      );
    }

    case "heading": {
      const Tag = headingTag(node);

      return (
        <Block
          key={key}
          path={path}
          as={Tag}
          className={themeClass.heading(text(node.tag))}
          {...alignLastAttrs(node)}
        >
          {renderChildren(node, path, surface)}
        </Block>
      );
    }

    case "quote":
      return (
        <Block
          key={key}
          path={path}
          as="blockquote"
          className={themeClass.quote()}
          {...alignLastAttrs(node)}
        >
          {renderChildren(node, path, surface)}
        </Block>
      );

    case "code": {
      /*
        ⚠️ 代码块**一定有 children**（一个装着源码的 text 节点），所以不能按
        「有 children 就渲染 children」处理 —— 那样走的是纯文本那一支，高亮永远
        不会发生，而且不报错。

        源码一律从 children 拼回来，再交给分词器。
      */
      const state = node.$ as Record<string, unknown> | undefined;
      const language = text(node.language) || text(state?.language);
      /*
        代码节点的子节点是分词后的片段（`code-highlight`）；换行是独立的 `linebreak`
        节点，不带 text。旧实现只拼接 text，换行因此全部丢失，后台的多行代码到前台会
        变成一行。此处把 linebreak 还原为换行符，其余片段按原顺序无分隔拼接。
      */
      const source = nodes(node.children)
        .map((child) =>
          text(child.type) === "linebreak" ? "\n" : text(child.text),
        )
        .join("");

      /*
        拷贝按钮默认不可见，仅当指针落在代码块或按钮上时出现；外层 `group`
        承载该判据（见 `CodeBlockCopyButton`）。
      */
      return (
        <div key={key} className="group relative my-5">
          <CodeBlockCopyButton
            value={source}
            className="absolute top-2 right-2 z-10"
          />
          <Block path={path} as="pre" data-language={language || undefined}>
            {/* 主题里那个 `code` 值按的是 `<code>`（`@lexical/code-core` 造的就是它，
                编辑器里没有 `pre`）。外层的 `pre` 留着 —— 它给的是 `white-space: pre`，
                少了换行会塌掉。 */}
            <code
              className={themeClass.code()
                ?.split(/\s+/)
                .filter((className) => !/^(?:border|ring)(?:-|$)/.test(className))
                .join(" ")}
            >
              {highlightCode(source || text(node.text), language)}
            </code>
          </Block>
        </div>
      );
    }

    case "list": {
      const ordered = text(node.listType) === "number" || text(node.tag) === "ol";
      const check = text(node.listType) === "check";
      const Tag = ordered ? "ol" : "ul";

      return (
        <Block
          key={key}
          path={path}
          as={Tag}
          className={themeClass.list(Tag, check)}
          /* ⚠️ 不往里塞 `<span hidden>` —— ul 只许放 li，塞别的会渲染出非法结构。
             这一位信息挂在 ul 自己身上。 */
          data-list-type={check ? "check" : ordered ? "number" : "bullet"}
        >
          {nodes(node.children).map((child, index) =>
            renderListItem(child, index, `${path}.${index}`, surface, check),
          )}
        </Block>
      );
    }

    /* 理论上到不了 —— `listitem` 一律由上面那一支带着 `check` 一起渲染。
       留着它是为了老数据里可能出现游离的列表项，那种情况按普通列表项处理。 */
    case "listitem":
      return renderListItem(node, key, path, surface, false);

    /*
      `autolink` 与 `link` 同形，共用一支：字段都是 `url`。

      `isUnlinked` 是 `autolink` 独有的标记，作者在编辑器里取消掉链接之后才为真。
      此时地址仍是普通文字，不该再渲染成可点的锚点。
    */
    case "link":
    case "autolink": {
      const unlinked = node.isUnlinked === true;

      if (unlinked) {
        return (
          <React.Fragment key={key}>
            {renderChildren(node, path, surface)}
          </React.Fragment>
        );
      }

      const url = text(node.url) || text(node.href);

      /*
        链接不在此处写死成 `<a>`，交给注入的一支。

        站外链接在前台要过外链检测：地址可能被改写成站内的中转页，`rel` 也要按
        `follow` / `ugc` 逐条算，而判站内要站点地址。站点地址只有客户端拿得到。
        写死一个 `<a>` 的结果是正文里的链接安静地绕过整套机制，而页面上看不出异常。

        没有注入时走 `PLAIN_ANCHOR`，与本支原本的行为一致。
      */
      return (
        <React.Fragment key={key}>
          {surface.anchor({
            href: url,
            className: themeClass.link(),
            children: renderChildren(node, path, surface),
          })}
        </React.Fragment>
      );
    }

    case "horizontalrule":
      return <hr key={key} data-node-index={path} className={themeClass.hr()} />;

    case "table":
      /*
        ⚠️ 表格外面那层容器**要有**：`content.css` 里那两套表格样式是按
        `table[data-variant]` 选的，而这层负责窄屏横向滚动（与编辑器一致）。
        少了它，宽表格会把整页撑开。
      */
      return (
        <div key={key} data-node-index={path} className="overflow-x-auto">
          <table data-variant={text(node.variant) || undefined} className={themeClass.table()}>
            <tbody>{renderChildren(node, path, surface)}</tbody>
          </table>
        </div>
      );

    case "tablerow":
      return (
        <tr key={key} className={themeClass.tableRow()}>
          {renderChildren(node, path, surface)}
        </tr>
      );

    case "tablecell": {
      /*
        ⚠️ `headerState` 的取值上游换过：老文档里可能是数字（1 / 2），新的可能是
        字符串。只认字符串会让一整张老表格的表头退化成 td —— 而 td 与 th 在页面上
        只差一个字重，不看代码根本发现不了。所以这里按「有没有值且不是 none」判。
      */
      const header = node.headerState;
      const isHeader =
        header !== undefined && header !== null && header !== 0 && header !== "none";

      const className = themeClass.tableCell(isHeader);
      const span = {
        colSpan: numberOrUndefined(node.colSpan),
        rowSpan: numberOrUndefined(node.rowSpan),
      };

      return isHeader ? (
        <th key={key} className={className} {...span}>
          {renderChildren(node, path, surface)}
        </th>
      ) : (
        <td key={key} className={className} {...span}>
          {renderChildren(node, path, surface)}
        </td>
      );
    }

    /* ------------------------------ 行内扩展 ------------------------------ */

    case "tag":
      return (
        <span key={key} data-block="tag" data-tone={text(node.tone) || "note"}>
          {renderChildren(node, path, surface)}
        </span>
      );

    case "katex-inline":
      return <Katex key={key} equation={node.equation} display={false} />;

    case "katex-block":
      return (
        <Block key={key} path={path}>
          <Katex equation={node.equation} display />
        </Block>
      );

    /* -------------------------------- 块扩展 ------------------------------ */

    case "alert-quote":
    case "banner":
      return (
        <Block
          key={key}
          path={path}
          as="div"
          /* 语气与块类型走 data-*，样式由 styles/content.css 接住 —— 与编辑器同一套。
             content.css 里那六条语气规则就是按 `[data-block="…"]` 选的。 */
          data-block={type}
          data-tone={text(node.tone) || "note"}
        >
          {renderChildren(node, path, surface)}
        </Block>
      );

    case "spoiler":
      /*
        行内元素，所以是 `del` 而不是 `div` —— 写成块级会把所在段落拆开。

        用 `del` 而不是 `span`：语义上就是「被划掉的内容」，读屏软件念得出，
        遮掩只是外观。遮掩与揭示全由 `content.css` 里 `.spoiler` 一条承担 —— 底色
        撤掉即是揭示。所以服务端出来的 HTML 本身已经完整可用，不必等水合，也不
        存在「脚本未运行则永久盖着」一档。

        点击定格由 `index.tsx` 的一处委托补上，属于增量：脚本未运行时悬停与聚焦
        照常可用，内容一字不少。

        可聚焦是给键盘读者的：`tabIndex` 加上 `:focus-visible`，不悬停也能揭开。
      */
      return (
        <Block key={key} path={path} as="del" className="spoiler" tabIndex={0}>
          {renderChildren(node, path, surface)}
        </Block>
      );

    /*
      ── 装饰节点：交给调用方注入的渲染件 ────────────────────────────────────

      下载卡片、相册、对话、链接卡片那几样，渲染件是从编辑器那边来的 ——
      它们 import 了 `@lexical/react` 与几个 provider，也就是说**需要客户端运行时**。

      而这一支（core）的价值恰恰在于**不依赖任何客户端的东西**：它能在一个纯 Node
      环境里跑完、能被服务端渲染、能被探针直接调用。所以那几样不在这里 import。

      调用方（`index.tsx`）把渲染件作为一张表传进来；不传就是没接 —— 此时按
      「认不出的类型」处理，渲染成一个带类型名的空壳。那比静默丢掉好：
      丢掉的后果是文章里少一段而页面上看不出少了什么。
    */
    default: {
      const view = surface.views[type];

      if (view) {
        return (
          <div key={key} data-node-index={path}>
            {view(node, path)}
          </div>
        );
      }

      /*
        ⚠️ 认不出的类型**不静默丢掉**。

        丢掉的后果是「文章里少了一段，而页面上看不出少了什么」—— 正是投影那条路
        已经犯过的错。渲染成一个带类型名的空壳，至少它可见、可查。
      */
      return (
        <Block key={key} path={path} as="div" data-unknown-node={type}>
          {renderChildren(node, path, surface)}
        </Block>
      );
    }
  }
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && value > 1 ? value : undefined;
}

/* -------------------------------------------------------------------------- */

/**
 * 入口。
 *
 * ⚠️ 传入的必须是**消毒过的**序列化状态（`sanitizeSerializedJSON`）。这一步没有
 * 在这里做，是因为投影层与这里要拆的节点集是同一份，重复拆一次没有意义 ——
 * 但**不能不做**：一段手写的 JSON 能带进任意节点类型。
 */
/**
 * 把一棵 Lexical 树渲染成 React 元素。纯函数，不依赖任何客户端运行时。
 *
 * 装饰节点（下载卡片、相册、对话、链接卡片等几样）的渲染件由 `views` 注入，链接渲染
 * 成什么由 `anchor` 注入，两者都需要客户端运行时，所以不在此处 import。不传就是没接：
 * 未注册的块渲染成带类型名的空壳（见 `default` 一支），链接走 `PLAIN_ANCHOR`。
 *
 * 客户端一层（provider、editor 桩、views 表、外链一支）在 `index.tsx` 里。分成两个
 * 文件不是为了好看：探针在一个 `react-server` 条件下跑，而该条件下 `react-dom` 一被
 * import 就抛错，混在一起的话本支永远测不了。
 */
export function RichContentCore({
  state,
  views = {},
  anchor = PLAIN_ANCHOR,
}: {
  state: Node;
  views?: Views;
  anchor?: Anchor;
}) {
  const surface: Surface = { views, anchor };

  return (
    <>
      {nodes(state.children).map((node, index) =>
        renderNode(node, index, String(index), surface),
      )}
    </>
  );
}

export { isInline };
