"use client";

import {
  AlertTriangleIcon,
  BookOpenIcon,
  CameraIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CompassIcon,
  ExternalLinkIcon,
  FolderIcon,
  GlobeIcon,
  InfoIcon,
  Link2Icon,
  MailIcon,
  MusicIcon,
  OctagonAlertIcon,
  SparklesIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { cn } from "@/lib/utils";

import type {
  PageCalloutBlock,
  PageDividerBlock,
  PageFaqBlock,
  PageLinkGridBlock,
  PageLinkGridIconColor,
  PageMediaBlock,
} from "./contract";

/* 1. 分割线 / 留白                                                             */

const DIVIDER_HEIGHT: Record<PageDividerBlock["size"], string> = {
  sm: "py-2",
  md: "py-6",
  lg: "py-10",
};

export function DividerBlockView({ block }: { block: PageDividerBlock }) {
  return (
    <div className={DIVIDER_HEIGHT[block.size]} aria-hidden>
      {block.variant === "space" ? null : (
        <hr
          className={cn(
            "border-0 border-t border-border/70",
            block.variant === "dashed" && "border-dashed",
          )}
        />
      )}
    </div>
  );
}

/* 2. 图片 / 图集（支持点击灯箱）                                                 */

export function MediaBlockView({ block }: { block: PageMediaBlock }) {
  const validItems = block.items.filter((item) => item.src.trim() !== "");
  const [activeIndex, setActiveIndex] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (activeIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveIndex(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeIndex]);

  if (validItems.length === 0) return null;

  const activeItem = activeIndex !== null ? validItems[activeIndex] : null;

  return (
    <>
      <div
        className={cn(
          block.layout === "single" && "space-y-6",
          block.layout === "grid" &&
            "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3",
          block.layout === "masonry" &&
            "columns-1 gap-4 space-y-4 sm:columns-2 lg:columns-3",
        )}
      >
        {validItems.map((item, idx) => (
          <figure
            key={item.id}
            className={cn(
              "group m-0",
              block.layout === "masonry" && "break-inside-avoid",
            )}
          >
            <button
              type="button"
              onClick={() => setActiveIndex(idx)}
              className="block w-full overflow-hidden rounded-xl border border-border/60 bg-muted/20 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.src}
                alt={item.alt || item.caption || "页面图片"}
                loading="lazy"
                className={cn(
                  "w-full object-cover transition-transform duration-(--duration-slow) ease-entrance group-hover:scale-[1.02] motion-reduce:transition-none",
                  block.layout === "grid" ? "aspect-[4/3]" : "h-auto",
                )}
              />
            </button>
            {item.caption.trim() ? (
              <figcaption className="mt-2 text-xs text-muted-foreground">
                {item.caption.trim()}
              </figcaption>
            ) : null}
          </figure>
        ))}
      </div>

      {activeItem ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeItem.alt || activeItem.caption || "图片预览"}
          onClick={() => setActiveIndex(null)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
        >
          <button
            type="button"
            aria-label="关闭预览"
            onClick={() => setActiveIndex(null)}
            className="absolute top-5 right-5 rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
          >
            <XIcon className="size-5" aria-hidden />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={activeItem.src}
            alt={activeItem.alt || activeItem.caption || "图片预览"}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
          />
          {activeItem.caption.trim() ? (
            <p className="mt-3 max-w-xl text-center text-sm text-white/85">
              {activeItem.caption.trim()}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/* 3. 链接卡片网格（g3-a 1px 细边白卡 + 语义色图标 + 相册自定义图标）              */

function LinkGridGlyph({ name }: { name: string }) {
  switch (name) {
    case "book-open":
      return <BookOpenIcon className="size-4" aria-hidden />;
    case "camera":
      return <CameraIcon className="size-4" aria-hidden />;
    case "terminal":
      return <TerminalIcon className="size-4" aria-hidden />;
    case "compass":
      return <CompassIcon className="size-4" aria-hidden />;
    case "music":
      return <MusicIcon className="size-4" aria-hidden />;
    case "sparkles":
      return <SparklesIcon className="size-4" aria-hidden />;
    case "globe":
      return <GlobeIcon className="size-4" aria-hidden />;
    case "folder":
      return <FolderIcon className="size-4" aria-hidden />;
    case "mail":
      return <MailIcon className="size-4" aria-hidden />;
    default:
      return <Link2Icon className="size-4" aria-hidden />;
  }
}

const ICON_SEMANTIC_CLASS: Record<PageLinkGridIconColor, string> = {
  default: "text-foreground bg-muted/60 border-border/60",
  note: "text-note bg-note/10 border-note/20",
  success: "text-success bg-success/10 border-success/20",
  warning: "text-warning bg-warning/10 border-warning/20",
  destructive: "text-destructive bg-destructive/10 border-destructive/20",
  important: "text-important bg-important/10 border-important/20",
};

const GRID_COL_CLASS: Record<PageLinkGridBlock["columns"], string> = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-2 lg:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
};

export function LinkGridBlockView({ block }: { block: PageLinkGridBlock }) {
  if (block.items.length === 0) return null;

  return (
    <div className={cn("grid grid-cols-1 gap-3", GRID_COL_CLASS[block.columns])}>
      {block.items.map((item) => {
        const href = item.href.trim();
        const isExternal = /^https?:\/\//i.test(href);
        const cardInner = (
          <>
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn(
                  "inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border",
                  ICON_SEMANTIC_CLASS[item.iconColor],
                )}
              >
                {item.customIconUrl.trim() ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={item.customIconUrl.trim()}
                    alt=""
                    className="size-full object-cover"
                  />
                ) : (
                  <LinkGridGlyph name={item.icon} />
                )}
              </span>
              {href ? (
                <ExternalLinkIcon
                  className="size-3.5 shrink-0 text-muted-foreground/70 transition-colors group-hover:text-foreground"
                  aria-hidden
                />
              ) : null}
            </div>
            <div className="mt-2.5 text-sm font-semibold tracking-tight text-foreground">
              {item.title || "未命名链接"}
            </div>
            {item.description.trim() ? (
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {item.description.trim()}
              </p>
            ) : null}
          </>
        );

        const cardClass =
          "group flex flex-col rounded-xl border border-border/70 bg-card p-4 transition-colors hover:border-foreground/30 hover:bg-muted/20";

        if (!href) {
          return (
            <div key={item.id} className={cardClass}>
              {cardInner}
            </div>
          );
        }

        if (isExternal || item.openInNewTab) {
          return (
            <a
              key={item.id}
              href={href}
              target={item.openInNewTab ? "_blank" : undefined}
              rel={item.openInNewTab ? "noopener noreferrer" : undefined}
              className={cardClass}
            >
              {cardInner}
            </a>
          );
        }

        return (
          <Link key={item.id} href={href} className={cardClass}>
            {cardInner}
          </Link>
        );
      })}
    </div>
  );
}

/* 4. 提示框 / 公告栏（g3-a GitHub 语义左侧 3px 色条）                            */

const CALLOUT_STYLE: Record<
  PageCalloutBlock["tone"],
  { border: string; bg: string; title: string; icon: React.ReactNode }
> = {
  note: {
    border: "border-l-note",
    bg: "bg-note/5",
    title: "text-note",
    icon: <InfoIcon className="size-4 shrink-0" aria-hidden />,
  },
  info: {
    border: "border-l-note",
    bg: "bg-note/5",
    title: "text-note",
    icon: <InfoIcon className="size-4 shrink-0" aria-hidden />,
  },
  tip: {
    border: "border-l-success",
    bg: "bg-success/5",
    title: "text-success",
    icon: <CheckCircle2Icon className="size-4 shrink-0" aria-hidden />,
  },
  warning: {
    border: "border-l-warning",
    bg: "bg-warning/5",
    title: "text-warning",
    icon: <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />,
  },
  danger: {
    border: "border-l-destructive",
    bg: "bg-destructive/5",
    title: "text-destructive",
    icon: <OctagonAlertIcon className="size-4 shrink-0" aria-hidden />,
  },
};

export function CalloutBlockView({ block }: { block: PageCalloutBlock }) {
  const title = block.title.trim();
  const content = block.content.trim();
  if (!title && !content) return null;

  const tone = CALLOUT_STYLE[block.tone];

  return (
    <aside
      className={cn(
        "rounded-xl border border-border/70 border-l-[3px] px-4 py-3.5",
        tone.border,
        tone.bg,
      )}
    >
      {title ? (
        <div
          className={cn(
            "flex items-center gap-2 text-sm font-semibold",
            tone.title,
          )}
        >
          {tone.icon}
          <span>{title}</span>
        </div>
      ) : null}
      {content ? (
        <p
          className={cn(
            "whitespace-pre-line text-sm leading-relaxed text-foreground/90",
            title && "mt-1.5",
          )}
        >
          {content}
        </p>
      ) : null}
    </aside>
  );
}

/* 5. 折叠问答 / FAQ（g3-a 极简横线手风琴）                                       */

export function FaqBlockView({ block }: { block: PageFaqBlock }) {
  const [openIds, setOpenIds] = React.useState<Set<string>>(() => {
    if (block.defaultOpenFirst && block.items[0]) {
      return new Set([block.items[0].id]);
    }
    return new Set();
  });

  if (block.items.length === 0) return null;

  function toggle(id: string): void {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="divide-y divide-border/70 border-y border-border/70">
      {block.items.map((item) => {
        const isOpen = openIds.has(item.id);
        return (
          <div key={item.id}>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggle(item.id)}
              className="flex w-full items-center justify-between gap-4 py-4 text-left text-sm font-semibold text-foreground transition-colors hover:text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>{item.question || "未填写问题"}</span>
              <ChevronDownIcon
                className={cn(
                  "size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-base)",
                  isOpen && "rotate-180",
                )}
                aria-hidden
              />
            </button>
            {isOpen && item.answer.trim() ? (
              <div className="pb-4 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
                {item.answer.trim()}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
