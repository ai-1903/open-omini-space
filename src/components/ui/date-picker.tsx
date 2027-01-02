"use client"

import { zhCN } from "date-fns/locale"
import { CalendarIcon, ChevronDownIcon } from "lucide-react"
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
 * 日期选择器：统一编辑台视觉规范的日历与时间选择控件。
 *
 * 默认取值 `YYYY-MM-DD`，`withTime` 时取值为 `YYYY-MM-DDTHH:mm`，右侧并排提供
 * 滚动式「时 : 分」选择列；另提供 `DateRangePicker` 支持快捷区间预设与连续起止高亮。
 */

export type { DateValue }

const HOURS = Array.from({ length: 24 }, (_, i) => i)
const MINUTES = Array.from({ length: 60 }, (_, i) => i)

const CALENDAR_STYLE = {
  "--rdp-accent-color": "var(--primary)",
  "--rdp-accent-background-color": "var(--accent)",
  "--rdp-today-color": "var(--primary)",
  "--rdp-day-height": "2.25rem",
  "--rdp-day-width": "2.25rem",
  "--rdp-day_button-height": "2rem",
  "--rdp-day_button-width": "2rem",
  "--rdp-day_button-border-radius": "0.5rem",
  "--rdp-nav_button-height": "1.75rem",
  "--rdp-nav_button-width": "1.75rem",
  "--rdp-nav-height": "2.25rem",
} as React.CSSProperties

const SINGLE_CLASS_NAMES = {
  month_caption: "flex items-center justify-center h-9 font-semibold text-sm tracking-tight",
  nav: "flex items-center justify-between absolute inset-x-0 top-0 h-9 pointer-events-none",
  button_previous:
    "pointer-events-auto inline-flex size-7 items-center justify-center rounded-lg border border-border/80 bg-card text-muted-foreground shadow-[0_1px_2px_oklch(0_0_0/4%)] transition-colors hover:bg-muted hover:text-foreground",
  button_next:
    "pointer-events-auto inline-flex size-7 items-center justify-center rounded-lg border border-border/80 bg-card text-muted-foreground shadow-[0_1px_2px_oklch(0_0_0/4%)] transition-colors hover:bg-muted hover:text-foreground",
  weekday: "text-xs font-normal text-muted-foreground pb-1.5",
  outside: "opacity-35",
  selected:
    "[&>button]:bg-primary! [&>button]:text-primary-foreground! [&>button]:border-transparent! [&>button]:font-medium! [&>button]:shadow-xs",
  today: "[&>button]:font-semibold [&>button]:text-primary",
  day_button:
    "inline-flex size-8 items-center justify-center rounded-lg text-[13px] tabular-nums transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
  chevron: "size-3.5 fill-current",
} as const

const RANGE_CLASS_NAMES = {
  ...SINGLE_CLASS_NAMES,
  range_start:
    "rounded-l-lg bg-primary/10! [&>button]:bg-primary! [&>button]:text-primary-foreground! [&>button]:border-transparent! [&>button]:font-medium! [&>button]:shadow-xs",
  range_end:
    "rounded-r-lg bg-primary/10! [&>button]:bg-primary! [&>button]:text-primary-foreground! [&>button]:border-transparent! [&>button]:font-medium! [&>button]:shadow-xs",
  range_middle:
    "bg-primary/10! [&>button]:bg-transparent! [&>button]:text-primary! [&>button]:rounded-none!",
} as const

