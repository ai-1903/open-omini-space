import { LinkedImageBoundary } from "@/components/media/image-interaction";
import * as React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";

import { LinkCard } from "@/components/site/link-card";
import { OutboundAnchor } from "@/components/site/outbound-anchor";
import { MarkdownImage } from "@/components/site/markdown-image";
import { CodeBlockCopyButton } from "@/components/ui/copy-button";
import {
  highlightCodeToNodes,
  languageFromCodeClassName,
} from "@/lib/code-highlight";
import { hastTextOf, linkCardUrlFor } from "@/lib/link-card";
import type { ArticleImageMeta } from "@/lib/site-article";
import { cn } from "@/lib/utils";

/**
 * Renders stored Markdown as HTML.
 *
 * Security model — three independent layers, because Markdown is authored by
 * whoever can reach the dashboard and rendered on a public page:
 *
 *   1. `skipHtml` makes react-markdown drop raw HTML in the source entirely.
 *      `<script>`, `<iframe>`, and `onclick=` never become nodes at all.
 *   2. `rehypeSanitize` runs the tree through a strict allow-list anyway, so a
 *      plugin or a future config change cannot reintroduce a dangerous tag.
 *      Default rehype behaviour is to emit raw HTML; this opts out of trust.
 *   3. No `dangerouslySetInnerHTML` anywhere — react-markdown builds React
 *      elements, so the browser never parses a string as HTML.
 *
 * This component has no "use client" directive, so on the public article page
 * it renders during SSR and the raw Markdown never reaches the browser. The
 * dashboard's preview pane is a Client Component and reuses it directly — the
 * sanitisation is identical either way, which is the point of keeping the
 * security in the render config rather than at the call site.
 */

/**
 * Allow-list schema, tightened from the default.
 *
 * Built on `defaultSchema` (a conservative list already) rather than from
 * scratch, then narrowed: no `className` on arbitrary elements, no `id`, no
 * `style`, and no `data-*`. `href`/`src` protocol restrictions come from the
 * default schema.
 */
/** 正文在 `defaultSchema` 之上追加的标记：GFM 的表格与任务列表。 */
const ARTICLE_EXTRA_TAGS = [
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "del",
  "input", // task-list checkboxes
];

/**
 * 评论允许的标记，**是整个白名单，不是追加项**。
 *
 * ── 为什么评论要用"从零列举"而不是"在正文的基础上减" ──────────────────────
 * 减法的失败方式是静默的：`defaultSchema` 里将来多出一个标记（或者某个版本更新带进来
 * 一个），评论会跟着一起放行，而没有任何一行代码看起来变过。从一个显式的小清单出发，
 * 新增的标记默认是**不允许**的 —— 想让评论支持它，必须有人在这里写下来。
 *
 * 清单里只有行内标记与最简单的块：粗体、斜体、行内代码、代码块、链接、删除线、列表。
 * **没有**标题、图片、表格、分隔线、任务列表复选框 —— 评论是贴在别人的页面下面的，
 * 它不该改变那个页面的结构，也不该能引入外部资源。
 */
const COMMENT_ALLOWED_TAGS = [
  "p",
  "br",
  "a",
  "strong",
  "em",
  "code",
  "pre",
  "del",
  "ul",
  "ol",
  "li",
];

/**
 * 通知正文在评论清单之上追加的标记：二级至五级标题。
 *
 * 一级标题由白名单挡住 —— 通知是弹窗里的一段，不是一页，页面的标题层级由弹窗
 * 本身的标题占据。
 */
const NOTICE_EXTRA_TAGS = ["h2", "h3", "h4", "h5"];

export type MarkdownProfile = "article" | "comment" | "notice";

/**
 * 白名单 schema。**安全配置只有这一处。**
 *
 * 三个档位共用同一份基础收敛方式（`defaultSchema` 的属性清理、`code` 与 `a` 的额外
 * 属性），只在 `tagNames` 上分岔。写成几份独立对象的话，将来收紧基础层时必然只改到
 * 其中一个，而漏掉的不会有任何报错。
 *
 * `notice` 档以 `comment` 清单为底再加标题 —— 通知与评论的差别只有标题一项。
 */
