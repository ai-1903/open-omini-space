"use client";

import { CloudIcon, HardDriveIcon } from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  MEDIA_TARGET_LOCAL,
  type StorageTargetOption,
} from "@/lib/validation/media";
import { cn } from "@/lib/utils";

/**
 * 上传落点选择层。
 *
 * 从图库选择器里抽出来的：上传落点有多个入口（图库选择器、媒体管理器、
 * 设置页的图片字段），而此前只长在图库选择器内部。
 *
 * 本组件不自带定位：外层容器决定盖在什么之上（图库选择器用一层绝对定位的
 * 容器，表单字段用一层固定定位的浮层）。组件自身只负责填满容器的一列。
 *
 * 三态取值与 `actions/media.ts` 的解析保持一致：目标 id 原样提交；本机存储用
 * `MEDIA_TARGET_LOCAL`；不指定则传空。取值收窄由存储层做，本层不预判可用性。
 */
export type TargetPickerProps = {
  options: readonly StorageTargetOption[];
  /** 当前选中的取值：目标 id，或 `MEDIA_TARGET_LOCAL`。 */
  value: string;
  onChange: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  className?: string;
  ref?: React.Ref<HTMLDivElement>;
};

export function TargetPicker({
  options,
  value,
  onChange,
  onConfirm,
  onCancel,
  className,
  ref,
}: TargetPickerProps) {
  /**
   * 浮层里的键盘。
   *
   * 站主的实际动作是连按两次回车：第一次在系统文件选择窗口里确认文件，第二次跳过
   * 落点选择、直接落到高亮项。因此浮层打开之后，回车等同按下确定，不要求先按 Tab
   * 或方向键把焦点移进候选列表。
   *
   * 焦点已在某个按钮上时不拦截：该情形下按钮自身的默认行为正是要做的事，再确认
   * 一次会让单次回车触发两条路径。
   */
  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      onCancel();
      return;
    }

    if (event.key !== "Enter") return;
    if (event.target instanceof HTMLElement && event.target.closest("button")) {
      return;
    }

    event.preventDefault();
    onConfirm();
  }

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label="选择存储位置"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={cn(
        "flex min-h-0 flex-col bg-popover outline-none",
        className,
      )}
    >
      <header className="shrink-0 border-b border-border/60 px-5 py-4">
        <h2 className="text-sm font-semibold tracking-tight">选择存储位置</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          上传的文件将存放在下面选中的位置。
        </p>
      </header>

      <div
        role="radiogroup"
        aria-label="存储位置"
        className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4"
      >
        {options.map((option) => {
          const optionValue = option.id ?? MEDIA_TARGET_LOCAL;
          const active = value === optionValue;

          return (
            <button
              key={optionValue}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(optionValue)}
              className={cn(
                "flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                active
                  ? "border-primary ring-2 ring-primary/40"
                  : "border-border/70 hover:border-border hover:bg-muted/40",
              )}
            >
              {option.id === null ? (
                <HardDriveIcon
                  aria-hidden
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                />
              ) : (
                <CloudIcon
                  aria-hidden
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                />
              )}

              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-medium">
                    {option.label}
                  </span>
                  <Badge variant="secondary">
                    {option.access === "private" ? "私有读写" : "公有读私有写"}
                  </Badge>
                </span>

                {option.host === "" ? null : (
                  <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">
                    {option.host}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border/60 px-5 py-3.5">
        <Button type="button" variant="ghost" onClick={onCancel}>
          取消
        </Button>
        <Button type="button" onClick={onConfirm}>
          确定
        </Button>
      </footer>
    </div>
  );
}

/**
 * 位置选择打开时的默认选中项。
 *
 * 优先取第一个非本机的目标：配过对象存储的站主多半要用对象存储。本机一项排在列表
 * 最后，仅在无别处可选时成为默认。
 */
export function defaultTargetValue(
  options: readonly StorageTargetOption[],
): string {
  const remote = options.find((option) => option.id !== null);
  const chosen = remote ?? options[0];

  return chosen === undefined || chosen.id === null
    ? MEDIA_TARGET_LOCAL
    : chosen.id;
}

/** 落点取值对应的显示名。取不到时回落到本机，与提交时的回落方向一致。 */
export function targetLabel(
  options: readonly StorageTargetOption[],
  value: string,
): string {
  const found = options.find(
    (option) => (option.id ?? MEDIA_TARGET_LOCAL) === value,
  );

  return found?.label ?? "本机存储";
}

/** 提交给服务端的取值：本机存储写 `null`，其余原样。 */
export function targetIdForSubmit(value: string): string | null {
  return value === MEDIA_TARGET_LOCAL ? null : value;
}

/**
 * 一次上传该怎么定落点。纯函数，因此判据可以逐条钉住。
 *
 * - `direct` 只有一处可落（或无候选）：直接提交，落点由界面常驻显示，不再静默。
 * - `pick` 多处可落：先让站主选，预选项取当前默认落点；默认落点已不在候选里
 *   （目标被停用）时回落到默认规则，避免浮层开在一个已不存在的选项上。
 *
 * 判据是候选数量，与「是否配置对象存储」无关：本机选项恒定追加，因此一处可落
 * 是最常见的形态，也正是此前静默直传的一支。
 */
export type UploadTargetDecision =
  | { mode: "direct"; targetId: string | null; value: string }
  | { mode: "pick"; preselected: string };

export function resolveUploadTarget(
  options: readonly StorageTargetOption[],
  landingTarget: string,
): UploadTargetDecision {
  if (options.length <= 1) {
    const value = defaultTargetValue(options);
    return { mode: "direct", targetId: targetIdForSubmit(value), value };
  }

  const allowed = options.some(
    (option) => (option.id ?? MEDIA_TARGET_LOCAL) === landingTarget,
  );

  return {
    mode: "pick",
    preselected: allowed ? landingTarget : defaultTargetValue(options),
  };
}
