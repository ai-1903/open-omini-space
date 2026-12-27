"use client";

import {
  BookOpenIcon,
  ChevronDownIcon,
  ClapperboardIcon,
  Gamepad2Icon,
  SearchIcon,
  SparklesIcon,
  StarIcon,
  TvIcon,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import * as React from "react";

import { RomanceCompactFilters } from "@/components/site/romance-compact-filters";
import { RomanceIsekaiView } from "@/components/site/romance-isekai-view";
import {
  ROMANCE_KIND_LABELS,
  ROMANCE_KIND_ORDER,
  ROMANCE_RECOMMENDATION_LABELS,
  romanceStatusFilters,
  romanceStatusMatches,
  type RomanceKind,
  type RomanceRecommendation,
  type RomanceStatusFilter,
} from "@/components/site/romance-model";
import type { RomanceEntrySummaryContract } from "@/lib/data/collections";
import type { RomanceDesignSettings } from "@/lib/settings/romance-design";
import { cn } from "@/lib/utils";

/**
 * 文娱志「异次元」主题的整页组合。
 *
 * 页面结构：异次元 hero、受控筛选栏、卡片网格、空态与加载更多、页尾。
 * 筛选状态与分页都由本组件持有；条目与设计文案由调用方传入，组件不发请求。
 * 站点页头页脚由站点布局提供，此处只负责页面主体。
 *
 * 卡片网格复用 `romance-isekai-view`：该视图的 hero 在本组合里隐藏，只保留网格与卡片，
 * 避免与页面 hero 重复。
 */

const DEFAULT_PAGE_SIZE = 9;

const KIND_ICONS: Record<RomanceKind, React.ComponentType<{ className?: string }>> = {
  movie: ClapperboardIcon,
  novel: BookOpenIcon,
  anime: TvIcon,
  game: Gamepad2Icon,
};

/** 与 design 三段导语对应的类型顺序：影视、小说、动漫。 */
const INTRO_KINDS: Array<{
  kind: RomanceKind;
  label: string;
  copyKey: "copyMovies" | "copyBooks" | "copyAnime";
}> = [
  { kind: "movie", label: "影视", copyKey: "copyMovies" },
  { kind: "novel", label: "小说", copyKey: "copyBooks" },
  { kind: "anime", label: "动漫", copyKey: "copyAnime" },
];

export type RomanceIsekaiPageProps = {
  /** 已发布的书架条目（服务端取数后传入）。 */
  entries: readonly RomanceEntrySummaryContract[];
  /** 页面设计设置：标题、副标题、眉题、三段导语与主题。 */
  design: RomanceDesignSettings;
  /** 每屏展示条数；加载更多只在已传入条目内展开。 */
  pageSize?: number;
  /**
   * 打开作品详情。省略时对带外链的条目在新标签页打开外链，其余条目不高亮动作。
   * 书架接入桌面弹窗时传入对应打开函数。
   */
  onOpenEntry?: (entry: RomanceEntrySummaryContract) => void;
  className?: string;
};

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => value !== ""))];
}

function isExternalUrl(value: string | null): value is string {
  return value !== null && /^https?:\/\//i.test(value);
}

function matchesQuery(
  entry: RomanceEntrySummaryContract,
  query: string,
): boolean {
  const haystack = [entry.title, entry.creator ?? "", ...entry.genres]
    .join(" ")
    .toLowerCase();

  return haystack.includes(query);
}

function recommendedTotal(entries: readonly RomanceEntrySummaryContract[]): number {
  return entries.filter((entry) => entry.recommendation === "recommend").length;
}

