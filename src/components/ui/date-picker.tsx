"use client"

import { zhCN } from "date-fns/locale"
import { CalendarIcon } from "lucide-react"
import * as React from "react"
import { DayPicker } from "react-day-picker"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import {
  formatDateTimeValue,
  formatDateValue,
  parseDateTimeValue,
  parseDateValue,
  todayDateValue,
  type DateValue,
} from "@/components/ui/date-value"

import "react-day-picker/style.css"

/**
 * 日期选择器：一个按日期弹层的输入控件。
 *
 * 默认取值是 `YYYY-MM-DD` 字符串，空串表示未设置；给出 `withTime` 时取值改为
 * `YYYY-MM-DDTHH:mm`，弹层内多出时、分两个输入。日历由 `react-day-picker` 渲染，
 * 中文月份与星期来自 `date-fns/locale`。
 *
 * 选择器自身不存状态：打开时按当前值定位月份，选中后把日期写成字符串交回调用方。
 * 清除、今天、月份切换都在弹层内完成，触发按钮可键盘聚焦，弹层可由 Escape 关闭。
 * 弹层的进出场沿用项目既有的 surface-motion，减弱动效由同一套令牌统一处理。
 */

export type { DateValue }

export type DatePickerProps = {
  /** 触发控件的 id，供外部 Label 关联。省略时自动生成。 */
  id?: string
  /** 表单字段名。给出时渲染 hidden input，随表单一起提交。 */
  name?: string
  value: DateValue
  onChange: (value: DateValue) => void
  /** 无可见标签时供屏幕阅读器使用。 */
  ariaLabel?: string
  placeholder?: string
  disabled?: boolean
  /** 只显示当前值，不打开弹层。 */
  readOnly?: boolean
  /** 是否提供「清除」。默认提供。 */
  clearable?: boolean
  /** 是否必填（只影响 aria 状态）。 */
  required?: boolean
  /** 可选下限与上限，格式 `YYYY-MM-DD`；越界日期在日历里不可选。 */
  min?: DateValue
  max?: DateValue
  className?: string
  size?: "default" | "sm"
  /** 取值带时间维度，形状变为 `YYYY-MM-DDTHH:mm`。 */
  withTime?: boolean
}

/**
 * 输入样式的日期触发器加弹层。只负责取值，不渲染标签；带标签请用 `DateField`。
 */
