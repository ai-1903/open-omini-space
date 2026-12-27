"use client";

import { CheckIcon } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * iOS 设置页风格的分组列表选择器。
 *
 * 两种形态共用同一套卡片与行样式：
 *
 *   <InlinePicker>       单选，一行一个选项，右侧是勾选标记。
 *   <InlineMultiPicker>  多选，同一形态，勾选表达「已选」。
 *
 * 与 `SegmentedPicker` 的分工：分段适合 2–4 个并列的视图切换；本组适合类型、
 * 分类、评价档位等更长的列表，标签可带说明，行数多时卡片内部滚动。
 */

export type InlinePickerOption<T extends string = string> = {
  value: T;
  label: string;
  /** 行下方的辅助说明，可省略。 */
  description?: string;
  disabled?: boolean;
};

type CommonProps<T extends string> = {
  /** 无障碍名称；同时用于卡片外的 caption。 */
  ariaLabel: string;
  /** 卡片上方的小标题；省略时与 ariaLabel 相同。 */
  caption?: string;
  options: readonly InlinePickerOption<T>[];
  disabled?: boolean;
  className?: string;
};

/**
 * 单选。
 *
 * 键盘遵循 radiogroup 习惯：整组只保留一个 Tab 停靠点，方向键 / Home / End 在
 * 选项间移动并选中，Space / Enter 选中当前项。禁用项会被方向键跳过。
 */
export function InlinePicker<T extends string = string>({
  value,
  onChange,
  options,
  ariaLabel,
  caption,
  disabled = false,
  className,
}: CommonProps<T> & {
  value: T;
  onChange: (value: T) => void;
}) {
  const rowRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const [focusIndex, setFocusIndex] = React.useState(
    selectedIndex >= 0 ? selectedIndex : 0,
  );

  const enabledIndexes = options
    .map((option, index) => (option.disabled ? -1 : index))
    .filter((index) => index >= 0);

  function moveSelection(from: number, step: number) {
    if (enabledIndexes.length === 0) return;

    const current = enabledIndexes.indexOf(from);
    const base = current >= 0 ? current : 0;
    const next =
      enabledIndexes[
        (base + step + enabledIndexes.length) % enabledIndexes.length
      ];

    selectAt(next);
  }

  function selectAt(index: number) {
    const option = options[index];
    if (option === undefined || option.disabled) return;

    setFocusIndex(index);
    onChange(option.value);
    rowRefs.current[index]?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;

    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      moveSelection(focusIndex, 1);
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      moveSelection(focusIndex, -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      if (enabledIndexes[0] !== undefined) selectAt(enabledIndexes[0]);
    } else if (event.key === "End") {
      event.preventDefault();
      if (enabledIndexes[enabledIndexes.length - 1] !== undefined) {
        selectAt(enabledIndexes[enabledIndexes.length - 1]);
      }
    } else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      selectAt(focusIndex);
    }
  }

  return (
    <InlinePickerShell
      ariaLabel={ariaLabel}
      caption={caption}
      className={className}
    >
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        className="inline-picker-card"
      >
        {options.map((option, index) => {
          const active = option.value === value;
          const tabbable =
            active || (selectedIndex < 0 && index === enabledIndexes[0]);

          return (
            <button
              key={option.value}
              ref={(node) => {
                rowRefs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled || option.disabled}
              tabIndex={tabbable ? 0 : -1}
              onClick={() => selectAt(index)}
              onFocus={() => setFocusIndex(index)}
              className={cn(
                "inline-picker-row",
                active && "inline-picker-row-active",
              )}
            >
              <span className="min-w-0 flex-1 text-left">
                <span className="inline-picker-label">{option.label}</span>
                {option.description ? (
                  <span className="inline-picker-description">
                    {option.description}
                  </span>
                ) : null}
              </span>

              {active ? (
                <CheckIcon
                  aria-hidden
                  className="inline-picker-check"
                  strokeWidth={2.5}
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </InlinePickerShell>
  );
}

/**
 * 多选。
 *
 * 每一行都是独立的 checkbox 语义（Space / Enter 切换），方向键只移动焦点、不改变
 * 选中状态；与单选的方向键即选中不同，跟原生 listbox/checkbox 习惯一致。
 */
export function InlineMultiPicker<T extends string = string>({
  values,
  onChange,
  options,
  ariaLabel,
  caption,
  disabled = false,
  className,
}: CommonProps<T> & {
  values: readonly T[];
  onChange: (values: T[]) => void;
}) {
  const rowRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const selected = React.useMemo(() => new Set(values), [values]);
  const enabledIndexes = options
    .map((option, index) => (option.disabled ? -1 : index))
    .filter((index) => index >= 0);

  function toggle(index: number) {
    const option = options[index];
    if (option === undefined || option.disabled) return;

    if (selected.has(option.value)) {
      onChange(values.filter((item) => item !== option.value));
    } else {
      onChange([...values, option.value]);
    }
  }

  function onKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    if (disabled) return;

    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      const next =
        enabledIndexes[
          (enabledIndexes.indexOf(index) + 1) % enabledIndexes.length
        ];
      rowRefs.current[next]?.focus();
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      const next =
        enabledIndexes[
          (enabledIndexes.indexOf(index) - 1 + enabledIndexes.length) %
            enabledIndexes.length
        ];
      rowRefs.current[next]?.focus();
    } else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      toggle(index);
    }
  }

  return (
    <InlinePickerShell
      ariaLabel={ariaLabel}
      caption={caption}
      className={className}
    >
      <div
        role="listbox"
        aria-label={ariaLabel}
        aria-multiselectable="true"
        aria-disabled={disabled || undefined}
        className="inline-picker-card"
      >
        {options.map((option, index) => {
          const active = selected.has(option.value);

          return (
            <button
              key={option.value}
              ref={(node) => {
                rowRefs.current[index] = node;
              }}
              type="button"
              role="option"
              aria-selected={active}
              disabled={disabled || option.disabled}
              onClick={() => toggle(index)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                "inline-picker-row",
                active && "inline-picker-row-active",
              )}
            >
              <span className="min-w-0 flex-1 text-left">
                <span className="inline-picker-label">{option.label}</span>
                {option.description ? (
                  <span className="inline-picker-description">
                    {option.description}
                  </span>
                ) : null}
              </span>

              {active ? (
                <CheckIcon
                  aria-hidden
                  className="inline-picker-check"
                  strokeWidth={2.5}
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </InlinePickerShell>
  );
}

function InlinePickerShell({
  ariaLabel,
  caption,
  className,
  children,
}: {
  ariaLabel: string;
  caption?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <p className="px-1 text-xs font-medium text-muted-foreground">
        {caption ?? ariaLabel}
      </p>
      {children}
    </div>
  );
}
