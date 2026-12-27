"use client";

import { StarIcon } from "lucide-react";
import * as React from "react";

import type { RomanceEntrySummaryContract } from "@/lib/data/collections";
import { cn } from "@/lib/utils";

/**
 * 「异次元」主题的纯展示视图。
 *
 * 父组件（romance-shelf）传入已经筛好的作品，组件只负责呈现与派发
 * `onOpen`：不发请求、不持有筛选状态，也不决定当前主题。
 *
 * 视觉取暖色二次元质感：米黄网点纸底、橙粉高亮、粗描边卡片与一点点错位，
 * 但文字仍按正文的对比度与行高排，不做成不可读的装饰页。
 */

export type RomanceIsekaiViewProps = {
  entries: readonly RomanceEntrySummaryContract[];
  title?: string;
  eyebrow?: string;
  copy?: string;
  onOpen: (entry: RomanceEntrySummaryContract) => void;
  className?: string;
};

const KIND_LABEL: Record<RomanceEntrySummaryContract["kind"], string> = {
  movie: "影视",
  novel: "小说",
  anime: "动漫",
  game: "游戏",
};

export function RomanceIsekaiView({
  entries,
  title = "异次元",
  eyebrow = "ANIME ARCHIVE",
  copy,
  onOpen,
  className,
}: RomanceIsekaiViewProps) {
  return (
    <section className={cn("romance-isekai-view", className)}>
      <header className="romance-isekai-view-hero">
        <p className="romance-isekai-view-eyebrow">{eyebrow}</p>
        <h1 className="romance-isekai-view-title">{title}</h1>
        {copy ? <p className="romance-isekai-view-copy">{copy}</p> : null}
      </header>

      {entries.length === 0 ? (
        <p className="romance-isekai-view-empty">暂无作品。</p>
      ) : (
        <ul className="romance-isekai-view-grid">
          {entries.map((entry, index) => (
            <li key={entry.id}>
              <button
                type="button"
                onClick={() => onOpen(entry)}
                className="romance-isekai-view-card"
                style={{ "--isekai-index": index } as React.CSSProperties}
              >
                <span className="romance-isekai-view-cover">
                  {entry.portraitCover !== null || entry.cover !== null ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={entry.portraitCover ?? entry.cover ?? undefined}
                      alt=""
                      loading="lazy"
                      className="romance-isekai-view-cover-image"
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="romance-isekai-view-cover-fallback"
                    />
                  )}

                  <span className="romance-isekai-view-kind">
                    {KIND_LABEL[entry.kind]}
                  </span>

                  {entry.rating !== null ? (
                    <span className="romance-isekai-view-rating">
                      <StarIcon aria-hidden className="size-3" />
                      {entry.rating}
                    </span>
                  ) : null}
                </span>

                <span className="romance-isekai-view-body">
                  <span className="romance-isekai-view-name">
                    {entry.title}
                  </span>

                  <span className="romance-isekai-view-meta">
                    {[entry.creator, entry.year ? String(entry.year) : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>

                  {entry.genres.length > 0 ? (
                    <span className="romance-isekai-view-genres">
                      {entry.genres.slice(0, 3).map((genre) => (
                        <span key={genre} className="romance-isekai-view-genre">
                          {genre}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
