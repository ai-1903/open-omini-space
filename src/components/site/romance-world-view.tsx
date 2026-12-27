"use client";

import { SearchIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import * as React from "react";

import { Input } from "@/components/ui/input";
import { RomanceCompactFilters } from "./romance-compact-filters";
import { EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";

import {
  ROMANCE_KIND_LABELS,
  type RomanceCard,
  type RomanceDesign,
  type RomanceKind,
  type RomanceRecommendation,
  type RomanceShelfDisplay,
  type RomanceStatusFilter,
} from "./romance-model";

/**
 * 「世界」主题的磁贴视图。
 *
 * 每部作品是一块纯直角磁贴，封面直接铺满，左下角用黄方块加黑矩形叠出标题贴纸，
 * 贴纸下方再以极细白描边的透明大字重复标题。网格按位置分大 / 长 / 小三档，密排
 * 拼接，进场时逐块从左侧水平甩出。
 *
 * 筛选全部使用世界主题专属的黄黑直角色块，不使用通用分段选择器的外观；筛选与
 * 搜索状态由外层书架持有。
 */

export type RomanceWorldViewProps = {
  design: RomanceDesign;
  display: RomanceShelfDisplay;
  kinds: RomanceKind[];
  kind: RomanceKind;
  kindCards: RomanceCard[];
  total: number;
  statusFilters: RomanceStatusFilter[];
  recommendedCount: number;
  visible: RomanceCard[];
  query: string;
  status: string | null;
  recommendation: RomanceRecommendation | null;
  filtersActive: boolean;
  cursor: string | null;
  loadingMore: boolean;
  loadError: string | null;
  onSwitchKind: (kind: RomanceKind) => void;
  onQueryChange: (value: string) => void;
  onStatusChange: (value: string | null) => void;
  onRecommendationChange: (value: RomanceRecommendation | null) => void;
  onClearFilters: () => void;
  onLoadMore: () => void;
  onOpen: (card: RomanceCard) => void;
};

/** 磁贴尺寸周期：大头、短块与长条交替，密排时自动拼接。 */
const TILE_SPANS = [
  "col-span-2 row-span-2",
  "col-span-1 row-span-1",
  "col-span-1 row-span-1",
  "col-span-2 row-span-1",
  "col-span-1 row-span-1",
  "col-span-1 row-span-1",
  "col-span-2 row-span-2",
  "col-span-1 row-span-1",
  "col-span-2 row-span-1",
] as const;

function tileSpan(index: number): string {
  return TILE_SPANS[index % TILE_SPANS.length];
}

function filterSignature(
  kind: RomanceKind,
  status: string | null,
  recommendation: RomanceRecommendation | null,
  query: string,
): string {
  return [kind, status ?? "", recommendation ?? "", query].join("|");
}

export function RomanceWorldView({
  design,
  kinds,
  kind,
  kindCards,
  total,
  statusFilters,
  recommendedCount,
  visible,
  query,
  status,
  recommendation,
  filtersActive,
  cursor,
  loadingMore,
  loadError,
  onSwitchKind,
  onQueryChange,
  onStatusChange,
  onRecommendationChange,
  onClearFilters,
  onLoadMore,
  onOpen,
}: RomanceWorldViewProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const trimmedQuery = query.trim();

  const stats = [
    { label: "收录", value: total },
    { label: "推荐", value: recommendedCount },
    {
      label: "题材",
      value: new Set(kindCards.flatMap((card) => card.genres)).size,
    },
  ];

  return (
    <div className="romance-world relative min-h-screen w-full">
      <div className="mx-auto w-full max-w-6xl px-4 pb-20 pt-8 sm:px-6 sm:pt-10">
        <div aria-hidden className="romance-world-band h-3 w-full" />

        <header className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            {design.eyebrow.trim() === "" ? null : (
              <p className="text-[11px] uppercase tracking-[0.3em] text-(--rw-muted)">
                {design.eyebrow}
              </p>
            )}
            <h1 className="mt-2 text-4xl font-black uppercase leading-[0.95] tracking-tight sm:text-6xl">
              {design.title}
            </h1>
            {design.subtitle.trim() === "" ? null : (
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-(--rw-muted)">
                {design.subtitle}
              </p>
            )}
          </div>

          <dl className="grid grid-cols-3 gap-2">
            {stats.map((item) => (
              <div
                key={item.label}
                className="romance-world-surface min-w-20 px-4 py-3 text-center"
              >
                <dt className="text-[10px] uppercase tracking-[0.2em] text-(--rw-muted)">
                  {item.label}
                </dt>
                <dd className="mt-1 text-2xl font-black tabular-nums">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </header>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <form
            role="search"
            className="relative w-full max-w-xs"
            onSubmit={(event) => event.preventDefault()}
          >
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-(--rw-muted)"
            />
            <Input
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder={`搜索${ROMANCE_KIND_LABELS[kind]}`}
              aria-label="搜索收录"
              className="h-9 w-full rounded-none border-0 bg-black/5 pl-8 text-(--rw-ink) placeholder:text-(--rw-muted) focus-visible:ring-1 focus-visible:ring-(--rw-accent) dark:bg-white/10"
            />
          </form>

          <RomanceCompactFilters
            variant="world"
            kind={kind}
            kindOptions={kinds.map((entry) => ({
              value: entry,
              label: ROMANCE_KIND_LABELS[entry],
            }))}
            onKindChange={onSwitchKind}
            status={status}
            statusOptions={statusFilters.map((item) => ({
              value: item.key,
              label: item.label,
            }))}
            onStatusChange={onStatusChange}
            recommendation={recommendation}
            onRecommendationChange={onRecommendationChange}
            className="sm:ml-auto"
          />
        </div>

        <div aria-hidden className="romance-world-band mt-5 h-1 w-full" />

        {kindCards.length === 0 ? (
          <p className="mt-14 text-center text-sm text-(--rw-muted)">
            该类型尚未收录内容。
          </p>
        ) : visible.length === 0 ? (
          <div className="mt-14 flex flex-col items-center gap-4 text-center">
            <p className="text-sm text-(--rw-muted)">未找到匹配的记录。</p>
            <button
              type="button"
              onClick={onClearFilters}
              data-active="true"
              className="romance-world-block px-4 py-2 text-sm"
            >
              清除筛选
            </button>
          </div>
        ) : (
          <div
            key={filterSignature(kind, status, recommendation, trimmedQuery)}
            className="romance-world-grid mt-6"
          >
            <ul className="grid auto-rows-[104px] grid-flow-row-dense grid-cols-2 gap-2 sm:auto-rows-[120px] sm:grid-cols-4 lg:grid-cols-6">
              {visible.map((card, index) => (
                <WorldTile
                  key={card.id}
                  card={card}
                  index={index}
                  reduceMotion={reduceMotion}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          </div>
        )}

        {loadError === null ? null : (
          <p className="mt-6 text-sm text-(--rw-ink)" role="alert">
            读取失败：{loadError}
          </p>
        )}

        {cursor === null ? null : (
          <div className="mt-8 flex justify-center">
            <button
              type="button"
              onClick={onLoadMore}
              disabled={loadingMore}
              className="romance-world-block px-5 py-2 text-sm"
            >
              {loadingMore ? "正在读取" : "加载更多"}
            </button>
          </div>
        )}

        {filtersActive && visible.length > 0 ? (
          <div className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={onClearFilters}
              className="text-[11px] uppercase tracking-[0.2em] text-(--rw-muted) underline-offset-4 hover:underline"
            >
              清除筛选
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* 磁贴                                                                        */

function WorldTile({
  card,
  index,
  reduceMotion,
  onOpen,
}: {
  card: RomanceCard;
  index: number;
  reduceMotion: boolean;
  onOpen: (card: RomanceCard) => void;
}) {
  return (
    <motion.li
      className={cn("min-h-0", tileSpan(index))}
      initial={
        reduceMotion ? false : { opacity: 0, x: -84, rotateY: -18, scale: 0.96 }
      }
      animate={{ opacity: 1, x: 0, rotateY: 0, scale: 1 }}
      transition={
        reduceMotion
          ? { duration: 0 }
          : {
              delay: Math.min(index * 0.045, 0.5),
              duration: 0.5,
              ease: EASE.entrance,
            }
      }
    >
      <motion.button
        type="button"
        onClick={() => onOpen(card)}
        whileTap={reduceMotion ? undefined : { scale: 0.95 }}
        transition={{ type: "spring", stiffness: 420, damping: 30 }}
        aria-label={`查看 ${card.title}`}
        className="romance-world-tile size-full text-left focus-visible:outline-none"
      >
        {card.cover === null ? (
          <span aria-hidden className="absolute inset-0 bg-(--rw-surface)" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- 封面地址由站主填写
          <img
            src={card.cover}
            alt=""
            loading="lazy"
            decoding="async"
            className="absolute inset-0 size-full object-cover"
          />
        )}

        <span className="romance-world-sticker">
          <span aria-hidden className="romance-world-sticker-yellow" />
          <span className="romance-world-sticker-black">{card.title}</span>
        </span>

        <span
          aria-hidden
          className="romance-world-outline-shade pointer-events-none absolute inset-x-0 bottom-0 h-2/5"
        />
        <span
          aria-hidden
          className="romance-world-outline pointer-events-none absolute left-3 block max-w-[calc(100%-1.5rem)] truncate text-[clamp(1.8rem,3vw,3rem)] leading-none"
        >
          {card.title}
        </span>
      </motion.button>
    </motion.li>
  );
}
