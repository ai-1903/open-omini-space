"use client";

import { SearchIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { Input } from "@/components/ui/input";
import { SegmentedPicker } from "@/components/ui/segmented-picker";
import { EASE, motionDurationMs } from "@/lib/motion";
import { cn } from "@/lib/utils";

import {
  ROMANCE_KIND_LABELS,
  ROMANCE_KIND_ORDER,
  ROMANCE_RECOMMENDATION_LABELS,
  ROMANCE_RECOMMENDATION_ORDER,
  type RomanceKind,
  type RomanceRecommendation,
} from "./romance-model";

/**
 * 浪漫绮绘书架的筛选栏（纯受控）。
 *
 * 筛选值全部由调用方持有；组件只负责排布、移动端的展开与无障碍语义。类型与评价
 * 用共享分段选择器（桌面加宽、窄屏通栏），状态在默认主题用行内选择器、世界主题用
 * 黄黑直角色块，题材是横向滚动的直角色块。移动端把状态 / 评价 / 题材收进可折叠
 * 面板，类型与搜索常驻。
 */

export type RomanceFilterKindOption = {
  value: RomanceKind;
  label: string;
};

export type RomanceFilterStatusOption = {
  value: string;
  label: string;
};

export type RomanceFilterBarProps = {
  /** 当前类型（电影 / 小说 / 动漫 / 游戏）。 */
  kind: RomanceKind;
  onKindChange: (kind: RomanceKind) => void;
  /** 类型选项；省略时用模型里的四种与中文标签。 */
  kindOptions?: readonly RomanceFilterKindOption[];
  /** 状态筛选键，null 表示全部。 */
  status: string | null;
  onStatusChange: (status: string | null) => void;
  /** 状态候选项（含自定义值）；由书架按当前类型给出。 */
  statusOptions: readonly RomanceFilterStatusOption[];
  /** 评价筛选，null 表示全部。 */
  recommendation: RomanceRecommendation | null;
  onRecommendationChange: (recommendation: RomanceRecommendation | null) => void;
  /** 题材候选。 */
  genreOptions: readonly string[];
  /** 已选题材（多选）。 */
  genres: readonly string[];
  onGenresChange: (genres: string[]) => void;
  search: string;
  onSearchChange: (value: string) => void;
  /** 清空全部筛选（含搜索）。 */
  onClear?: () => void;
  theme?: "default" | "world";
  className?: string;
};

const ENTER_S = motionDurationMs("--duration-slow", 300) / 1000;
const EXIT_S = motionDurationMs("--duration-base", 200) / 1000;
const SPRING = { type: "spring", stiffness: 380, damping: 34 } as const;

const DEFAULT_KIND_OPTIONS: readonly RomanceFilterKindOption[] =
  ROMANCE_KIND_ORDER.map((value) => ({
    value,
    label: ROMANCE_KIND_LABELS[value],
  }));

const RECOMMENDATION_OPTIONS = [
  { value: "all", label: "全部" },
  ...ROMANCE_RECOMMENDATION_ORDER.map((value) => ({
    value,
    label: ROMANCE_RECOMMENDATION_LABELS[value],
  })),
] as const;

export function RomanceFilterBar({
  kind,
  onKindChange,
  kindOptions = DEFAULT_KIND_OPTIONS,
  status,
  onStatusChange,
  statusOptions,
  recommendation,
  onRecommendationChange,
  genreOptions,
  genres,
  onGenresChange,
  search,
  onSearchChange,
  onClear,
  theme = "default",
  className,
}: RomanceFilterBarProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const [panelOpen, setPanelOpen] = React.useState(false);

  const world = theme === "world";
  const activeCount =
    (status === null ? 0 : 1) +
    (recommendation === null ? 0 : 1) +
    genres.length +
    (search.trim() === "" ? 0 : 1);

  const statusChoices: RomanceFilterStatusOption[] = [
    { value: "all", label: "全部" },
    ...statusOptions,
  ];

  function toggleGenre(genre: string) {
    onGenresChange(
      genres.includes(genre)
        ? genres.filter((item) => item !== genre)
        : [...genres, genre],
    );
  }

  /* 类型与搜索 */
  const kindPicker = (
    <div className="romance-filter-segmented romance-filter-kind">
      <SegmentedPicker
        fullWidth
        variant={world ? "world" : "default"}
        minSegmentWidth="4.5rem"
        ariaLabel="按类型筛选"
        value={kind}
        onChange={onKindChange}
        options={kindOptions.map((option) => ({
          value: option.value,
          label: option.label,
        }))}
      />
    </div>
  );

  const searchField = (
    <form
      role="search"
      className="romance-filter-search"
      onSubmit={(event) => event.preventDefault()}
    >
      <SearchIcon aria-hidden className="romance-filter-search-icon" />
      <Input
        value={search}
        onChange={(event) => onSearchChange(event.target.value)}
        placeholder={`搜索${ROMANCE_KIND_LABELS[kind]}的标题、创作者或题材`}
        aria-label="搜索收录"
        className="romance-filter-search-input"
      />
      {search === "" ? null : (
        <button
          type="button"
          aria-label="清除搜索"
          onClick={() => onSearchChange("")}
          className="romance-filter-search-clear"
        >
          <XIcon aria-hidden />
        </button>
      )}
    </form>
  );

  /* 评价 */
  const recommendationPicker = (
    <div className="romance-filter-segmented romance-filter-recommendation">
      <SegmentedPicker
        fullWidth
        variant={world ? "world" : "default"}
        minSegmentWidth="4rem"
        ariaLabel="按评价筛选"
        value={recommendation ?? "all"}
        onChange={(next) =>
          onRecommendationChange(
            next === "all" ? null : (next as RomanceRecommendation),
          )
        }
        options={RECOMMENDATION_OPTIONS}
      />
    </div>
  );

  /* 状态 */
  const statusPicker = world ? (
    <div className="romance-filter-blocks" role="group" aria-label="按状态筛选">
      <span className="romance-filter-blocks-caption">状态</span>
      {statusChoices.map((option) => {
        const value = option.value === "all" ? null : option.value;
        const active = status === value;

        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            data-active={active ? "true" : "false"}
            onClick={() => onStatusChange(value)}
            className="romance-filter-block"
          >
            {option.label}
          </button>
        );
      })}
    </div>
  ) : (
    <div className="romance-filter-segmented romance-filter-status">
      <SegmentedPicker
        fullWidth
        minSegmentWidth="3.5rem"
        ariaLabel="按状态筛选"
        value={status ?? "all"}
        onChange={(next) => onStatusChange(next === "all" ? null : next)}
        options={statusChoices}
      />
    </div>
  );

  /* 题材 */
  const genrePicker =
    genreOptions.length === 0 ? null : (
      <div className="romance-filter-blocks" role="group" aria-label="按题材筛选">
        <span className="romance-filter-blocks-caption">题材</span>
        <div className="romance-filter-scroll">
          {genreOptions.map((genre) => {
            const active = genres.includes(genre);

            return (
              <button
                key={genre}
                type="button"
                aria-pressed={active}
                data-active={active ? "true" : "false"}
                onClick={() => toggleGenre(genre)}
                className="romance-filter-block"
              >
                {genre}
              </button>
            );
          })}
        </div>
      </div>
    );

  return (
    <div
      className={cn(
        "romance-filter-bar",
        world && "romance-filter-world",
        className,
      )}
      data-romance-filter-theme={theme}
    >
      <div className="romance-filter-top">
        {kindPicker}
        {searchField}
      </div>

      <div className="romance-filter-main">
        {recommendationPicker}
        <div className="romance-filter-secondary">
          {statusPicker}
          {genrePicker}
        </div>

        {onClear !== undefined && activeCount > 0 ? (
          <button
            type="button"
            onClick={onClear}
            className="romance-filter-clear"
          >
            清除筛选
          </button>
        ) : null}
      </div>

      <div className="romance-filter-mobile">
        <button
          type="button"
          aria-expanded={panelOpen}
          aria-controls="romance-filter-panel"
          onClick={() => setPanelOpen((previous) => !previous)}
          className="romance-filter-toggle"
        >
          <SlidersHorizontalIcon aria-hidden className="romance-filter-toggle-icon" />
          筛选
          {activeCount === 0 ? null : (
            <span className="romance-filter-toggle-count">{activeCount}</span>
          )}
        </button>

        <AnimatePresence initial={false}>
          {panelOpen ? (
            <motion.div
              key="panel"
              id="romance-filter-panel"
              initial={reduceMotion ? false : { height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={
                reduceMotion
                  ? { opacity: 0 }
                  : {
                      height: 0,
                      opacity: 0,
                      transition: { duration: EXIT_S, ease: EASE.exit },
                    }
              }
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { ...SPRING, opacity: { duration: ENTER_S } }
              }
              className="romance-filter-panel"
            >
              {recommendationPicker}
              {statusPicker}
              {genrePicker}
              {onClear !== undefined && activeCount > 0 ? (
                <button
                  type="button"
                  onClick={onClear}
                  className="romance-filter-clear"
                >
                  清除筛选
                </button>
              ) : null}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}
