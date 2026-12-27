"use client";

import {
  BookHeartIcon,
  BookOpenIcon,
  FilmIcon,
  Gamepad2Icon,
  Loader2Icon,
  SearchIcon,
  StarIcon,
  TvIcon,
  XIcon,
} from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchRomanceEntries } from "@/lib/actions/romance";
import type { RomanceEntrySummaryContract } from "@/lib/data/collections";
import { cn } from "@/lib/utils";

import { RomanceCompactFilters } from "./romance-compact-filters";
import { RomanceDetailDialog } from "./romance-detail-dialog";
import { RomanceIsekaiPage } from "./romance-isekai-page";
import {
  ROMANCE_KIND_LABELS,
  ROMANCE_KIND_ORDER,
  romanceKindCopy,
  romanceMetaLine,
  romanceRatingLabel,
  romanceStatusFilters,
  romanceStatusMatches,
  toRomanceCard,
  type RomanceCard,
  type RomanceDesign,
  type RomanceKind,
  type RomanceRecommendation,
  type RomanceShelfDisplay,
  type RomanceStatusFilter,
} from "./romance-model";
import { RomanceWorldView } from "./romance-world-view";

/**
 * 文娱志的前台书架。
 *
 * 三个主题共用同一份数据、筛选与弹窗逻辑，只在呈现层分叉：现代与异次元是书架型
 * 排布，世界是磁贴排布。首屏列表由页面服务端交来，翻页与详情经已登记的动作读取；
 * 筛选与搜索在本地完成，书架量级有限，即时反馈优先于往返。
 */

/** 一页的条数。首屏与翻页取同一个值，游标才能接得上。 */
const PAGE_SIZE = 100;

type GenreGroup = { genre: string | null; items: RomanceCard[] };

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.trim() !== ""))];
}

/** 卡片是否命中搜索词。搜索范围是标题、创作者、状态与题材。 */
function matchesQuery(card: RomanceCard, query: string): boolean {
  const haystack = [card.title, card.creator ?? "", card.status ?? "", ...card.genres]
    .join(" ")
    .toLowerCase();

  return haystack.includes(query.toLowerCase());
}

/**
 * 按主题材分组。一张卡只进第一项题材的分组，避免同一张卡在多个分组里重复出现；
 * 无题材的进「未分类」，并固定排在最后。
 */
function groupByGenre(cards: readonly RomanceCard[]): GenreGroup[] {
  const map = new Map<string, RomanceCard[]>();

  for (const card of cards) {
    const genre = card.genres[0]?.trim() || "未分类";
    const list = map.get(genre);
    if (list) list.push(card);
    else map.set(genre, [card]);
  }

  return [...map.entries()]
    .map(([genre, items]) => ({ genre, items }))
    .sort((left, right) => {
      if (left.genre === "未分类") return 1;
      if (right.genre === "未分类") return -1;
      if (right.items.length !== left.items.length) {
        return right.items.length - left.items.length;
      }
      return left.genre.localeCompare(right.genre, "zh-Hans-CN");
    });
}

