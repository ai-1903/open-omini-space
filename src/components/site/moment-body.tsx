import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

import { buildSchema, plainTextOf } from "@/components/markdown";
import { LinkCard } from "@/components/site/link-card";
import { OutboundAnchor } from "@/components/site/outbound-anchor";
import {
  highlightCodeToNodes,
  languageFromCodeClassName,
} from "@/lib/code-highlight";
import {
  hastTextOf,
  isolateStandaloneUrls,
  linkCardUrlFor,
} from "@/lib/link-card";
import { safeExternalHref } from "@/lib/validation/comments";
import { cn } from "@/lib/utils";

/**
 * 一条瞬息的正文。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与 `CommentBody` 是姊妹，但**不是**同一份东西
 * ══════════════════════════════════════════════════════════════════════════
 * 两者共用的是**安全配置**（同一个 `buildSchema("comment")` 白名单），外观与链接的
 * 待遇各写各的。这与 `CommentBody` 不复用 `Markdown` 的理由是同一条，只是往下推了
 * 一层：外观抄错只是难看，白名单抄错是漏洞，所以前者可以有几份，后者只能有一份。
 *
 * ── 两处实质差别 ────────────────────────────────────────────────────────
 *
 * 1. **链接不挂 `nofollow ugc`。** `ugc` 是「用户生成内容」的声明，评论区需要它是因为
 *    那里的每一个字都来自访客。瞬息不是：它是**站主自己写的**，与文章正文同一种东西
 *    —— 正文里的链接从来没有挂过 `nofollow`。照抄评论那一套，等于用自己的站告诉搜索
 *    引擎「我自己的内容不可信」，而且会白白让出权重。
 *
 * 2. **字号大一号。** 评论是夹在别人内容下面的一段话，14px 是对的；瞬息是**页面主体**，
 *    与文章正文同级。用评论的字号会让整页读起来像一堆回复的集合。
 *
 * 安全那道检查一次不少：`safeExternalHref` 仍然在渲染时再走一遍。写入时校验过不等于
 * 库里的值一定安全 —— 它可能来自更早的版本，也可能被人直接改过。渲染是最后一道，也是
 * 唯一一道「无论数据怎么来的都成立」的检查。
 */

/**
 * 链接的渲染。
 *
 * 不安全时**渲染成普通文字而不是一个 `#` 链接**：一个悄悄失去链接的地址是可读的，
 * 而一个被换成 `#` 的链接会让读者以为站点坏了。
 *
 * ⚠️ 这里曾经自己写 `rel`，并且有意**不挂** `nofollow`（那时只有 `noopener
 * noreferrer`，理由写在旧注释里）。现在那件事归 `OutboundAnchor` 管，而它会给
 * 外链挂上 `nofollow` —— 这一处行为因此变了，见那个文件的文件头。
 *
 * `ugc` **不传**：瞬息是站主自己写的内容，不是访客生成的。
 */
function MomentLink({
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
      className="font-medium underline decoration-foreground/30 underline-offset-2 transition-colors hover:decoration-foreground"
    >
      {children}
    </OutboundAnchor>
  );
}

export function MomentBody({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "text-[15px] leading-7 break-words text-foreground/90",
        /*
          Markdown 的第一段与最后一段各自带着外边距。去掉它们，这一块的高度才与文字的
          实际高度一致 —— 否则卡片上下会各多出一截看不见的空白，而那种空白在只有一行
          文字的瞬息上占的比例最大。与 `CommentBody` 同一条处理。
        */
        "[&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        className,
      )}
    >
      <ReactMarkdown
        /*
          ⚠️ 先让独行地址独立成段，再交给 Markdown。

          Markdown 里单个换行是**软换行**，不分段 —— 所以「一些文字 / 地址 / 另一些
          文字」会渲染成同一个 <p>，而链接卡片那层扫 DOM 时判的是「整块恰好是一个
          地址」，于是它认不出来，地址就留在文字中间。

          补空行让它真的独立成段之后，下面那个 `p` 覆写才看得到一个干净的
          `<p>https://…</p>`。完整理由见 `lib/link-card/extract.ts` 的
          `isolateStandaloneUrls`。
        */
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, buildSchema("comment")]]}
        components={{
          /*
            ⚠️ 段落要先问一句「这一整段是不是只有一个地址」。

            是的话它渲染成一张链接卡片，而不是一段文字。位置天然是对的 ——
            react-markdown 就是在原处渲染这个 `p`。

            ── 上面那个 `isolateStandaloneUrls` 还是要的 ────────────────────
            它负责让独行地址**真的独立成段**（Markdown 的单个换行是软换行，不分段）。
            那一步做完之后，这里看到的才是一个干净的 `<p>https://…</p>`。

            两者是接力：前一步保证「地址独占一段」，这一步把那段换成卡片。
            少任何一步，地址都会留在文字中间 —— 而那种情况下它**不该**变卡片，
            因为那一句有它自己的意思。

            📌 判据（`linkCardUrlFor`）与 Lexical 那条路、以及文章那条路共用同一个函数。
          */
          p: ({ node, children }) => {
            const url = linkCardUrlFor(hastTextOf(node));

            return url === null ? (
              <p className="my-3 first:mt-0 last:mb-0">{children}</p>
            ) : (
              <LinkCard url={url} />
            );
          },
          a: MomentLink,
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
                <code className={cn("text-[14px]", codeClassName)}>
                  {highlightCodeToNodes(plainTextOf(children), language)}
                </code>
              );
            }

            return codeClassName ? (
              <code className={cn("text-[14px]", codeClassName)}>{children}</code>
            ) : (
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[14px]">
                {children}
              </code>
            );
          },
          pre: ({ children }) => (
            <pre className="my-3 overflow-x-auto rounded-lg border border-border/60 bg-muted/50 p-3 text-[14px] [&>code]:bg-transparent [&>code]:p-0">
              {children}
            </pre>
          ),
          ul: ({ children }) => (
            <ul className="my-3 ml-4 list-disc space-y-1 marker:text-muted-foreground">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-3 ml-4 list-decimal space-y-1 marker:text-muted-foreground">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="pl-0.5">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-3 border-l-2 border-border pl-3 text-muted-foreground">
              {children}
            </blockquote>
          ),
        }}
        // 源码里的原始 HTML 直接丢掉，不渲染。与评论、正文同一条。
        skipHtml
      >
        {isolateStandaloneUrls(content)}
      </ReactMarkdown>
    </div>
  );
}
