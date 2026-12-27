"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

/**
 * 可增删、可调序的列表。
 *
 * 页脚链接、导航链接、社交链接三处都是「一列同构的小对象，可以加、可以删、可以
 * 换位置」，形状完全一样。三份各写一遍增删与边界判断是纯重复，所以抽到这里 ——
 * 各处只需要说明怎么新增一项、每一行长什么样。
 *
 * ── 为什么是按钮而不是拖拽 ──────────────────────────────────────────────
 * HTML5 的 drag-and-drop 在触屏上根本不触发，而这是一个会用手机打开的后台设置页。
 * 上移/下移按钮在鼠标、触屏和键盘上都可用，配合 `aria-label` 还能被屏幕阅读器念
 * 出来。列表最多八项，多按几次是可以接受的代价。
 */

export type RepeatableListProps<T> = {
  items: readonly T[];
  onChange: (items: T[]) => void;
  /** 新一项的初始值。返回 `null` 表示当前加不了（例如没有可选的平台了）。 */
  createItem: () => T | null;
  /** 一行的内容。 */
  renderItem: (item: T, index: number) => ReactNode;
  /** 一行的名字，用于拼出「上移 / 下移 / 删除」的无障碍名称。 */
  labelOf: (item: T, index: number) => string;
  addLabel: string;
  emptyLabel: string;
  /** 上限。达到之后新增按钮置灰。 */
  max?: number;
  appearance?: "cards" | "divided";
};

export function RepeatableList<T>({
  items,
  onChange,
  createItem,
  renderItem,
  labelOf,
  addLabel,
  emptyLabel,
  max,
  appearance = "cards",
}: RepeatableListProps<T>) {
  const canAdd = max === undefined || items.length < max;

  /** 交换第 `from` 项与第 `to` 项。越界直接忽略 —— 首项的上移和末项的下移。 */
  function move(from: number, to: number) {
    if (to < 0 || to >= items.length) return;

    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  }

  function add() {
    const created = createItem();
    if (created === null) return;
    onChange([...items, created]);
  }

  return (
    <div className="space-y-3">
      {items.length === 0 ? (
        <p className={appearance === "divided" ? "py-4 text-sm text-muted-foreground" : "rounded-lg bg-muted/30 px-3 py-6 text-center text-xs text-muted-foreground"}>
          {emptyLabel}
        </p>
      ) : (
        <ul className={appearance === "divided" ? "divide-y divide-border" : "space-y-2"}>
          {items.map((item, index) => {
            const label = labelOf(item, index);

            return (
              // 位置就是身份：这些行没有独立 id，行的顺序本身是用户编辑的内容。
              // 值始终由外部状态驱动，所以换位后受控输入会跟着更新，不会串行。
              <li
                key={index}
                className={appearance === "divided" ? "flex flex-col gap-2 py-4 first:pt-0 sm:flex-row sm:gap-4" : "flex items-start gap-2 rounded-lg bg-muted/30 p-3"}
              >
                <div className="min-w-0 flex-1">{renderItem(item, index)}</div>

                <div className={appearance === "divided" ? "flex shrink-0 items-center justify-end gap-0.5" : "flex shrink-0 items-center gap-0.5"}>
                  <RowButton
                    label={`把「${label}」上移`}
                    disabled={index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    <ArrowUpIcon />
                  </RowButton>
                  <RowButton
                    label={`把「${label}」下移`}
                    disabled={index === items.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    <ArrowDownIcon />
                  </RowButton>
                  <RowButton
                    label={`删除「${label}」`}
                    destructive
                    onClick={() =>
                      onChange(items.filter((_, i) => i !== index))
                    }
                  >
                    <Trash2Icon />
                  </RowButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!canAdd}
        onClick={add}
      >
        <PlusIcon />
        {addLabel}
      </Button>
    </div>
  );
}

function RowButton({
  label,
  onClick,
  disabled,
  destructive,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      // 这些按钮里只有图标，`aria-label` 是它们唯一的名字 —— 少了它，屏幕阅读器
      // 会把三个按钮全念成「按钮」。
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={
        destructive
          ? "text-muted-foreground hover:text-destructive"
          : "text-muted-foreground"
      }
    >
      {children}
    </Button>
  );
}