export function buildSchema(profile: MarkdownProfile) {
  return {
    ...defaultSchema,
    attributes: {
      ...defaultSchema.attributes,
      // Keep `className` only where a language hint belongs.
      code: [...(defaultSchema.attributes?.code ?? []), ["className"]],
      a: [...(defaultSchema.attributes?.a ?? []), "target", "rel"],
    },
    tagNames:
      profile === "comment"
        ? COMMENT_ALLOWED_TAGS
        : profile === "notice"
          ? [...COMMENT_ALLOWED_TAGS, ...NOTICE_EXTRA_TAGS]
          : [...(defaultSchema.tagNames ?? []), ...ARTICLE_EXTRA_TAGS],
  };
}

/**
 * 把渲染器建出来。
 *
 * 从一个常量改成工厂，是为了让它能带上**这一篇**的图片适龄表。做成常量的话，正文里的
 * 图片就只有一个固定的渲染方式，而适龄遮罩是按图不同的。
 *
 * 不传 `imageMeta` 时（比如编辑器的预览）所有图片按全龄段处理 —— 预览的读者是作者
 * 本人，给他自己看的内容打码没有意义。
 */
/**
 * 从 React 节点树里取出纯文本，供代码块复制使用。
 *
 * react-markdown 的代码块是 `pre > code > (string | span)`，语法高亮会拆成多个节点。
 * 复制需要原始文本，沿 children 递归拼接即可；拼接发生在渲染阶段，DOM 尚不存在，
 * 不能从页面读取。
 */
export function plainTextOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainTextOf).join("");

  if (React.isValidElement(node)) {
    return plainTextOf(
      (node.props as { children?: React.ReactNode }).children,
    );
  }

  return "";
}

