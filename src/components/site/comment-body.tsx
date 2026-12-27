import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

import { buildSchema, plainTextOf } from "@/components/markdown";
import { OutboundAnchor } from "@/components/site/outbound-anchor";
import {
  highlightCodeToNodes,
  languageFromCodeClassName,
} from "@/lib/code-highlight";
import { cn } from "@/lib/utils";
import { safeExternalHref } from "@/lib/validation/comments";

/**
 * 一条评论的正文。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么不直接用 `Markdown` 组件
 * ══════════════════════════════════════════════════════════════════════════
 * 因为两者共用的是**安全配置**，不是**外观**。评论要的是一套自己的渲染：
 *
 *   - 白名单窄得多（只有行内标记与最简单的块，见 `buildSchema("comment")`）
 *   - 间距紧得多：正文是独立的一页，评论夹在别人的内容下面，段落之间空 16px 已经算多
 *   - 链接要挂 `nofollow ugc` —— 那是搜索引擎对用户生成内容的约定，正文里的链接不需要
 *
 * 分开的边界正好落在「白名单从 `buildSchema` 来，渲染映射各写各的」这条线上。外观抄错了
 * 只是难看，白名单抄错了是漏洞，所以后者只有一份。
 *
 * 它是服务端组件：评论在服务端渲染完再送到浏览器，源码里的 Markdown 不会到客户端 ——
 * 与正文页同一条约定。
 */

/**
 * 链接的渲染。
 *
 * ── 两次检查而不是一次 ──────────────────────────────────────────────────
 * 写入时 `commentAuthorUrlSchema` 已经拒掉了非 http(s) 的地址，`rehype-sanitize` 的
 * 默认 schema 也会过滤 `href` 的协议。这里再走一次 `safeExternalHref`，是因为前两道
 * 都发生在**别的时刻**：库里的值可能来自更早的版本，也可能被人直接改过。渲染是最后一
 * 道，也是唯一一道「无论数据怎么来的都成立」的检查。
 *
 * 不安全时**不渲染成链接，而是渲染成普通文字**：一个悄悄失去链接的地址是可读的，而一个
 * 被换成 `#` 的链接会让读者以为站点坏了。
 */
/**
 * 评论里那一个链接。
 *
 * ⚠️ `ugc` 传 `true`：`rel` 里那个 `ugc` 告诉搜索引擎这是访客生成的内容，
 * 它与 `nofollow` 是两件事，所以两个都要 —— 前者说「这是谁写的」，后者说
 * 「别把它当成本站的推荐」。评论区的常规做法是四个一起挂，组装与理由见
 * `OutboundAnchor`。
 */
function CommentLink({
  href,
  children,
}: {
  href?: string;
  children?: React.ReactNode;
}) {
  const safe = href ? safeExternalHref(href) : null;

  if (!safe) {
    return <span className="break-all">{children}</span>;
  }

  return (
    <OutboundAnchor
      href={safe}
      ugc
      className="font-medium underline decoration-foreground/30 underline-offset-2 transition-colors hover:decoration-foreground"
    >
      {children}
    </OutboundAnchor>
  );
}

export function CommentBody({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "text-[14px] leading-6 text-foreground/90",
        /*
          `first:mt-0 last:mb-0` 是这一整块的关键：Markdown 的第一段与最后一段各自带着
          外边距，夹在一个有内边距的气泡里会让上下显得厚一截。去掉它们，气泡的高度才与
          文字的实际高度一致。
        */
        "[&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, buildSchema("comment")]]}
        components={{
          p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
          a: CommentLink,
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">{children}</strong>
          ),
          em: ({ children }) => <em className="italic">{children}</em>,
          del: ({ children }) => (
            <del className="text-muted-foreground">{children}</del>
          ),
          code: ({ children, className: codeClassName }) => {
            const language = languageFromCodeClassName(codeClassName);

            if (language !== "") {
              return (
                <code className={cn("text-[13px]", codeClassName)}>
                  {highlightCodeToNodes(plainTextOf(children), language)}
                </code>
              );
            }

            return codeClassName ? (
              <code className={cn("text-[13px]", codeClassName)}>{children}</code>
            ) : (
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[13px]">
                {children}
              </code>
            );
          },
          pre: ({ children }) => (
            <pre className="my-2 overflow-x-auto rounded-lg border border-border/60 bg-muted/50 p-3 text-[13px] [&>code]:bg-transparent [&>code]:p-0">
              {children}
            </pre>
          ),
          ul: ({ children }) => (
            <ul className="my-2 ml-4 list-disc space-y-1 marker:text-muted-foreground">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-2 ml-4 list-decimal space-y-1 marker:text-muted-foreground">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="pl-0.5">{children}</li>,
        }}
        // 源码里的原始 HTML 直接丢掉，不渲染。
        skipHtml
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
