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

/**
 * 后台面板里的一小段 Markdown：更新概括、通知正文。
 *
 * 安全配置只有一份，外观各写各的。
 *
 * 白名单由 `buildSchema` 给，与评论、瞬息共用同一份，本文件不另配 sanitize 规则。
 * 更新概括用 comment 档：行内标记与最简单的块，不含标题、图片、表格与任务列表。
 * 通知正文用 notice 档，在 comment 清单之上放行二级至五级标题。白名单抄错是
 * 漏洞，只允许有一处；外观抄错只是难看，可以有多份（见 `comment-body.tsx` 与
 * `moment-body.tsx`）。
 *
 * 选 comment 档而非 article 档，另有一条理由：两处渲染都在客户端组件里（更新卡片
 * 与通知弹窗都要交互），而 article 档会放进图片渲染与链接卡片，两者各自要发请求。
 * 概括与通知用不上，收窄一档既贴合用途，也少拖一批代码进客户端包。
 *
 * 源码里的原始 HTML 直接丢掉，不渲染，与站内其余 Markdown 渲染同一条。
 */

const COMPONENTS = {
  /*
    标题只服务 notice 档（二级至五级，一级由白名单挡住）。字号压在短文案块的量级上，
    比文章正文小一到两档，层级靠字重与深浅拉开。
  */
  h2: ({ children }: { children?: React.ReactNode }) => (
    <h2 className="mt-3 mb-1.5 text-base font-semibold first:mt-0">{children}</h2>
  ),
  h3: ({ children }: { children?: React.ReactNode }) => (
    <h3 className="mt-3 mb-1 text-sm font-semibold first:mt-0">{children}</h3>
  ),
  h4: ({ children }: { children?: React.ReactNode }) => (
    <h4 className="mt-2.5 mb-1 text-[13px] font-semibold first:mt-0">{children}</h4>
  ),
  h5: ({ children }: { children?: React.ReactNode }) => (
    <h5 className="mt-2 mb-1 text-[13px] font-medium text-muted-foreground first:mt-0">
      {children}
    </h5>
  ),
  p: ({ children }: { children?: React.ReactNode }) => (
    <p className="my-2 first:mt-0 last:mb-0">{children}</p>
  ),
  a: ({ children, href }: { children?: React.ReactNode; href?: string }) => (
    <OutboundAnchor
      href={href ?? ""}
      className="font-medium underline decoration-foreground/30 underline-offset-2 transition-colors hover:decoration-foreground"
    >
      {children}
    </OutboundAnchor>
  ),
  strong: ({ children }: { children?: React.ReactNode }) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  em: ({ children }: { children?: React.ReactNode }) => <em className="italic">{children}</em>,
  del: ({ children }: { children?: React.ReactNode }) => (
    <del className="text-muted-foreground">{children}</del>
  ),
  code: ({ children, className }: { children?: React.ReactNode; className?: string }) => {
    const language = languageFromCodeClassName(className);

    if (language !== "") {
      return (
        <code className={cn("text-[13px]", className)}>
          {highlightCodeToNodes(plainTextOf(children), language)}
        </code>
      );
    }

    return className ? (
      <code className={cn("text-[13px]", className)}>{children}</code>
    ) : (
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[13px]">{children}</code>
    );
  },
  pre: ({ children }: { children?: React.ReactNode }) => (
    <pre className="my-2 overflow-x-auto rounded-lg border border-border/60 bg-muted/50 p-3 text-[13px] [&>code]:bg-transparent [&>code]:p-0">
      {children}
    </pre>
  ),
  ul: ({ children }: { children?: React.ReactNode }) => (
    <ul className="my-2 ml-4 list-disc space-y-1 marker:text-muted-foreground">{children}</ul>
  ),
  ol: ({ children }: { children?: React.ReactNode }) => (
    <ol className="my-2 ml-4 list-decimal space-y-1 marker:text-muted-foreground">{children}</ol>
  ),
  li: ({ children }: { children?: React.ReactNode }) => <li className="pl-0.5">{children}</li>,
};

export function CompactMarkdown({
  content,
  className,
  profile = "comment",
}: {
  content: string;
  className?: string;
  /** 档位。更新概括用 comment，通知正文用 notice。 */
  profile?: "comment" | "notice";
}) {
  return (
    <div
      className={cn(
        "text-sm leading-relaxed",
        /*
          Markdown 的首尾两段各带外边距，去掉后本块的高度才与文字实际高度一致，
          与评论、瞬息同一条处理。
        */
        "[&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, buildSchema(profile)]]}
        components={COMPONENTS}
        // 源码里的原始 HTML 直接丢掉，不渲染。
        skipHtml
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
