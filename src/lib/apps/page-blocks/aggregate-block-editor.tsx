"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  ListChecksIcon,
  Loader2Icon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Switch } from "@/components/ui/switch";
import {
  fetchAggregatePickerItems,
  fetchAggregateTaxonomy,
  type AggregatePickerItem,
  type AggregateTaxonomyOption,
} from "@/lib/actions/page-aggregate";

import {
  MAX_AGGREGATE_CATEGORY_IDS,
  MAX_AGGREGATE_ITEM_IDS,
  MAX_AGGREGATE_LIMIT,
  MIN_AGGREGATE_LIMIT,
} from "./values";
import type {
  PageAggregateBlock,
  PageAggregateLayout,
  PageAggregateMode,
  PageAggregateShow,
  PageAggregateSort,
  PageAggregateSource,
} from "./contract";
import { ContentPicker } from "./content-picker";

/**
 * 内容列表块的后台编辑。
 *
 * 数据源、选择方式、排序、数量、布局与显示项全部写回块值；手动选择用内容选择
 * 弹窗，按分类或专题选择用多选清单。取值只来自 props.block，本组件不另存副本。
 *
 * 手动选择时排序不生效：作者挑选的先后就是显示顺序，因此数量取已选条数。
 * 按分类或专题自动选择时才开放排序与数量。
 */

const SOURCE_OPTIONS: readonly { value: PageAggregateSource; label: string }[] = [
  { value: "article", label: "文章" },
  { value: "essay", label: "随笔" },
  { value: "bookshelf", label: "阅读书架" },
];

const MODE_OPTIONS: readonly { value: PageAggregateMode; label: string }[] = [
  { value: "manual", label: "手动选择" },
  { value: "category", label: "按分类或专题" },
];

const SORT_OPTIONS: readonly { value: PageAggregateSort; label: string }[] = [
  { value: "newest", label: "最新" },
  { value: "oldest", label: "最旧" },
  { value: "most-liked", label: "点赞最多" },
];

const LAYOUT_OPTIONS: readonly { value: PageAggregateLayout; label: string }[] = [
  { value: "list", label: "列表" },
  { value: "card", label: "卡片" },
  { value: "home-list", label: "首页精简" },
];

const LAYOUT_LABEL_MAP: Record<PageAggregateLayout, string> = {
  list: "列表",
  card: "卡片",
  "home-list": "首页精简",
};

const SORT_LABEL_MAP: Record<PageAggregateSort, string> = {
  newest: "最新",
  oldest: "最旧",
  "most-liked": "点赞最多",
};

const SHOW_LABELS: { key: keyof PageAggregateShow; label: string }[] = [
  { key: "cover", label: "封面" },
  { key: "excerpt", label: "摘要" },
  { key: "date", label: "日期" },
  { key: "category", label: "归属" },
  { key: "likes", label: "点赞数" },
];

type TaxonomyState = {
  source: PageAggregateSource;
  items: AggregateTaxonomyOption[];
  failed: boolean;
};

type SelectedState = {
  key: string;
  items: AggregatePickerItem[];
};

function selectedKeyOf(block: PageAggregateBlock): string {
  return `${block.source}:${block.itemIds.join(",")}`;
}