function buildComponents(
  imageMeta?: ReadonlyMap<string, ArticleImageMeta>,
): Components {
  return {
  h1: ({ children }) => (
    <h1 className="mt-10 mb-4 scroll-mt-20 text-3xl font-semibold tracking-tight first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-9 mb-3 scroll-mt-20 text-2xl font-semibold tracking-tight">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-8 mb-2 scroll-mt-20 text-xl font-semibold tracking-tight">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-6 mb-2 scroll-mt-20 text-base font-semibold">
      {children}
    </h4>
  ),
  /*
    ⚠️ 段落要先问一句「这一整段是不是只有一个地址」。

    是的话它渲染成一张链接卡片，而不是一段文字 —— 位置天然是对的，因为
    react-markdown 就是在原处渲染这个 `p`。先前的做法是渲染完之后扫 DOM、把卡片
    统一追加到正文**末尾**，那既不对位置，也跨了层。

    ── 为什么读 `node` 而不是 `children` ──────────────────────────────────
    `children` 是 React 节点树：`<p>https://x</p>` 给的是字符串，而
    `<p><a href="…">https://x</a></p>` 给的是一个 `<a>` 元素。要判「整段文字是不是
    一个地址」就得把两者都摊成文字，而 hast 节点上那句 `children` 正好是两个形状
    的共同形状 —— 一份代码认得两种写法，比对着 React 节点做类型分支清楚。

    📌 判据本身（`linkCardUrlFor`）与 Lexical 那条路**共用同一个函数**。
  */
  p: ({ node, children }) => {
    const url = linkCardUrlFor(hastTextOf(node));

    return url === null ? (
      <p className="my-4 text-base leading-7 text-foreground/90">{children}</p>
    ) : (
      <LinkCard url={url} />
    );
  },
  /*
    ⚠️ 这一层不判外链，那些事在 `OutboundAnchor` 里。

    正文、瞬息、评论各有一份自己的链接渲染，三份做的是同一件事。外链检测是这条
    规则要被写下来的第四次，所以它被收成了一个组件 —— 详情见那个文件的文件头。

    `className` 仍然在这里给：那三处的链接长得不一样，而那是各页自己的排版。
  */
  a: ({ children, href }) => (
    <OutboundAnchor
      href={href ?? ""}
      className="font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground"
    >
      <LinkedImageBoundary>{children}</LinkedImageBoundary>
    </OutboundAnchor>
  ),
  ul: ({ children }) => (
    <ul className="my-4 ml-7 list-disc space-y-1.5 text-base leading-7 text-foreground/90 marker:text-muted-foreground">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-4 ml-7 list-decimal space-y-1.5 text-base leading-7 text-foreground/90 marker:text-muted-foreground">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-5 border-l-2 border-border pl-4 text-muted-foreground italic [&>p]:my-2">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-8 border-border/60" />,
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => (
    <del className="text-muted-foreground line-through">{children}</del>
  ),
  code: ({ children, className }) => {
    const language = languageFromCodeClassName(className);

    if (language !== "") {
      return (
        <code className="font-mono text-[13px] leading-6 text-foreground">
          {highlightCodeToNodes(plainTextOf(children), language)}
        </code>
      );
    }

    return <code className="inline-code">{children}</code>;
  },
  pre: ({ children }) => {
    const text = plainTextOf(children).replace(/\n$/, "");

    /*
      `group` 供右上角拷贝按钮使用：默认不可见，仅当指针落在代码块上或按钮
      获得焦点/悬停时出现（见 `CodeBlockCopyButton`）。
    */
    return (
      <div className="group relative my-5">
        <CodeBlockCopyButton
          value={text}
          className="absolute top-2 right-2 z-10"
        />
        <pre
          className="overflow-x-auto rounded-xl bg-muted/50 p-4 font-mono text-[13px] leading-6 whitespace-pre [tab-size:2]"
        >
          {children}
        </pre>
      </div>
    );
  },
  table: ({ children }) => (
    // Wrapped so a wide table scrolls instead of breaking the page layout.
    <div className="my-6 w-full overflow-x-auto rounded-xl border border-border/60">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-muted/50">{children}</thead>
  ),
  th: ({ children }) => (
    <th className="border-b border-border/60 px-4 py-2.5 text-left font-medium">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-border/40 px-4 py-2.5 align-top">
      {children}
    </td>
  ),
  tr: ({ children }) => (
    <tr className="last:[&>td]:border-b-0">{children}</tr>
  ),
  /*
    正文里的插图现在是一个**客户端组件**（`MarkdownImage`）：点开看全屏。

    它把适龄遮罩与灯箱一起接了过来，而这两件事本来就不该分家 —— 遮罩的揭开状态要在
    缩略图与全屏之间共用，两处各存一份的话，「全屏里点了显示、关掉又糊回去」这件事
    迟早会出现。

    查不到档位的按全龄段处理（外站图片、手工贴的地址）：我们无从知道一张外站图片该不该
    打码，而默认打码会把正常的插图也糊上。
  */
  img: ({ src, alt }) => {
    if (typeof src !== "string") return null;

    return (
      <MarkdownImage
        src={src}
        alt={alt ?? null}
        meta={imageMeta?.get(src)}
      />
    );
  },
  input: ({ checked, type }) =>
    type === "checkbox" ? (
      <input
        type="checkbox"
        checked={checked}
        readOnly
        className="mr-2 size-3.5 translate-y-px accent-primary"
      />
    ) : null,
  };
}

export function Markdown({
  content,
  className,
  imageMeta,
}: {
  content: string;
  className?: string;
  /** 正文图片的适龄档位，按 URL 索引。省略表示全部按全龄段处理。 */
  imageMeta?: ReadonlyMap<string, ArticleImageMeta>;
}) {
  /*
    每次调用建一份。

    这确实意味着 `ReactMarkdown` 拿到的 `components` 每次都是新对象，也意味着正文每渲染
    一次就重新解析一遍 Markdown —— 但这是在服务端，一次渲染本来就要解析一次，多建一个
    几十个键的对象可以忽略。想在客户端复用的话才需要 `useMemo`，而这里不是。
  */
  const components = buildComponents(imageMeta);

  return (
    <div className={cn("text-[15px]", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, buildSchema("article")]]}
        components={components}
        // Raw HTML in the source is discarded rather than rendered.
        skipHtml
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
