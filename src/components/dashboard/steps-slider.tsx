"use client";

import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

/**
 * 带档位的滑动条。
 *
 * 滑块下面是这一档的名字。滑块是拿来拖的，名字是拿来读的，两者设的是同一个值 ——
 * 只有滑块的话，你得去猜「大型」在哪个位置；只有一排按钮的话，又丢掉了「这些是同一条
 * 刻度上的一档」这个感觉。
 *
 * 值由隐藏字段承载，而不是由 range 直接提交：range 报的是**下标**，要存的是**值**，
 * 两者在某一档被改名或重排之后就不能再混为一谈。
 *
 * ── 它只适合「有刻度」的一组选项 ────────────────────────────────────────
 * 圆角档位是同一根尺子上由小到大的五格，滑条很贴切。颜色预设不是 —— 几个色相之间没有
 * 连续可言，摆成滑条会暗示相邻两个之间存在中间态，可拖动只能落在预设上。所以品牌色那
 * 边仍然是一排色点，见 `settings-section-form.tsx` 的 `ColorInput`。
 */

export type StepOption = { value: string; label: string };

export function StepsSlider({
  id,
  name,
  options,
  value,
  label,
  onChange,
}: {
  id: string;
  /** 表单字段名。省略则不渲染隐藏字段（由外层自己提交整份草稿）。 */
  name?: string;
  options: readonly StepOption[];
  value: string;
  /** 滑块与档位组的无障碍名称 —— 这里没有可见的 `<label>` 与之关联。 */
  label: string;
  onChange: (value: string) => void;
}) {
  if (options.length === 0) return null;

  const found = options.findIndex((option) => option.value === value);

  // 滑块总得停在一个位置上：当前值不在选项里时停在第一档。正常路径上不会发生
  // （值来自同一份选项清单），但一条被手工改过的数据库行可以让它发生，那时停在第
  // 一档总比让受控输入拿到一个越界的 value 好。
  const index = found === -1 ? 0 : found;
  const lastIndex = options.length - 1;

  return (
    <div className="space-y-3">
      <Slider
        id={id}
        min={0}
        max={lastIndex}
        step={1}
        value={index}
        aria-label={label}
        aria-valuetext={options[index]?.label}
        onChange={(event) =>
          onChange(options[Number(event.target.value)]?.value ?? value)
        }
      />

      {name ? <input type="hidden" name={name} value={value} /> : null}

      <div className="flex gap-1">
        {options.map((option, position) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={position === found}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex-1 rounded-md px-1 py-1 text-[11px] transition-colors",
              position === found
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