export function AggregateBlockEditor({
  block,
  onChange,
}: {
  block: PageAggregateBlock;
  onChange: (next: PageAggregateBlock) => void;
}) {
  const baseId = `aggregate-block-${block.id}`;
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  const [taxonomy, setTaxonomy] = React.useState<TaxonomyState | null>(null);
  const [selected, setSelected] = React.useState<SelectedState | null>(null);

  const isBookshelf = block.source === "bookshelf";
  const taxonomyName =
    block.source === "article"
      ? "分类"
      : block.source === "essay"
        ? "专题"
        : "书架";
  const taxonomyReady = taxonomy !== null && taxonomy.source === block.source;
  const selectedKey = selectedKeyOf(block);
  const blockSource = block.source;
  const blockItemIds = block.itemIds;
  const selectedReady =
    selected !== null && selected.key === selectedKey;

  React.useEffect(() => {
    let alive = true;

    void (async () => {
      const result = await fetchAggregateTaxonomy({ for: block.source });
      if (!alive) return;

      setTaxonomy({
        source: block.source,
        items: result.ok ? result.data : [],
        failed: !result.ok,
      });
    })();

    return () => {
      alive = false;
    };
  }, [block.source]);

  React.useEffect(() => {
    if (blockItemIds.length === 0 || blockSource === "bookshelf") return;

    let alive = true;

    void (async () => {
      const result = await fetchAggregatePickerItems({
        for: blockSource,
        in: blockItemIds,
      });
      if (!alive) return;

      setSelected({
        key: `${blockSource}:${blockItemIds.join(",")}`,
        items: result.ok ? result.data : [],
      });
    })();

    return () => {
      alive = false;
    };
  }, [blockSource, blockItemIds]);

  function patch(next: Partial<PageAggregateBlock>): void {
    onChange({ ...block, ...next });
  }

  function changeSource(source: PageAggregateSource): void {
    onChange({
      ...block,
      source,
      mode: source === "bookshelf" ? "category" : block.mode,
      itemIds: [],
      categoryIds: [],
      shelfIds: source === "bookshelf" ? block.shelfIds ?? [] : undefined,
      showBackdrop: source === "bookshelf" ? (block.showBackdrop ?? true) : block.showBackdrop,
    });
  }

  function changeMode(mode: PageAggregateMode): void {
    onChange({
      ...block,
      mode,
      itemIds: mode === "manual" ? block.itemIds : [],
      categoryIds: mode === "manual" ? [] : block.categoryIds,
    });
  }

  function toggleCategory(id: string): void {
    if (isBookshelf) {
      const current = block.shelfIds ?? [];
      const picked = current.includes(id);
      if (!picked && current.length >= MAX_AGGREGATE_CATEGORY_IDS) return;
      patch({
        shelfIds: picked
          ? current.filter((entry) => entry !== id)
          : [...current, id],
      });
      return;
    }

    const picked = block.categoryIds.includes(id);

    if (!picked && block.categoryIds.length >= MAX_AGGREGATE_CATEGORY_IDS) {
      return;
    }

    patch({
      categoryIds: picked
        ? block.categoryIds.filter((entry) => entry !== id)
        : [...block.categoryIds, id],
    });
  }

  function moveItem(index: number, offset: -1 | 1): void {
    const target = index + offset;
    if (target < 0 || target >= block.itemIds.length) return;

    const next = [...block.itemIds];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);

    patch({ itemIds: next });
  }

  function removeItem(id: string): void {
    const itemIds = block.itemIds.filter((entry) => entry !== id);

    patch({
      itemIds,
      limit: Math.min(Math.max(itemIds.length, MIN_AGGREGATE_LIMIT), MAX_AGGREGATE_LIMIT),
    });
  }

  const missingCount = block.itemIds.length - (selected?.items.length ?? 0);
  const activeFilterIds = isBookshelf
    ? (block.shelfIds ?? [])
    : block.categoryIds;
  const showBackdrop = block.showBackdrop ?? true;

  const summaryParts = isBookshelf
    ? [
        "数据源：阅读书架",
        activeFilterIds.length === 0
          ? "范围：全部书架"
          : `已选 ${activeFilterIds.length} 个书架`,
        showBackdrop ? "含渐变背景" : "无渐变背景",
        block.common?.width === "full" ? "通栏横向滑动" : "版心内展示",
      ]
    : [
        `布局：${LAYOUT_LABEL_MAP[block.layout]}`,
        block.mode === "category" ? `排序：${SORT_LABEL_MAP[block.sort]}` : null,
        block.mode === "category" ? `最多 ${block.limit} 条` : null,
        block.mode === "category" && activeFilterIds.length === 0
          ? `筛选：全部${taxonomyName}`
          : null,
      ].filter(Boolean);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[9rem] flex-1 space-y-1.5">
          <Label htmlFor={`${baseId}-source`}>数据源</Label>
          <Select
            value={block.source}
            items={SOURCE_OPTIONS}
            onValueChange={(next) => {
              if (next) changeSource(next as PageAggregateSource);
            }}
          >
            <SelectTrigger id={`${baseId}-source`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SOURCE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {!isBookshelf ? (
          <div className="min-w-[10rem] flex-1 space-y-1.5">
            <Label htmlFor={`${baseId}-mode`}>选择方式</Label>
            <Select
              value={block.mode}
              items={MODE_OPTIONS}
              onValueChange={(next) => {
                if (next) changeMode(next as PageAggregateMode);
              }}
            >
              <SelectTrigger id={`${baseId}-mode`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setDrawerOpen(true)}
        >
          <SlidersHorizontalIcon className="size-3.5" data-icon="inline-start" />
          布局与显示配置
        </Button>
      </div>

      {!isBookshelf && block.mode === "manual" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <p className="text-sm font-medium">已选内容</p>
              <p className="text-xs text-muted-foreground">
                按列表顺序显示，最多 {MAX_AGGREGATE_ITEM_IDS} 条。
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPickerOpen(true)}
            >
              <ListChecksIcon />
              选择内容
            </Button>
          </div>

          {block.itemIds.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
              尚未选择内容。
            </p>
          ) : !selectedReady ? (
            <p className="flex items-center gap-2 px-1 py-4 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              正在读取已选内容
            </p>
          ) : (
            <ul className="m-0 list-none divide-y divide-border/60 rounded-lg border border-border/70 p-0">
              {selected.items.map((item) => {
                /*
                  序号与上下移按 block.itemIds 的位置算：内容被删除后，选中集里会
                  缺项，此时 selected.items 的下标与块值下标不再一一对应。
                */
                const index = block.itemIds.indexOf(item.id);

                return (
                <li
                  key={item.id}
                  className="flex items-center gap-2 px-3 py-2"
                >
                  <span className="w-5 shrink-0 text-center text-xs text-muted-foreground tabular-nums">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{item.title}</span>
                    {item.available ? null : (
                      <span className="block text-[11px] text-caution">
                        当前不可用，前台不会显示
                      </span>
                    )}
                  </span>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`把第 ${index + 1} 条上移`}
                    disabled={index === 0}
                    onClick={() => moveItem(index, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`把第 ${index + 1} 条下移`}
                    disabled={index === block.itemIds.length - 1}
                    onClick={() => moveItem(index, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`移除第 ${index + 1} 条`}
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => removeItem(item.id)}
                  >
                    <Trash2Icon />
                  </Button>
                </li>
                );
              })}
            </ul>
          )}

          {selectedReady && missingCount > 0 ? (
            <p className="text-xs text-muted-foreground">
              有 {missingCount} 条已选内容已不存在，保存前请重新选择。
            </p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="space-y-1">
            <p className="text-sm font-medium">选择的{taxonomyName}</p>
            <p className="text-xs text-muted-foreground">
              最多 {MAX_AGGREGATE_CATEGORY_IDS} 个；未选择时展示全部{taxonomyName}。
            </p>
          </div>

          {!taxonomyReady ? (
            <p className="flex items-center gap-2 px-1 py-4 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              正在读取{taxonomyName}
            </p>
          ) : taxonomy.failed ? (
            <p className="rounded-lg border border-dashed border-border/70 px-3 py-4 text-center text-xs text-caution">
              读取{taxonomyName}失败，请刷新后重试。
            </p>
          ) : taxonomy.items.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
              尚未创建{taxonomyName}。
            </p>
          ) : (
            <div className="max-h-52 overflow-y-auto rounded-lg border border-border/70 p-1">
              {taxonomy.items.map((option) => {
                const checked = activeFilterIds.includes(option.id);
                const reached =
                  !checked &&
                  activeFilterIds.length >= MAX_AGGREGATE_CATEGORY_IDS;

                return (
                  <label
                    key={option.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted/50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={reached}
                      onChange={() => toggleCategory(option.id)}
                      className="size-3.5 accent-foreground"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {option.name}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        {summaryParts.join(" · ")}
      </p>

      <SideDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="内容列表布局与显示"
        description={
          isBookshelf
            ? "在块通用设置将宽度设为「通栏」时，书架呈横向滑动展示；否则在版心内展示。"
            : "调整排序、列表/卡片版式、显示项开关与查看更多链接。"
        }
        className="max-w-md"
      >
        <div className="space-y-5">
          {isBookshelf ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 p-3">
              <div className="space-y-0.5">
                <Label htmlFor={`${baseId}-backdrop`}>显示书架背景渐变</Label>
                <p className="text-xs text-muted-foreground">
                  开启后沿用阅读页（/reading）的书架渐变背景带效果。
                </p>
              </div>
              <Switch
                id={`${baseId}-backdrop`}
                checked={showBackdrop}
                onCheckedChange={(checked) => patch({ showBackdrop: checked })}
              />
            </div>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                {block.mode === "category" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${baseId}-sort`}>排序</Label>
                    <Select
                      value={block.sort}
                      items={SORT_OPTIONS}
                      onValueChange={(next) => {
                        if (next) patch({ sort: next as PageAggregateSort });
                      }}
                    >
                      <SelectTrigger id={`${baseId}-sort`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SORT_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-layout`}>布局</Label>
                  <Select
                    value={block.layout}
                    items={LAYOUT_OPTIONS}
                    onValueChange={(next) => {
                      if (next) patch({ layout: next as PageAggregateLayout });
                    }}
                  >
                    <SelectTrigger id={`${baseId}-layout`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LAYOUT_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {block.mode === "category" ? (
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-limit`}>显示数量</Label>
                  <Input
                    id={`${baseId}-limit`}
                    type="number"
                    min={MIN_AGGREGATE_LIMIT}
                    max={MAX_AGGREGATE_LIMIT}
                    value={block.limit}
                    onChange={(event) => {
                      const value = Number.parseInt(event.target.value, 10);

                      patch({
                        limit: Number.isFinite(value)
                          ? Math.min(
                              Math.max(value, MIN_AGGREGATE_LIMIT),
                              MAX_AGGREGATE_LIMIT,
                            )
                          : MIN_AGGREGATE_LIMIT,
                      });
                    }}
                    className="w-28"
                  />
                  <p className="text-xs text-muted-foreground">
                    取 {MIN_AGGREGATE_LIMIT} 到 {MAX_AGGREGATE_LIMIT} 条。
                  </p>
                </div>
              ) : null}

              <div className="space-y-2">
                <div className="space-y-1">
                  <p className="text-sm font-medium">显示项</p>
                  <p className="text-xs text-muted-foreground">
                    关闭的项不参与前台呈现。
                  </p>
                </div>

                <div className="space-y-2">
                  {SHOW_LABELS.map(({ key, label }) => {
                    const disabled =
                      key === "cover" && block.source === "essay";

                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2"
                      >
                        <div className="space-y-0.5">
                          <Label htmlFor={`${baseId}-show-${key}`}>
                            {key === "category" ? taxonomyName : label}
                          </Label>
                          {disabled ? (
                            <p className="text-[11px] text-muted-foreground">
                              随笔无封面字段。
                            </p>
                          ) : null}
                        </div>
                        <Switch
                          id={`${baseId}-show-${key}`}
                          checked={block.show[key]}
                          disabled={disabled}
                          onCheckedChange={(checked) =>
                            patch({ show: { ...block.show, [key]: checked } })
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          <div className="space-y-1.5 border-t border-border/60 pt-4">
            <Label htmlFor={`${baseId}-more`}>查看更多链接</Label>
            <Input
              id={`${baseId}-more`}
              value={block.moreHref}
              placeholder={
                isBookshelf
                  ? "例如：/reading；留空则不显示。"
                  : "https://… 或 /posts；留空则不显示。"
              }
              onChange={(event) => patch({ moreHref: event.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              站内路径或 https 地址。
            </p>
          </div>
        </div>
      </SideDrawer>

      {pickerOpen && !isBookshelf ? (
        <ContentPicker
          kind="aggregate"
          source={block.source as "article" | "essay"}
          initialIds={block.itemIds}
          maxSelection={MAX_AGGREGATE_ITEM_IDS}
          onCancel={() => setPickerOpen(false)}
          onConfirm={(itemIds) => {
            onChange({
              ...block,
              itemIds,
              limit: Math.min(
                Math.max(itemIds.length, MIN_AGGREGATE_LIMIT),
                MAX_AGGREGATE_LIMIT,
              ),
            });
            setPickerOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
