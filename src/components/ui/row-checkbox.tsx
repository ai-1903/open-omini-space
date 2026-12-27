"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 表格里那个用来多选的小方块。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是原生 `<input>`，而不是又一个「UI 组件」
 * ══════════════════════════════════════════════════════════════════════════
 * 项目里**没有** `components/ui/checkbox.tsx`（只有 `switch`），而这里需要一个
 * 多选控件。三条路都试过一遍之后选了最土的那条：
 *
 *   - **照 `switch` 的样子再包一个** —— 那要处理键盘、焦点环、`aria-checked`、
 *     受控与非受控两套用法，而这些**浏览器已经做对了**。
 *   - **用 `switch`** —— 语义是错的：开关表达「这一项现在是开的」，
 *     而这里是「我把这几行挑出来做一件事」，它是**选择**不是开关。
 *   - **原生 `<input type="checkbox">`** —— 键盘、焦点、无障碍全免费，
 *     只有外观要自己写一点。
 *
 * 所以这个文件的全部内容是「原生那个 + 一句 `accent-*` 让它跟主题走」。
 * 📌 **将来若真要做一套 Checkbox 组件**（比如需要不确定态、或者要和别处的
 * 视觉统一），把这个文件换掉即可 —— 两个调用点都只用到下面这三个 prop。
 *
 * ── ⚠️ 一个已知的取舍 ────────────────────────────────────────────────────
 * `accent-color` 只影响**勾选后**的填充色，不改变边框与圆角 ——
 * 所以它在不同的浏览器里长得略有差别。这一处**接受**这个差别：
 * 一个为了绝对一致而手写的 checkbox，代价是上面那一整串无障碍行为。
 */
export function RowCheckbox({
  checked,
  onCheckedChange,
  "aria-label": ariaLabel,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  "aria-label": string;
  className?: string;
}) {
  return (
    <input
      type="checkbox"
      checked={checked}
      aria-label={ariaLabel}
      onChange={(event) => onCheckedChange(event.target.checked)}
      className={cn(
        "size-4 shrink-0 cursor-pointer rounded border-border accent-foreground",
        className,
      )}
    />
  );
}
