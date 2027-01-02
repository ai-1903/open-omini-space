"use client";

import { CheckIcon, ChevronDownIcon, ChevronRightIcon, SearchIcon, XIcon } from "lucide-react";
import * as React from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type SelectOption = {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
  /** 禁用原因，显示在选项右侧或悬停提示中，说明为何不可选。 */
  disabledReason?: string;
};

export type CascaderOption = {
  value: string;
  label: string;
  children?: readonly CascaderOption[];
};

const TRIGGER_BASE =
  "flex min-h-(--form-control-height) w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 py-1.5 text-sm shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:shadow-none";

/**
 * 带搜索的单选下拉列表（Combobox）。
 */
export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "请选择",
  searchPlaceholder = "搜索选项…",
  emptyText = "无匹配项",
  disabled = false,
  className,
}: {
  options: readonly SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");

  const selected = options.find((opt) => opt.value === value);
  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.description?.toLowerCase().includes(q),
    );
  }, [options, query]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            className={cn(TRIGGER_BASE, !selected && "text-muted-foreground", className)}
          >
            <span className="truncate">{selected?.label ?? placeholder}</span>
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        }
      />
      <PopoverContent align="start" className="w-(--anchor-width) min-w-56 p-1.5">
        <div className="mb-1 flex items-center gap-2 border-b border-border/60 px-2 pb-1.5">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            className="h-7 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          />
          {query ? (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={() => setQuery("")}
              className="text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3.5" strokeWidth={1.5} />
            </button>
          ) : null}
        </div>
        <div className="max-h-60 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="py-5 text-center text-xs text-muted-foreground">{emptyText}</p>
          ) : (
            filtered.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted disabled:opacity-50",
                    active && "bg-primary/10 font-medium text-primary",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                  {active ? <CheckIcon className="size-3.5 shrink-0" aria-hidden /> : null}
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * 多选下拉列表（支持可选搜索），已选项在输入框内以可移除胶囊展示。
 */
export function MultiSelect({
  options,
  value,
  onChange,
  searchable = false,
  placeholder = "选择一项或多项",
  searchPlaceholder = "搜索选项…",
  emptyText = "无匹配项",
  maxVisibleTags = 4,
  disabled = false,
  className,
}: {
  options: readonly SelectOption[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  searchable?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  maxVisibleTags?: number;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");

  const selectedSet = React.useMemo(() => new Set(value), [value]);
  const selectedOptions = React.useMemo(
    () => options.filter((opt) => selectedSet.has(opt.value)),
    [options, selectedSet],
  );

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!searchable || !q) return options;
    return options.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [options, query, searchable]);

  const toggle = (itemValue: string) => {
    if (selectedSet.has(itemValue)) {
      onChange(value.filter((v) => v !== itemValue));
    } else {
      onChange([...value, itemValue]);
    }
  };

  const visibleTags = selectedOptions.slice(0, maxVisibleTags);
  const overflowCount = selectedOptions.length - visibleTags.length;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger
        nativeButton={false}
        render={
          <div
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-disabled={disabled}
            className={cn(
              TRIGGER_BASE,
              "cursor-pointer py-1",
              disabled && "pointer-events-none opacity-50",
              className,
            )}
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {selectedOptions.length === 0 ? (
                <span className="text-muted-foreground">{placeholder}</span>
              ) : (
                <>
                  {visibleTags.map((opt) => (
                    <span
                      key={opt.value}
                      className="inline-flex h-6 items-center gap-1 rounded-full border border-border bg-muted/70 px-2 text-xs font-medium text-foreground"
                    >
                      <span className="max-w-32 truncate">{opt.label}</span>
                      <button
                        type="button"
                        aria-label={`移除 ${opt.label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggle(opt.value);
                        }}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <XIcon className="size-3" strokeWidth={1.75} />
                      </button>
                    </span>
                  ))}
                  {overflowCount > 0 ? (
                    <span className="inline-flex h-6 items-center rounded-full border border-border bg-muted px-2 text-xs font-medium text-muted-foreground">
                      +{overflowCount}
                    </span>
                  ) : null}
                </>
              )}
            </div>
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </div>
        }
      />

      <PopoverContent align="start" className="w-(--anchor-width) min-w-56 p-1.5">
        {searchable ? (
          <div className="mb-1 flex items-center gap-2 border-b border-border/60 px-2 pb-1.5">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="h-7 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
            {query ? (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => setQuery("")}
                className="text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3.5" strokeWidth={1.5} />
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="max-h-60 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="py-5 text-center text-xs text-muted-foreground">{emptyText}</p>
          ) : (
            filtered.map((opt) => {
              const checked = selectedSet.has(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={opt.disabled}
                  title={opt.disabled ? opt.disabledReason : opt.description}
                  onClick={() => {
                    if (opt.disabled) return;
                    toggle(opt.value);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent",
                    checked && "bg-primary/10 font-medium text-primary",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "grid size-4 shrink-0 place-items-center rounded border text-[10px]",
                      checked
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-input bg-card",
                    )}
                  >
                    {checked ? <CheckIcon className="size-3" strokeWidth={2.5} /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                  {opt.disabled && opt.disabledReason ? (
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {opt.disabledReason}
                    </span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>

        {value.length > 0 ? (
          <div className="mt-1 flex items-center justify-between border-t border-border/60 px-2 pt-1.5 text-xs text-muted-foreground">
            <span>已选 {value.length} 项</span>
            <button
              type="button"
              onClick={() => onChange([])}
              className="font-medium text-primary hover:underline"
            >
              清空
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** 带搜索的多选下拉快捷封装。 */
export function SearchableMultiSelect(
  props: Omit<React.ComponentProps<typeof MultiSelect>, "searchable">,
) {
  return <MultiSelect {...props} searchable />;
}

/**
 * 分段级联下拉列表（如 国 / 省 / 市 多列联动）。
 */
export function CascaderSelect({
  options,
  value,
  onChange,
  columnLabels,
  placeholder = "请选择",
  separator = " / ",
  disabled = false,
  className,
}: {
  options: readonly CascaderOption[];
  value: readonly string[];
  onChange: (path: string[]) => void;
  columnLabels?: readonly string[];
  placeholder?: string;
  separator?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [activePath, setActivePath] = React.useState<string[]>([...value]);

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (next) setActivePath([...value]);
      setOpen(next);
    },
    [value],
  );

  const columns = React.useMemo(() => {
    const result: Array<readonly CascaderOption[]> = [options];
    let current = options;
    for (const seg of activePath) {
      const found = current.find((item) => item.value === seg);
      if (found?.children && found.children.length > 0) {
        result.push(found.children);
        current = found.children;
      } else {
        break;
      }
    }
    return result;
  }, [options, activePath]);

  const displayLabel = React.useMemo(() => {
    const labels: string[] = [];
    let current = options;
    for (const seg of value) {
      const found = current.find((item) => item.value === seg);
      if (!found) break;
      labels.push(found.label);
      current = found.children ?? [];
    }
    return labels.join(separator);
  }, [options, value, separator]);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            className={cn(TRIGGER_BASE, !displayLabel && "text-muted-foreground", className)}
          >
            <span className="truncate">{displayLabel || placeholder}</span>
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        }
      />
      <PopoverContent align="start" className="w-auto overflow-hidden p-0">
        <div className="flex max-w-[min(92vw,36rem)] divide-x divide-border/60 overflow-x-auto">
          {columns.map((col, depth) => (
            <div key={depth} className="w-40 shrink-0 p-1.5">
              {columnLabels?.[depth] ? (
                <p className="px-2 pt-1 pb-1.5 text-[11px] font-medium text-muted-foreground">
                  {columnLabels[depth]}
                </p>
              ) : null}
              <div className="max-h-60 space-y-0.5 overflow-y-auto">
                {col.map((opt) => {
                  const isActive = activePath[depth] === opt.value;
                  const hasChildren = Boolean(opt.children && opt.children.length > 0);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        const nextPath = [...activePath.slice(0, depth), opt.value];
                        setActivePath(nextPath);
                        if (!hasChildren) {
                          onChange(nextPath);
                          setOpen(false);
                        }
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted",
                        isActive && "bg-primary/10 font-medium text-primary",
                      )}
                    >
                      <span className="truncate">{opt.label}</span>
                      {hasChildren ? (
                        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      ) : isActive ? (
                        <CheckIcon className="size-3.5 shrink-0" aria-hidden />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
