"use client";

import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

/**
 * 数值滑动条：一条可拖的轨道、一个可以直接敲的输入框、一排定点按钮。
 *
 * ── 为什么是这三件一起，而不是其中一个 ──────────────────────────────────
 * 三者写的是同一个值，各自解决另一件做不到的事：
 *
 *   - **轨道**回答「我现在大概在哪个位置」。0 到 100 之间，拖一下比敲数字快，
 *     而且能立刻看出「还有多少余量」。
 *   - **输入框**回答「我要正好 37」。轨道一格一格挪到 37 太慢，而站主心里有时
 *     就是有一个具体的数。
 *   - **定点按钮**回答「常用的是哪几个」。10 / 25 / 50 / 75 这类值被反复用到，
 *     排成一排比每次都拖到那个位置省事。
 *
 * 只留轨道就没法精调，只留输入框就丢了量感。而这个控件出现的地方（百分比一类）
 * 恰好两种需求都在。
 *
 * ── 两处输入怎么联动的 ──────────────────────────────────────────────────
 * 它们**都**由外层同一份草稿驱动：拖动时把新值交给 `onChange`，输入框随即显示它；
 * 敲输入框时同样交给 `onChange`，轨道随即移到那里。所以这里没有第二个状态 ——
 * 一旦各自存一份，两份就会在某一刻不一致，而那种不一致只有肉眼看得出来。
 *
 * ── 校验不在这里 ────────────────────────────────────────────────────────
 * 输入框带 `min` / `max` / `step`，但那只约束浏览器的增减按钮，**不是规则**：
 * 手敲一个越界值照样提交得出去。真正的边界在 `lib/settings/schema.ts` 的
 * `numberBounds`，由保存那一步判。这里允许越界值**留在框里**，是为了让站主
 * 看见自己敲了什么、再收到一条说清范围的报错，而不是被悄悄改成边界值。
 */
export function NumberSlider({
  id,
  name,
  min,
  max,
  step = 1,
  presets = [],
  unit,
  value,
  label,
  onChange,
}: {
  id: string;
  /** 表单字段名。与 `number` 同一种值，所以直接由输入框提交，不需要隐藏字段。 */
  name?: string;
  min: number;
  max: number;
  /** 轨道每动一格跳过多少。只影响手感，不参与校验。 */
  step?: number;
  /** 定点按钮的取值。空数组表示不渲染那一排。 */
  presets?: readonly number[];
  /** 定点按钮与输入框后缀上显示的单位，例如 `%`。 */
  unit?: string;
  value: string;
  /** 轨道与输入框的无障碍名称。 */
  label: string;
  onChange: (value: string) => void;
}) {
  const parsed = value.trim() === "" ? null : Number(value);

  /*
    轨道总得停在一个位置上。空值（站主把框清空了）与越界值都落回边界 ——
    前者停在起点，后者停在最近的那一端。让受控的 range 拿到一个越界或非数字的
    value 是浏览器控制不住的：它会自己把滑块画在某处，而那个位置与框里的字对不上。
  */
  const trackValue =
    parsed !== null && Number.isFinite(parsed)
      ? Math.min(max, Math.max(min, parsed))
      : min;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Slider
          min={min}
          max={max}
          step={step}
          value={trackValue}
          aria-label={label}
          aria-valuetext={unit ? `${trackValue}${unit}` : String(trackValue)}
          onChange={(event) => onChange(event.target.value)}
          className="flex-1"
        />

        <div className="flex shrink-0 items-center gap-1">
          <input
            data-slot="input"
            id={id}
            name={name}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            className={cn(
              "w-16 rounded-md border border-input bg-transparent px-2 py-1 text-right text-sm",
              "tabular-nums focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            )}
          />
          {unit ? (
            <span className="text-sm text-muted-foreground">{unit}</span>
          ) : null}
        </div>
      </div>

      {presets.length > 0 ? (
        <div className="flex gap-1">
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={parsed === preset}
              onClick={() => onChange(String(preset))}
              className={cn(
                "flex-1 rounded-md px-1 py-1 text-[11px] tabular-nums transition-colors",
                parsed === preset
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              {preset}
              {unit}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
