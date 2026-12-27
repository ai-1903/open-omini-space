"use client";

import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleDotIcon,
  FilmIcon,
  Gamepad2Icon,
  SlidersHorizontalIcon,
  StarIcon,
  TvIcon,
} from "lucide-react";
import * as React from "react";

import { FilterCapsule } from "@/components/ui/filter-capsule";
import { MobileSheet, MobileSheetSelectRow } from "@/components/ui/mobile-sheet";
import { cn } from "@/lib/utils";
import {
  ROMANCE_RECOMMENDATION_LABELS,
  ROMANCE_RECOMMENDATION_ORDER,
  type RomanceKind,
  type RomanceRecommendation,
} from "./romance-model";

export type RomanceCompactKindOption = {
  value: RomanceKind;
  label: string;
};

export type RomanceCompactStatusOption = {
  value: string;
  label: string;
};

type RomanceCompactFiltersProps = {
  kind: RomanceKind;
  kindOptions: readonly RomanceCompactKindOption[];
  onKindChange: (kind: RomanceKind) => void;
  status: string | null;
  statusOptions: readonly RomanceCompactStatusOption[];
  onStatusChange: (status: string | null) => void;
  recommendation: RomanceRecommendation | null;
  onRecommendationChange: (recommendation: RomanceRecommendation | null) => void;
  /**
   * 桌面是否显示类型胶囊。左侧已有分类导航的页面传 false，避免同一件事出现两次。
   */
  showKind?: boolean;
  /** 世界主题的黄黑变量作用域。 */
  variant?: "default" | "world";
  className?: string;
};

const KIND_ICONS: Record<RomanceKind, React.ReactNode> = {
  movie: <FilmIcon aria-hidden className="size-4" />,
  novel: <BookOpenIcon aria-hidden className="size-4" />,
  anime: <TvIcon aria-hidden className="size-4" />,
  game: <Gamepad2Icon aria-hidden className="size-4" />,
};

/**
 * 前台筛选。
 *
 * 桌面：一行靠右的胶囊下拉（图标 + 当前值 + 箭头），点开 iOS 风菜单，选中即应用。
 * 移动：只留一个「筛选」胶囊，打开全高底部抽屉；抽屉内是类型/状态/评价三行下拉
 * 选项卡，确认后应用，取消还原。
 */
export function RomanceCompactFilters({
  kind,
  kindOptions,
  onKindChange,
  status,
  statusOptions,
  onStatusChange,
  recommendation,
  onRecommendationChange,
  showKind = true,
  variant = "default",
  className,
}: RomanceCompactFiltersProps) {
  const statusChoices = [
    { value: "all", label: "全部" },
    ...statusOptions.map((option) => ({
      value: option.value,
      label: option.label,
    })),
  ];
  const recommendationChoices = [
    { value: "all", label: "全部" },
    ...ROMANCE_RECOMMENDATION_ORDER.map((value) => ({
      value,
      label: ROMANCE_RECOMMENDATION_LABELS[value],
    })),
  ];
  const kindChoices = kindOptions.map((option) => ({
    value: option.value,
    label: option.label,
  }));

  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState<
    "kind" | "status" | "recommendation" | null
  >("kind");
  const [draft, setDraft] = React.useState({
    kind,
    status: status ?? "all",
    recommendation: recommendation ?? "all",
  });

  function openSheet() {
    setDraft({
      kind,
      status: status ?? "all",
      recommendation: recommendation ?? "all",
    });
    setExpanded("kind");
    setSheetOpen(true);
  }

  function confirmSheet() {
    onKindChange(draft.kind);
    onStatusChange(draft.status === "all" ? null : draft.status);
    onRecommendationChange(
      draft.recommendation === "all"
        ? null
        : (draft.recommendation as RomanceRecommendation),
    );
    setSheetOpen(false);
  }

  return (
    <div
      className={cn(
        "flex min-w-0 items-center justify-end",
        variant === "world" && "romance-world",
        className,
      )}
    >
      {/* 桌面：一排靠右的胶囊下拉；左栏已有分类导航时不再重复类型。 */}
      <div className="hidden flex-wrap items-center justify-end gap-2 md:flex">
        {showKind ? (
          <FilterCapsule
            icon={KIND_ICONS[kind]}
            value={kind}
            options={kindChoices}
            onChange={(next) => onKindChange(next as RomanceKind)}
            ariaLabel="按类型筛选"
          />
        ) : null}
        <FilterCapsule
          icon={<CircleDotIcon aria-hidden className="size-4" />}
          value={status ?? "all"}
          options={statusChoices}
          onChange={(next) => onStatusChange(next === "all" ? null : next)}
          ariaLabel="按状态筛选"
        />
        <FilterCapsule
          icon={<StarIcon aria-hidden className="size-4" />}
          value={recommendation ?? "all"}
          options={recommendationChoices}
          onChange={(next) =>
            onRecommendationChange(
              next === "all" ? null : (next as RomanceRecommendation),
            )
          }
          ariaLabel="按评价筛选"
        />
      </div>

      {/* 移动：单个「筛选」胶囊 + 全高底部抽屉。 */}
      <button
        type="button"
        onClick={openSheet}
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm text-foreground md:hidden"
      >
        <SlidersHorizontalIcon
          aria-hidden
          className="size-4 text-muted-foreground"
        />
        筛选
        <ChevronDownIcon
          aria-hidden
          className="size-3.5 text-muted-foreground"
        />
      </button>

      <MobileSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title="筛选"
        description="选择类型、状态与评价"
        cancelLabel="取消"
        onCancel={() => setSheetOpen(false)}
        confirm={{
          label: "完成",
          icon: <CheckIcon aria-hidden className="size-5" />,
          onConfirm: confirmSheet,
        }}
        className="h-[85dvh] max-h-[85dvh]"
      >
        <div
          className={cn(
            "overflow-hidden rounded-2xl border border-border",
            variant === "world" && "romance-world",
          )}
        >
          <MobileSheetSelectRow
            label="类型"
            value={draft.kind}
            options={kindChoices}
            onChange={(value) =>
              setDraft((current) => ({
                ...current,
                kind: value as RomanceKind,
              }))
            }
            open={expanded === "kind"}
            onOpenChange={(next) => setExpanded(next ? "kind" : null)}
          />
          <MobileSheetSelectRow
            label="状态"
            value={draft.status}
            options={statusChoices}
            onChange={(value) =>
              setDraft((current) => ({ ...current, status: value }))
            }
            open={expanded === "status"}
            onOpenChange={(next) => setExpanded(next ? "status" : null)}
          />
          <MobileSheetSelectRow
            label="评价"
            value={draft.recommendation}
            options={recommendationChoices}
            onChange={(value) =>
              setDraft((current) => ({ ...current, recommendation: value }))
            }
            open={expanded === "recommendation"}
            onOpenChange={(next) => setExpanded(next ? "recommendation" : null)}
          />
        </div>
      </MobileSheet>
    </div>
  );
}