export function RomanceShelf({
  initialEntries,
  initialCursor,
  display,
  design,
}: {
  initialEntries: RomanceEntrySummaryContract[];
  initialCursor: string | null;
  display: RomanceShelfDisplay;
  design: RomanceDesign;
}) {
  const theme = design.theme;
  const isekai = theme === "isekai";

  const kinds = React.useMemo<RomanceKind[]>(
    () =>
      display.categories.length > 0
        ? display.categories
        : [...ROMANCE_KIND_ORDER],
    [display.categories],
  );

  const [entries, setEntries] = React.useState(initialEntries);
  const [cursor, setCursor] = React.useState(initialCursor);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const [kind, setKind] = React.useState<RomanceKind>(kinds[0] ?? "movie");
  const [query, setQuery] = React.useState("");
  const [status, setStatus] = React.useState<string | null>(null);
  const [genre, setGenre] = React.useState<string | null>(null);
  const [recommendation, setRecommendation] =
    React.useState<RomanceRecommendation | null>(null);

  const [selected, setSelected] = React.useState<RomanceCard | null>(null);

  const cards = React.useMemo(() => entries.map(toRomanceCard), [entries]);

  const kindCards = React.useMemo(
    () => cards.filter((card) => card.kind === kind),
    [cards, kind],
  );

  const counts = React.useMemo(() => {
    const record = Object.fromEntries(
      ROMANCE_KIND_ORDER.map((entry) => [entry, 0]),
    ) as Record<RomanceKind, number>;

    for (const card of cards) record[card.kind] += 1;
    return record;
  }, [cards]);

  const statusFilters = React.useMemo<RomanceStatusFilter[]>(
    () => romanceStatusFilters(kind, kindCards.map((card) => card.status ?? "")),
    [kind, kindCards],
  );

  const genreOptions = React.useMemo(
    () => uniqueStrings(kindCards.flatMap((card) => card.genres)),
    [kindCards],
  );

  const recommendedCount = React.useMemo(
    () =>
      kindCards.filter((card) => card.recommendation === "recommend").length,
    [kindCards],
  );

  const trimmedQuery = query.trim();

  const visible = React.useMemo(
    () =>
      kindCards.filter((card) => {
        if (status !== null && !romanceStatusMatches(card.status, status)) {
          return false;
        }
        if (recommendation !== null && card.recommendation !== recommendation) {
          return false;
        }
        if (genre !== null && !card.genres.includes(genre)) return false;
        if (trimmedQuery !== "" && !matchesQuery(card, trimmedQuery)) return false;
        return true;
      }),
    [genre, kindCards, recommendation, status, trimmedQuery],
  );

  const groups = React.useMemo<GenreGroup[]>(() => {
    if (!display.showTags || genre !== null) {
      return [{ genre: null, items: visible }];
    }

    return groupByGenre(visible);
  }, [display.showTags, genre, visible]);

  const filtersActive =
    status !== null ||
    genre !== null ||
    recommendation !== null ||
    trimmedQuery !== "";

  function switchKind(next: RomanceKind) {
    if (next === kind) return;
    setKind(next);
    setStatus(null);
    setGenre(null);
    setRecommendation(null);
  }

  function clearFilters() {
    setQuery("");
    setStatus(null);
    setGenre(null);
    setRecommendation(null);
  }

  async function loadMore() {
    if (cursor === null || loadingMore) return;

    setLoadingMore(true);
    setLoadError(null);

    const result = await fetchRomanceEntries({
      in: { scope: "site" },
      limit: PAGE_SIZE,
      cursor,
    });

    setLoadingMore(false);

    if (!result.ok) {
      setLoadError(result.message);
      return;
    }

    setEntries((previous) => {
      const seen = new Set(previous.map((entry) => entry.id));
      const additions = result.data.items.map((entry) =>
        toRomanceCard({
          ...entry,
          updatedAt:
            entry.updatedAt instanceof Date
              ? entry.updatedAt.toISOString()
              : entry.updatedAt,
        }),
      );

      return [...previous, ...additions.filter((entry) => !seen.has(entry.id))];
    });
    setCursor(result.data.nextCursor);
  }

  const activeKindIndex = kinds.indexOf(kind);
  const intro = romanceKindCopy(kind, design);
  const kindLabel = ROMANCE_KIND_LABELS[kind];
  const collectionOrdinal = String(Math.max(activeKindIndex, 0) + 1).padStart(
    2,
    "0",
  );

  if (theme === "isekai") {
    return (
      <>
        <RomanceIsekaiPage
          entries={entries}
          design={design}
          onOpenEntry={(entry) => setSelected(toRomanceCard(entry))}
        />

        <RomanceDetailDialog
          card={selected}
          display={display}
          theme={theme}
          onClose={() => setSelected(null)}
        />
      </>
    );
  }

  if (theme === "world") {
    return (
      <>
        <RomanceWorldView
          design={design}
          display={display}
          kinds={kinds}
          kind={kind}
          kindCards={kindCards}
          total={cards.length}
          statusFilters={statusFilters}
          recommendedCount={recommendedCount}
          visible={visible}
          query={query}
          status={status}
          recommendation={recommendation}
          filtersActive={filtersActive}
          cursor={cursor}
          loadingMore={loadingMore}
          loadError={loadError}
          onSwitchKind={switchKind}
          onQueryChange={setQuery}
          onStatusChange={setStatus}
          onRecommendationChange={setRecommendation}
          onClearFilters={clearFilters}
          onLoadMore={() => void loadMore()}
          onOpen={(card) => setSelected(card)}
        />

        <RomanceDetailDialog
          card={selected}
          display={display}
          theme="world"
          onClose={() => setSelected(null)}
        />
      </>
    );
  }

  return (
    <div
      className={cn(
        "mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 sm:py-14 md:px-8",
        isekai && "romance-isekai relative",
      )}
    >
      {isekai ? (
        <div
          aria-hidden
          className="romance-isekai-backdrop pointer-events-none absolute inset-0 -z-10"
        />
      ) : null}

      <div className="flex flex-col md:flex-row md:gap-10">
        <aside className="mb-8 md:mb-0 md:w-52 md:shrink-0 md:self-start md:pr-2 lg:sticky lg:top-24">
          <div className="flex items-center gap-3 md:mb-6">
            <div
              aria-hidden
              className={cn(
                "h-8 w-1 rounded-full",
                isekai ? "bg-(--ri-accent)" : "bg-primary",
              )}
            />
            <div>
              <h1 className="text-2xl font-bold leading-none tracking-tight text-foreground">
                {design.title}
              </h1>
              {design.eyebrow.trim() === "" ? null : (
                <p
                  className={cn(
                    "mt-1.5 text-[10px] uppercase tracking-[0.22em] text-muted-foreground",
                    isekai && "romance-isekai-accent",
                  )}
                >
                  {design.eyebrow}
                </p>
              )}
            </div>
          </div>

          {design.subtitle.trim() === "" ? null : (
            <p className="mb-4 hidden text-xs leading-relaxed text-muted-foreground md:block">
              {design.subtitle}
            </p>
          )}

          <p className="mb-2 hidden pl-2 text-[10px] uppercase tracking-[0.18em] text-muted-foreground md:block">
            馆藏
          </p>
          <nav
            aria-label="文娱志类型"
            className="-mx-1 flex flex-row gap-1 overflow-x-auto px-1 pb-1 md:mx-0 md:flex-col md:overflow-visible md:px-0 md:pb-0"
          >
            {kinds.map((entry) => {
              const active = entry === kind;
              return (
                <button
                  key={entry}
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => switchKind(entry)}
                  className={cn(
                    "flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    active
                      ? "bg-primary font-medium text-primary-foreground"
                      : "text-foreground/80 hover:bg-muted/60",
                  )}
                >
                  <span className="inline-flex size-4 shrink-0 items-center justify-center">
                    {entry === "movie" ? (
                      <FilmIcon aria-hidden className="size-4" />
                    ) : entry === "novel" ? (
                      <BookOpenIcon aria-hidden className="size-4" />
                    ) : entry === "anime" ? (
                      <TvIcon aria-hidden className="size-4" />
                    ) : (
                      <Gamepad2Icon aria-hidden className="size-4" />
                    )}
                  </span>
                  <span className="flex-1 text-left whitespace-nowrap">
                    {ROMANCE_KIND_LABELS[entry]}
                  </span>
                  <span className="text-[11px] tabular-nums opacity-60">
                    {counts[entry]}
                  </span>
                </button>
              );
            })}
          </nav>

          {display.showTags ? (
            <p className="mt-6 hidden text-xs leading-relaxed text-muted-foreground md:block">
              按题材分组呈现。搜索与筛选只影响当前类型。
            </p>
          ) : null}
        </aside>

        <section className="min-w-0 flex-1">
          <header key={kind} className="mb-6 animate-fade-in">
            <p
              className={cn(
                "mb-1.5 text-[11px] font-semibold uppercase tracking-[0.22em] text-primary",
                isekai && "romance-isekai-accent",
              )}
            >
              Collection · {collectionOrdinal}
            </p>
            <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
              {kindLabel}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">{intro}</p>
          </header>

          <div className="mb-7 flex flex-wrap items-baseline gap-x-7 gap-y-2 text-sm text-muted-foreground">
            <span className="flex items-baseline gap-2">
              <span
                className={cn(
                  "text-base font-semibold tabular-nums",
                  isekai ? "text-(--ri-accent)" : "text-primary",
                )}
              >
                {kindCards.length}
              </span>
              条收录
            </span>
            <span className="flex items-baseline gap-2">
              <span
                className={cn(
                  "text-base font-semibold tabular-nums",
                  isekai ? "text-(--ri-accent)" : "text-primary",
                )}
              >
                {recommendedCount}
              </span>
              条推荐
            </span>
            {display.showTags ? (
              <span className="flex items-baseline gap-2">
                <span
                  className={cn(
                    "text-base font-semibold tabular-nums",
                    isekai ? "text-(--ri-accent)" : "text-primary",
                  )}
                >
                  {genreOptions.length}
                </span>
                个题材
              </span>
            ) : null}
          </div>

          <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
            <form
              role="search"
              className="relative w-full max-w-sm"
              onSubmit={(event) => event.preventDefault()}
            >
              <SearchIcon
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={`搜索${kindLabel}的标题、创作者或题材`}
                aria-label={`搜索${kindLabel}收录`}
                className="h-9 bg-card pl-9"
              />
              {trimmedQuery === "" ? null : (
                <button
                  type="button"
                  aria-label="清除搜索"
                  onClick={() => setQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              )}
            </form>

            <RomanceCompactFilters
              kind={kind}
              kindOptions={kinds.map((entry) => ({
                value: entry,
                label: ROMANCE_KIND_LABELS[entry],
              }))}
              onKindChange={switchKind}
              status={status}
              statusOptions={statusFilters.map((item) => ({
                value: item.key,
                label: item.label,
              }))}
              onStatusChange={setStatus}
              recommendation={recommendation}
              onRecommendationChange={setRecommendation}
              showKind={false}
              className="ml-auto max-w-full"
            />
          </div>

          {entries.length === 0 ? (
            <div className="rounded-xl bg-card px-6 py-16 text-center">
              <BookHeartIcon
                aria-hidden
                className="mx-auto size-10 text-muted-foreground/40"
              />
              <p className="mt-4 text-sm text-muted-foreground">
                书架尚未收录内容。
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground/80">
                收录内容发布后会显示在书架中。
              </p>
            </div>
          ) : visible.length === 0 ? (
            <div className="rounded-xl bg-card px-6 py-16 text-center">
              <p className="text-sm text-muted-foreground">未找到匹配的记录。</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={clearFilters}
              >
                清除筛选
              </Button>
            </div>
          ) : (
            <div
              key={`${kind}-${status ?? ""}-${genre ?? ""}-${
                recommendation ?? ""
              }-${trimmedQuery}`}
              className="space-y-12"
            >
              {groups.map((group) => (
                <section key={group.genre ?? "all"}>
                  {group.genre === null ? null : (
                    <div className="mb-5 flex items-center gap-3">
                      <h3 className="text-base font-semibold text-foreground">
                        {group.genre}
                      </h3>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {group.items.length}
                      </span>
                      <div aria-hidden className="h-px flex-1 bg-border/60" />
                    </div>
                  )}

                  <ul className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                    {group.items.map((card) => (
                      <li key={card.id} className="animate-fade-in">
                        <ShelfCard
                          card={card}
                          display={display}
                          onOpen={() => setSelected(card)}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {loadError === null ? null : (
            <p className="mt-6 text-sm text-destructive" role="alert">
              读取失败：{loadError}
            </p>
          )}

          {cursor === null ? null : (
            <div className="mt-8 flex justify-center">
              <Button
                type="button"
                variant="outline"
                onClick={() => void loadMore()}
                disabled={loadingMore}
              >
                {loadingMore ? (
                  <>
                    <Loader2Icon
                      aria-hidden
                      className="size-4 animate-spin"
                      data-icon="inline-start"
                    />
                    正在读取
                  </>
                ) : (
                  "加载更多"
                )}
              </Button>
            </div>
          )}

          {filtersActive && entries.length > 0 && visible.length > 0 ? (
            <div className="mt-8 flex justify-center">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearFilters}
              >
                清除筛选
              </Button>
            </div>
          ) : null}
        </section>
      </div>

      <RomanceDetailDialog
        card={selected}
        display={display}
        theme={theme}
        onClose={() => setSelected(null)}
      />
    </div>
  );
}

/* 筛选                                                                        */

/* 卡片                                                                        */

function ShelfCard({
  card,
  display,
  onOpen,
}: {
  card: RomanceCard;
  display: RomanceShelfDisplay;
  onOpen: () => void;
}) {
  /* 列表图位：竖版优先，只有横版时按 3:4 裁切；两图皆无走渐变占位。 */
  const cover = card.portraitCover ?? card.cover;
  const meta = romanceMetaLine(card);
  const rating = display.showRating ? romanceRatingLabel(card.rating) : null;
  const statusLabel = display.showProgress ? card.status : null;
  const year = card.year === null ? null : String(card.year);
  const trailing = year ?? "";
  const hoverText = [
    rating === null ? null : `评分 ${rating}`,
    card.production.length > 0 ? card.production.join(" / ") : null,
    card.genres.length > 0 ? card.genres.slice(0, 3).join(" / ") : null,
    meta === "" ? null : meta,
  ]
    .filter((part): part is string => part !== null && part !== "")
    .join(" · ");

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`查看 ${card.title}`}
      className="group w-full text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
    >
      {/* 封面：与参考站一致的 3:4 圆角块，悬停只做合成属性。 */}
      <div className="relative mb-3 aspect-[3/4] overflow-hidden rounded-lg bg-muted shadow-sm transition-shadow duration-300 group-hover:shadow-xl">
        {cover === null ? (
          <div className="flex size-full items-center justify-center bg-gradient-to-br from-primary/30 via-primary/20 to-primary/5 p-3">
            <p className="line-clamp-4 text-center text-xs font-semibold text-foreground">
              {card.title}
            </p>
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- 封面地址由站主填写，可能是站外地址
          <img
            src={cover}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        )}

        {card.recommendation === null ? null : (
          <div
            className={cn(
              "absolute right-2 top-2 flex size-6 items-center justify-center rounded-full",
              card.recommendation === "recommend"
                ? "bg-success text-success-foreground"
                : card.recommendation === "negative"
                  ? "bg-caution text-caution-foreground"
                  : "bg-neutral text-neutral-foreground",
            )}
          >
            <StarIcon aria-hidden className="size-3 fill-current" />
          </div>
        )}

        {statusLabel === null ? null : (
          <span className="absolute bottom-2 left-2 rounded-full bg-background/85 px-2 py-0.5 text-[10px] font-medium text-foreground backdrop-blur-sm">
            {statusLabel}
          </span>
        )}

        {hoverText === "" ? null : (
          <div className="pointer-events-none absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/90 via-black/50 to-transparent p-3 opacity-0 transition-opacity duration-300 group-hover:opacity-100 group-focus-visible:opacity-100">
            <p className="line-clamp-4 text-xs leading-relaxed text-white/90">
              {hoverText}
            </p>
          </div>
        )}
      </div>

      {/* 标题与作者 / 年份 / 评分：参考站同为两行固定高度，网格行不参差。 */}
      <div className="min-h-[3.5rem] space-y-1">
        <h4 className="line-clamp-2 text-sm font-medium leading-snug text-foreground transition-colors group-hover:text-primary">
          {card.title}
        </h4>
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="line-clamp-1 flex-1">
            {card.creator ?? "未标注"}
          </span>
          {trailing === "" ? null : (
            <span className="shrink-0 tabular-nums">{trailing}</span>
          )}
        </div>
      </div>
    </button>
  );
}