export function RomanceIsekaiPage({
  entries,
  design,
  pageSize = DEFAULT_PAGE_SIZE,
  onOpenEntry,
  className,
}: RomanceIsekaiPageProps) {
  const reduceMotion = useReducedMotion() ?? false;

  const kinds = ROMANCE_KIND_ORDER;
  const [kind, setKind] = React.useState<RomanceKind>(() => {
    const present = ROMANCE_KIND_ORDER.find((value) =>
      entries.some((entry) => entry.kind === value),
    );

    return present ?? "movie";
  });
  const [status, setStatus] = React.useState<string | null>(null);
  const [recommendation, setRecommendation] =
    React.useState<RomanceRecommendation | null>(null);
  const [genres, setGenres] = React.useState<string[]>([]);
  const [query, setQuery] = React.useState("");
  const [visibleCount, setVisibleCount] = React.useState(pageSize);

  const kindEntries = React.useMemo(
    () => entries.filter((entry) => entry.kind === kind),
    [entries, kind],
  );

  const statusFilters = React.useMemo<RomanceStatusFilter[]>(
    () => romanceStatusFilters(kind, kindEntries.map((entry) => entry.status ?? "")),
    [kind, kindEntries],
  );


  const trimmedQuery = query.trim().toLowerCase();

  const filtered = React.useMemo(
    () =>
      kindEntries.filter((entry) => {
        if (status !== null && !romanceStatusMatches(entry.status, status)) {
          return false;
        }
        if (recommendation !== null && entry.recommendation !== recommendation) {
          return false;
        }
        if (genres.length > 0 && !genres.some((genre) => entry.genres.includes(genre))) {
          return false;
        }
        if (trimmedQuery !== "" && !matchesQuery(entry, trimmedQuery)) {
          return false;
        }
        return true;
      }),
    [genres, kindEntries, recommendation, status, trimmedQuery],
  );

  const filterSignature = [
    kind,
    status ?? "",
    recommendation ?? "",
    genres.join(" "),
    trimmedQuery,
    pageSize,
  ].join("|");
  const [lastFilterSignature, setLastFilterSignature] = React.useState(filterSignature);
  if (lastFilterSignature !== filterSignature) {
    setLastFilterSignature(filterSignature);
    setVisibleCount(pageSize);
  }

  const visible = filtered.slice(0, visibleCount);
  const remaining = Math.max(filtered.length - visible.length, 0);
  const genreCount = uniqueStrings(entries.flatMap((entry) => entry.genres)).length;
  const coverEntries = entries.filter((entry) => entry.cover !== null).slice(0, 3);

  const filtersActive =
    status !== null ||
    recommendation !== null ||
    genres.length > 0 ||
    trimmedQuery !== "";

  function switchKind(next: RomanceKind) {
    if (next === kind) return;
    setKind(next);
    setStatus(null);
    setRecommendation(null);
    setGenres([]);
  }

  function clearFilters() {
    setStatus(null);
    setRecommendation(null);
    setGenres([]);
    setQuery("");
  }

  const openEntry = React.useCallback(
    (entry: RomanceEntrySummaryContract) => {
      if (onOpenEntry !== undefined) {
        onOpenEntry(entry);
        return;
      }

      if (isExternalUrl(entry.externalUrl)) {
        window.open(entry.externalUrl, "_blank", "noopener,noreferrer");
      }
    },
    [onOpenEntry],
  );

  const heroMotion = reduceMotion
    ? {}
    : {
        initial: { opacity: 0, y: 18 },
        animate: { opacity: 1, y: 0 },
        transition: { type: "spring" as const, stiffness: 240, damping: 30 },
      };

  return (
    <main id="isekai-top" className={cn("romance-isekai-page", className)}>
      <motion.section className="romance-isekai-page-hero" {...heroMotion}>
        <span aria-hidden="true" className="romance-isekai-page-hero-lines" />

        <div className="romance-isekai-page-hero-main">
          <p className="romance-isekai-page-eyebrow">
            <SparklesIcon aria-hidden className="size-3.5" />
            {design.eyebrow}
          </p>

          <h1 className="romance-isekai-page-title">{design.title}</h1>

          {design.subtitle === "" ? null : (
            <p className="romance-isekai-page-subtitle">{design.subtitle}</p>
          )}

          <dl className="romance-isekai-page-stats">
            <div className="romance-isekai-page-stat">
              <dt>收录</dt>
              <dd>{entries.length}</dd>
            </div>
            <div className="romance-isekai-page-stat">
              <dt>推荐</dt>
              <dd>{recommendedTotal(entries)}</dd>
            </div>
            <div className="romance-isekai-page-stat">
              <dt>题材</dt>
              <dd>{genreCount}</dd>
            </div>
          </dl>

          <ul className="romance-isekai-page-intros">
            {INTRO_KINDS.map((intro) => {
              const Icon = KIND_ICONS[intro.kind];
              const copy = design[intro.copyKey];

              return (
                <li key={intro.kind} className="romance-isekai-page-intro">
                  <span className="romance-isekai-page-intro-label">
                    <Icon aria-hidden className="size-3.5" />
                    {intro.label}
                  </span>
                  <span className="romance-isekai-page-intro-copy">{copy}</span>
                </li>
              );
            })}
          </ul>
        </div>

        {coverEntries.length === 0 ? null : (
          <div aria-hidden="true" className="romance-isekai-page-collage">
            {coverEntries.map((entry, index) => (
              <span
                key={entry.id}
                className="romance-isekai-page-collage-panel"
                style={{ "--isekai-panel": index } as React.CSSProperties}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- 封面由站主在图片管理器选择，可能是任意上传源。 */}
                <img
                  src={entry.cover ?? ""}
                  alt=""
                  className="romance-isekai-page-collage-image"
                  loading="eager"
                  decoding="async"
                />
              </span>
            ))}
          </div>
        )}
      </motion.section>

      <section className="romance-isekai-page-filters" aria-label="筛选书架">
        <div className="romance-isekai-page-section-head">
          <h2>翻页筛选</h2>
          <p>按类型、状态与评价缩小范围。</p>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <label className="relative w-full max-w-xs">
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索标题或作者"
              aria-label="搜索收录"
              className="h-9 w-full rounded-full border border-border bg-background pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>

          <RomanceCompactFilters
            kind={kind}
            kindOptions={kinds.map((value) => ({
              value,
              label: ROMANCE_KIND_LABELS[value],
            }))}
            onKindChange={switchKind}
            status={status}
            statusOptions={statusFilters.map((option) => ({
              value: option.key,
              label: option.label,
            }))}
            onStatusChange={setStatus}
            recommendation={recommendation}
            onRecommendationChange={setRecommendation}
            className="sm:ml-auto"
          />
        </div>
      </section>

      <section className="romance-isekai-page-results" aria-label="作品列表">
        <div className="romance-isekai-page-section-head">
          <h2>
            {ROMANCE_KIND_LABELS[kind]}书架
            <span className="romance-isekai-page-count">共 {filtered.length} 部</span>
          </h2>
          <p>
            {filtersActive
              ? "筛选条件已生效，可随时清除。"
              : "全部收藏，按题材与评价慢慢翻。"}
          </p>
        </div>

        {filtered.length === 0 ? (
          <div className="romance-isekai-page-empty">
            <p className="romance-isekai-page-empty-title">当前筛选下暂无作品。</p>
            <p className="romance-isekai-page-empty-copy">
              更换类型或清除筛选条件后再试。
            </p>
            <button
              type="button"
              className="romance-isekai-page-button"
              onClick={clearFilters}
            >
              清除筛选
            </button>
          </div>
        ) : (
          <div className="romance-isekai-page-grid">
            <RomanceIsekaiView
              entries={visible}
              title={design.title}
              eyebrow={design.eyebrow}
              onOpen={openEntry}
            />
          </div>
        )}

        {remaining === 0 ? null : (
          <div className="romance-isekai-page-more">
            <button
              type="button"
              className="romance-isekai-page-button"
              onClick={() => setVisibleCount((current) => current + pageSize)}
            >
              加载更多
              <ChevronDownIcon aria-hidden className="size-4" />
            </button>
            <p aria-live="polite">还有 {remaining} 部未展示。</p>
          </div>
        )}
      </section>

      <footer className="romance-isekai-page-foot">
        <p className="romance-isekai-page-foot-mark">
          <StarIcon aria-hidden className="size-3.5" />
          异次元档案
        </p>
        <p>
          共收录 {entries.length} 部作品，推荐 {recommendedTotal(entries)} 部，
          {ROMANCE_RECOMMENDATION_LABELS.recommend}标记来自站主的私人评价。
        </p>
        <a href="#isekai-top" className="romance-isekai-page-foot-link">
          回到顶部
        </a>
      </footer>
    </main>
  );
}
