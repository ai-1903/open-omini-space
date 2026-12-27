import { FileIcon } from "lucide-react";

/**
 * 公告与内测动态共用的两块：附件卡片与「了解更多」。
 *
 * 站点公告面板（notices-panel）与内测动态详情（insider-notice-detail）都要渲染
 * 两块。两处载荷类型不同，可取的名字与地址相同：附件是发布者托管在别处的完整
 * 地址，可能指向站外。抽成一处，是为了让两边的行为不至于分叉 —— 附件缺失判据、
 * 大小写法、站外链接的打开方式若各写一份，迟早会出现同一条内容在两个面板里长得
 * 不一样，而两边看起来都在正常工作。
 *
 * 本模块无状态、无副作用，服务端组件与客户端组件都可引用。
 */

/** 一条附件。地址是完整地址，域名任意，可带查询串。 */
export type NoticeAttachment = {
  name: string;
  url: string;
  sizeBytes: number | null;
};

/** 站外地址新标签页打开；站内地址当前页跳转。 */
function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

/**
 * 附件大小的可读写法。
 *
 * `size_bytes` 由发布者手填，只用于显示。取值异常时按 0 处理，不抛异常 ——
 * 一块点不开的附件比一个 500 更糟。
 */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;

  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;

  return `${(kb / 1024).toFixed(1)} MB`;
}

/**
 * 附件卡片。无附件就不画。
 *
 * 附件是发布者托管在别处的完整地址（任意域名、可带查询串），所以用原生 a，不假定
 * 由本站提供。整块卡片可点。大小为 null 时不显示大小。
 */
export function NoticeAttachments({
  attachments,
}: {
  attachments: readonly NoticeAttachment[];
}) {
  if (attachments.length === 0) return null;

  return (
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {attachments.map((file) => (
        <li key={file.url}>
          <a
            href={file.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 rounded-lg border border-border/70 px-3 py-2.5 transition-colors hover:bg-muted/40"
          >
            <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{file.name}</span>
              {file.sizeBytes === null ? null : (
                <span className="block text-xs text-muted-foreground">
                  {formatBytes(file.sizeBytes)}
                </span>
              )}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * 「了解更多」。地址为空就不画。
 *
 * 固定在该条信息的底部，不随正文长短浮动。地址由服务端给出，可能是站外，也可能是
 * 站内，按协议区分打开方式。
 */
export function NoticeMoreLink({ href }: { href: string | null }) {
  if (href === null || href === "") return null;

  const external = isExternalHref(href);

  return (
    <a
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      className="inline-block text-sm font-medium underline underline-offset-4 transition-colors hover:text-foreground"
    >
      了解更多
    </a>
  );
}