export function DatePicker({
  id,
  name,
  value,
  onChange,
  ariaLabel,
  placeholder = "选择日期",
  disabled = false,
  readOnly = false,
  clearable = true,
  required = false,
  min,
  max,
  className,
  size = "default",
  withTime = false,
}: DatePickerProps) {
  const generatedId = React.useId()
  const fieldId = id ?? generatedId
  const [open, setOpen] = React.useState(false)
  const parts = React.useMemo(() => {
    if (!withTime) return null

    return (
      parseDateTimeValue(value)
      ?? (() => {
        // 兼容日期形状的历史值：按当日零点解释，编辑后写成完整日期时间。
        const date = parseDateValue(value)
        return date ? { date, hours: 0, minutes: 0 } : null
      })()
    )
  }, [withTime, value])
  const selected = React.useMemo(
    () => (withTime ? (parts?.date ?? null) : parseDateValue(value)),
    [withTime, parts, value],
  )
  const time = parts ?? { hours: 0, minutes: 0 }
  const minDate = React.useMemo(() => parseDateValue(min ?? ""), [min])
  const maxDate = React.useMemo(() => parseDateValue(max ?? ""), [max])

  const [month, setMonth] = React.useState<Date>(() => selected ?? todayDateValue())

  const height = size === "sm" ? "h-7 text-xs" : "h-8 text-sm"
  const pad = (part: number) => String(part).padStart(2, "0")
  const shownValue = parts
    ? `${formatDateValue(parts.date)} ${pad(parts.hours)}:${pad(parts.minutes)}`
    : value
  const emptyValue = parts !== null ? false : value === ""

  /** 时、分两个输入框的草稿：只覆盖正在输入的格。 */
  const [timeDraft, setTimeDraft] = React.useState<{
    base: string
    field: "hours" | "minutes"
    text: string
  } | null>(null)
  const activeTimeDraft = timeDraft && timeDraft.base === value ? timeDraft : null
  const shownHours = activeTimeDraft?.field === "hours" ? activeTimeDraft.text : pad(time.hours)
  const shownMinutes = activeTimeDraft?.field === "minutes" ? activeTimeDraft.text : pad(time.minutes)

  /** 写入新的时分，日期沿用当前选中日；日期未选时不接受时间输入。 */
  function commitTime(field: "hours" | "minutes", text: string) {
    if (!selected) return

    const numeric = Number(text)
    if (!Number.isFinite(numeric)) {
      setTimeDraft({ base: value, field, text })
      return
    }

    const hours = field === "hours" ? Math.min(23, Math.max(0, Math.trunc(numeric))) : time.hours
    const minutes = field === "minutes" ? Math.min(59, Math.max(0, Math.trunc(numeric))) : time.minutes
    const next = formatDateTimeValue(selected, hours, minutes)

    setTimeDraft({ base: next, field, text })
    onChange(next)
  }

  /** 只在打开时同步月份：外部值变化后再次打开，日历应落在当前值所在月份。 */
  function changeOpen(next: boolean) {
    setOpen(next)

    if (next) {
      const initial = selected ?? todayDateValue()
      setMonth(
        minDate && initial < minDate
          ? minDate
          : maxDate && initial > maxDate
            ? maxDate
            : initial,
      )
    }
  }

  const disabledDays = React.useMemo(() => {
    const rules: Array<{ before: Date } | { after: Date }> = []
    if (minDate) rules.push({ before: minDate })
    if (maxDate) rules.push({ after: maxDate })

    return rules.length > 0 ? rules : undefined
  }, [minDate, maxDate])

  if (readOnly) {
    return (
      <Input
        id={fieldId}
        value={shownValue}
        readOnly
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-required={required || undefined}
        className={cn(height, className)}
      />
    )
  }

  return (
    <>
      {name === undefined ? null : (
        <input type="hidden" name={name} value={value} required={required} />
      )}

      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger
          render={
            <button
              id={fieldId}
              type="button"
              aria-label={ariaLabel ?? placeholder}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-disabled={disabled || undefined}
              disabled={disabled}
              className={cn(
                "flex w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left outline-none transition-colors",
                "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                "disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50",
                "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
                height,
                value === "" && "text-muted-foreground",
                className,
              )}
            >
              <CalendarIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className={cn("min-w-0 flex-1 truncate", emptyValue && "text-muted-foreground")}>
                {emptyValue ? placeholder : shownValue}
              </span>
            </button>
          }
        />
        <PopoverContent align="start" className="w-auto p-3">
          <DayPicker
            mode="single"
            selected={selected ?? undefined}
            month={month}
            onMonthChange={setMonth}
            onSelect={(date) => {
              if (!date) {
                onChange("")
                return
              }

              onChange(
                withTime
                  ? formatDateTimeValue(date, time.hours, time.minutes)
                  : formatDateValue(date),
              )

              // 带时间时选中日期后继续停在弹层里，方便接着调时分。
              if (!withTime) setOpen(false)
            }}
            locale={zhCN}
            weekStartsOn={1}
            disabled={disabledDays}
            startMonth={minDate ?? new Date(1900, 0)}
            endMonth={maxDate ?? new Date(2100, 11)}
            className="text-sm"
            style={
              {
                "--rdp-accent-color": "var(--primary)",
                "--rdp-accent-background-color": "var(--accent)",
                "--rdp-today-color": "var(--primary)",
                "--rdp-day-height": "2.25rem",
                "--rdp-day-width": "2.25rem",
                "--rdp-day_button-height": "2rem",
                "--rdp-day_button-width": "2rem",
                "--rdp-day_button-border-radius": "var(--radius-md)",
                "--rdp-nav_button-height": "1.75rem",
                "--rdp-nav_button-width": "1.75rem",
                "--rdp-nav-height": "2.25rem",
              } as React.CSSProperties
            }
          />

          {withTime ? (
            <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
              <div className="flex items-end gap-2">
                <div className="space-y-0.5">
                  <label
                    htmlFor={`${fieldId}-hours`}
                    className="block text-center text-[10px] text-muted-foreground"
                  >
                    时
                  </label>
                  <Input
                    id={`${fieldId}-hours`}
                    inputMode="numeric"
                    value={shownHours}
                    disabled={selected === null}
                    onChange={(event) => commitTime("hours", event.target.value)}
                    onBlur={() => setTimeDraft(null)}
                    spellCheck={false}
                    autoComplete="off"
                    aria-label="小时，0 到 23"
                    className="h-7 w-12 px-1.5 text-center text-xs tabular-nums"
                  />
                </div>

                <span className="pb-1.5 text-muted-foreground">:</span>

                <div className="space-y-0.5">
                  <label
                    htmlFor={`${fieldId}-minutes`}
                    className="block text-center text-[10px] text-muted-foreground"
                  >
                    分
                  </label>
                  <Input
                    id={`${fieldId}-minutes`}
                    inputMode="numeric"
                    value={shownMinutes}
                    disabled={selected === null}
                    onChange={(event) => commitTime("minutes", event.target.value)}
                    onBlur={() => setTimeDraft(null)}
                    spellCheck={false}
                    autoComplete="off"
                    aria-label="分钟，0 到 59"
                    className="h-7 w-12 px-1.5 text-center text-xs tabular-nums"
                  />
                </div>

                <span className="pb-1.5 text-xs text-muted-foreground">
                  {selected ? "" : "先选日期"}
                </span>
              </div>
            </div>
          ) : null}

          <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                const current = todayDateValue()
                onChange(
                  withTime
                    ? formatDateTimeValue(current, time.hours, time.minutes)
                    : formatDateValue(current),
                )
                setMonth(current)

                if (!withTime) setOpen(false)
              }}
            >
              今天
            </Button>

            {clearable ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  onChange("")
                  setOpen(false)
                }}
              >
                清除
              </Button>
            ) : null}

            {withTime ? (
              <Button
                type="button"
                size="xs"
                onClick={() => setOpen(false)}
              >
                完成
              </Button>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}

export type DateFieldProps = DatePickerProps & {
  /** 必填的可见标签。 */
  label: string
  /** 标签下方的一行说明。 */
  hint?: string
  /** 只影响 aria-invalid；错误文案由调用方渲染。 */
  error?: boolean
}

/**
 * 带可见标签的日期字段：`Label` 与 `DatePicker` 的一行组合。
 */
export function DateField({
  label,
  hint,
  error = false,
  id,
  className,
  ...picker
}: DateFieldProps) {
  const generated = React.useId()
  const fieldId = id ?? generated

  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={fieldId}>{label}</Label>

      <div aria-invalid={error || undefined}>
        <DatePicker id={fieldId} className={error ? "aria-invalid:border-destructive" : undefined} {...picker} />
      </div>

      {hint === undefined ? null : (
        <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}