export type DatePickerProps = {
  id?: string
  name?: string
  value: DateValue
  onChange: (value: DateValue) => void
  ariaLabel?: string
  placeholder?: string
  disabled?: boolean
  readOnly?: boolean
  clearable?: boolean
  required?: boolean
  min?: DateValue
  max?: DateValue
  className?: string
  size?: "default" | "sm"
  withTime?: boolean
}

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

  const height = size === "sm" ? "h-8 text-xs" : "h-(--form-control-height) text-sm"
  const pad = (part: number) => String(part).padStart(2, "0")
  const shownValue = parts
    ? `${formatDateValue(parts.date)} ${pad(parts.hours)}:${pad(parts.minutes)}`
    : value
  const emptyValue = parts !== null ? false : value === ""

  function pickTime(nextHours: number, nextMinutes: number) {
    const baseDate = selected ?? todayDateValue()
    onChange(formatDateTimeValue(baseDate, nextHours, nextMinutes))
  }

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
                "flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-left shadow-[0_1px_2px_oklch(0_0_0/5%)] outline-none transition-colors dark:bg-input/30 dark:shadow-none",
                "hover:border-foreground/20 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                "disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50",
                "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
                height,
                value === "" && "text-muted-foreground",
                className,
              )}
            >
              <span className="inline-flex min-w-0 flex-1 items-center gap-2 truncate tabular-nums">
                <CalendarIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className={cn("min-w-0 flex-1 truncate", emptyValue && "text-muted-foreground")}>
                  {emptyValue ? placeholder : shownValue}
                </span>
              </span>
              <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          }
        />
        <PopoverContent align="start" className="w-auto overflow-hidden p-0">
          <div className="flex flex-col sm:flex-row">
            <div className="p-3">
              <DayPicker
                mode="single"
                showOutsideDays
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

                  if (!withTime) setOpen(false)
                }}
                locale={zhCN}
                weekStartsOn={1}
                disabled={disabledDays}
                startMonth={minDate ?? new Date(1900, 0)}
                endMonth={maxDate ?? new Date(2100, 11)}
                className="relative text-sm"
                classNames={SINGLE_CLASS_NAMES}
                style={CALENDAR_STYLE}
              />
            </div>

            {withTime ? (
              <div className="flex flex-col border-t border-border/60 sm:w-36 sm:border-t-0 sm:border-l">
                <div className="flex h-10 shrink-0 items-center justify-center border-b border-border/50 text-xs font-medium text-muted-foreground">
                  时 : 分
                </div>
                <div className="grid max-h-56 flex-1 grid-cols-2 divide-x divide-border/50 overflow-hidden">
                  <div
                    role="listbox"
                    aria-label="小时"
                    className="overflow-y-auto p-1.5 [scrollbar-width:thin]"
                  >
                    {HOURS.map((hour) => {
                      const active = selected !== null && time.hours === hour
                      return (
                        <button
                          key={hour}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => pickTime(hour, time.minutes)}
                          className={cn(
                            "mb-0.5 flex h-7 w-full items-center justify-center rounded-md text-xs tabular-nums transition-colors",
                            active
                              ? "bg-primary font-medium text-primary-foreground shadow-xs"
                              : "text-foreground/80 hover:bg-muted hover:text-foreground",
                          )}
                        >
                          {pad(hour)}
                        </button>
                      )
                    })}
                  </div>
                  <div
                    role="listbox"
                    aria-label="分钟"
                    className="overflow-y-auto p-1.5 [scrollbar-width:thin]"
                  >
                    {MINUTES.map((minute) => {
                      const active = selected !== null && time.minutes === minute
                      return (
                        <button
                          key={minute}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => pickTime(time.hours, minute)}
                          className={cn(
                            "mb-0.5 flex h-7 w-full items-center justify-center rounded-md text-xs tabular-nums transition-colors",
                            active
                              ? "bg-primary font-medium text-primary-foreground shadow-xs"
                              : "text-foreground/80 hover:bg-muted hover:text-foreground",
                          )}
                        >
                          {pad(minute)}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/20 px-3 py-2">
            <button
              type="button"
              onClick={() => {
                const now = new Date()
                onChange(
                  withTime
                    ? formatDateTimeValue(now, now.getHours(), now.getMinutes())
                    : formatDateValue(now),
                )
                setMonth(now)
                if (!withTime) setOpen(false)
              }}
              className="text-xs font-medium text-primary transition-colors hover:opacity-80"
            >
              {withTime ? "此刻" : "今天"}
            </button>

            <div className="flex items-center gap-1.5">
              {clearable && !emptyValue ? (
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
                  确定
                </Button>
              ) : null}
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}

export type DateFieldProps = DatePickerProps & {
  label: string
  hint?: string
  error?: boolean
}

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

export type DateRangeValue = {
  from: DateValue
  to: DateValue
}

export type DateRangePreset = {
  label: string
  range: () => DateRangeValue
}

function shiftDays(base: Date, delta: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta)
}

function countRangeDays(from: Date | undefined, to: Date | undefined): number | null {
  if (!from || !to) return null
  const ms = to.getTime() - from.getTime()
  if (ms < 0) return null
  return Math.round(ms / 86_400_000) + 1
}

const DEFAULT_RANGE_PRESETS: readonly DateRangePreset[] = [
  {
    label: "今天",
    range: () => {
      const today = formatDateValue(todayDateValue())
      return { from: today, to: today }
    },
  },
  {
    label: "近 7 天",
    range: () => {
      const now = new Date()
      return { from: formatDateValue(shiftDays(now, -6)), to: formatDateValue(now) }
    },
  },
  {
    label: "近 30 天",
    range: () => {
      const now = new Date()
      return { from: formatDateValue(shiftDays(now, -29)), to: formatDateValue(now) }
    },
  },
  {
    label: "本月",
    range: () => {
      const now = new Date()
      const start = new Date(now.getFullYear(), now.getMonth(), 1)
      return { from: formatDateValue(start), to: formatDateValue(now) }
    },
  },
  {
    label: "近一年",
    range: () => {
      const now = new Date()
      const start = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate())
      return { from: formatDateValue(start), to: formatDateValue(now) }
    },
  },
]

export type DateRangePickerProps = {
  id?: string
  value: DateRangeValue
  onChange: (value: DateRangeValue) => void
  ariaLabel?: string
  placeholder?: string
  disabled?: boolean
  clearable?: boolean
  presets?: readonly DateRangePreset[]
  className?: string
}

export function DateRangePicker({
  id,
  value,
  onChange,
  ariaLabel,
  placeholder = "选择日期区间",
  disabled = false,
  clearable = true,
  presets = DEFAULT_RANGE_PRESETS,
  className,
}: DateRangePickerProps) {
  const generatedId = React.useId()
  const fieldId = id ?? generatedId
  const [open, setOpen] = React.useState(false)

  const fromDate = parseDateValue(value.from) ?? undefined
  const toDate = parseDateValue(value.to) ?? undefined
  const [month, setMonth] = React.useState<Date>(() => fromDate ?? new Date())

  const daysCount = countRangeDays(fromDate, toDate)
  const displayText =
    value.from && value.to
      ? `${value.from} 至 ${value.to}`
      : value.from
        ? `${value.from} 至 …`
        : placeholder

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next && fromDate) setMonth(fromDate)
        setOpen(next)
      }}
    >
      <PopoverTrigger
        render={
          <button
            id={fieldId}
            type="button"
            disabled={disabled}
            aria-label={ariaLabel}
            className={cn(
              "flex h-(--form-control-height) w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-sm shadow-[0_1px_2px_oklch(0_0_0/5%)] transition-colors outline-none hover:border-foreground/20 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:shadow-none",
              !value.from && "text-muted-foreground",
              className,
            )}
          >
            <span className="inline-flex min-w-0 items-center gap-2 truncate tabular-nums">
              <CalendarIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{displayText}</span>
            </span>
            {daysCount !== null ? (
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                共 {daysCount} 天
              </span>
            ) : (
              <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            )}
          </button>
        }
      />

      <PopoverContent align="start" className="w-auto overflow-hidden p-0">
        <div className="flex flex-col sm:flex-row">
          {presets.length > 0 ? (
            <div className="flex gap-1 overflow-x-auto border-b border-border/60 bg-muted/20 p-2 sm:w-28 sm:flex-col sm:border-r sm:border-b-0">
              {presets.map((preset) => {
                const candidate = preset.range()
                const active = candidate.from === value.from && candidate.to === value.to
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      onChange(candidate)
                      const parsed = parseDateValue(candidate.from)
                      if (parsed) setMonth(parsed)
                    }}
                    className={cn(
                      "shrink-0 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
                      active
                        ? "bg-primary/12 font-medium text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
          ) : null}

          <div className="p-3">
            <DayPicker
              mode="range"
              showOutsideDays
              locale={zhCN}
              weekStartsOn={1}
              month={month}
              onMonthChange={setMonth}
              selected={fromDate ? { from: fromDate, to: toDate } : undefined}
              onSelect={(range) => {
                onChange({
                  from: range?.from ? formatDateValue(range.from) : "",
                  to: range?.to ? formatDateValue(range.to) : "",
                })
              }}
              className="relative text-sm"
              classNames={RANGE_CLASS_NAMES}
              style={CALENDAR_STYLE}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/60 bg-muted/20 px-3 py-2">
          <span className="text-xs tabular-nums text-muted-foreground">
            {value.from && value.to
              ? `${value.from.replaceAll("-", "/")} — ${value.to.replaceAll("-", "/")}`
              : "请选择起止日期"}
          </span>
          <div className="flex items-center gap-1.5">
            {clearable && (value.from || value.to) ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  onChange({ from: "", to: "" })
                  setOpen(false)
                }}
              >
                清除
              </Button>
            ) : null}
            <Button type="button" size="xs" onClick={() => setOpen(false)}>
              应用区间
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
