"use client"

import { motion, useReducedMotion, type Transition } from "motion/react"
import Link from "next/link"
import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * 分段选择器：一排等宽段，选中段以滑块标出。
 *
 * 规格来自用户：容器高 48、内边距 2、段间距 4、居中，胶囊底色为中性灰；选中段
 * 高 44、内边距 5px 4px、白底（深色取控制台 Stack 前景）、带一层柔和投影，圆角为
 * 全圆。未选中段不画背景。
 *
 * 组件分两种用法：
 *
 *   SegmentedPicker      受控按钮组。选中值由调用方持有，方向键、Home、End 可切换。
 *   SegmentedLinkTabs    每段是一个链接。用于「一页一路由」的视图切换，默认不预取。
 *
 * 滑块用 Motion 的共享布局动画移动，曲线为弹簧（非线性）；减弱动效下直接落位。
 * 容器与选中段都按角色给出 tablist / tab 语义。
 */

/** 一段的视觉与行为描述。 */
export type SegmentedOption<T extends string = string> = {
  value: T
  label: string
  /** 图标。尺寸由组件统一到 1rem，不需要调用方再写。 */
  icon?: React.ReactNode
  disabled?: boolean
}

export type SegmentedPickerProps<T extends string = string> = {
  value: T
  onChange: (value: T) => void
  options: readonly SegmentedOption<T>[]
  /** 无障碍名称，例如「统计范围」。 */
  ariaLabel: string
  /** 整组禁用。 */
  disabled?: boolean
  /** 整行铺满：选项等分；窄屏默认就全宽，桌面默认按内容等分，传 true 则桌面也铺满。 */
  fullWidth?: boolean
  /**
   * 横向滚动模式。选项多、文案长时不再等分压缩，每段按自身内容取宽，
   * 容器溢出时横向滚动，标签不做省略。适用于评论状态一类五档以上带计数的筛选。
   */
  scrollable?: boolean
  /**
   * 外观变体。`world` 是浪漫绮绘「世界」主题的黄黑直角色块；
   * 默认外观与后台所有列表完全同一套。
   */
  variant?: "default" | "world"
  /**
   * 每个分段的最小宽度。整组按最长内容与该项取大者等分，因此短词与长词同组时
   * 也不会出现宽窄不一的原子。
   */
  minSegmentWidth?: string
  className?: string
}

const SEGMENT_TRANSITION: Transition = {
  type: "spring",
  stiffness: 480,
  damping: 38,
  mass: 0.7,
}

const CONTAINER_STYLE: React.CSSProperties = {
  padding: 2,
  gap: 4,
  borderRadius: "calc(infinity * 1px)",
}

const SEGMENT_STYLE: React.CSSProperties = {
  borderRadius: "calc(infinity * 1px)",
}

const INDICATOR_STYLE: React.CSSProperties = {
  borderRadius: "calc(infinity * 1px)",
}

/** 段内文字与图标。选中与否只改色，不改尺寸。 */
function SegmentContent({
  option,
}: {
  option: SegmentedOption
}) {
  return (
    <>
      {option.icon === undefined ? null : (
        <span aria-hidden className="shrink-0 [&_svg]:size-4">
          {option.icon}
        </span>
      )}
      <span className="whitespace-nowrap">
        {option.label}
      </span>
    </>
  )
}

export function SegmentedPicker<T extends string = string>({
  value,
  onChange,
  options,
  ariaLabel,
  disabled = false,
  fullWidth = false,
  scrollable = false,
  minSegmentWidth = "4rem",
  variant = "default",
  className,
}: SegmentedPickerProps<T>) {
  const reduceMotion = useReducedMotion() ?? false
  const layoutId = React.useId()
  const segmentRefs = React.useRef<Array<HTMLButtonElement | null>>([])

  const selectedIndex = options.findIndex(
    (option) => option.value === value && !option.disabled,
  )
  const firstEnabled = options.findIndex((option) => !option.disabled)
  const focusIndex = selectedIndex >= 0 ? selectedIndex : firstEnabled

  function focusSegment(index: number) {
    segmentRefs.current[index]?.focus()
  }

  /** 选择下一个可用段；方向键与 Home / End 都走本函数。 */
  function move(direction: 1 | -1 | "first" | "last") {
    if (disabled) return

    const enabled = options
      .map((option, index) => ({ option, index }))
      .filter((entry) => !entry.option.disabled)

    if (enabled.length === 0) return

    let target: { option: SegmentedOption<T>; index: number }

    if (direction === "first") {
      target = enabled[0]
    } else if (direction === "last") {
      target = enabled[enabled.length - 1]
    } else {
      const current = enabled.findIndex(
        (entry) => entry.option.value === value,
      )
      const start = current < 0 ? (direction === 1 ? -1 : 0) : current
      target = enabled[(start + direction + enabled.length) % enabled.length]
    }

    onChange(target.option.value)
    focusSegment(target.index)
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault()
      move(1)
      return
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault()
      move(-1)
      return
    }
    if (event.key === "Home") {
      event.preventDefault()
      move("first")
      return
    }
    if (event.key === "End") {
      event.preventDefault()
      move("last")
    }
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      aria-disabled={disabled || undefined}
      onKeyDown={handleKeyDown}
      className={cn(
        "segmented-picker h-(--form-control-height) items-center",
        scrollable
          ? "flex flex-row w-full justify-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:mx-auto md:w-fit"
          : "inline-grid grid-flow-col auto-cols-fr max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        !scrollable && (fullWidth ? "grid w-full" : "w-full md:w-fit"),
        scrollable && fullWidth && "md:w-full",
        variant === "world" && "segmented-picker--world",
        disabled && "pointer-events-none opacity-50",
        className,
      )}
      style={CONTAINER_STYLE}
    >
      {options.map((option, index) => {
        const active = option.value === value && !option.disabled
        const focusable = index === focusIndex

        return (
          <button
            key={option.value}
            ref={(element) => {
              segmentRefs.current[index] = element
            }}
            type="button"
            role="tab"
            aria-selected={active}
            aria-disabled={option.disabled || disabled || undefined}
            disabled={option.disabled || disabled}
            tabIndex={focusable ? 0 : -1}
            onClick={() => {
              if (option.disabled || disabled) return
              onChange(option.value)
            }}
            className={cn(
              "segmented-picker__atom relative flex h-[calc(var(--form-control-height)-4px)] items-center justify-center px-3 text-[13px] outline-none select-none",
              scrollable ? "flex-none" : "min-w-max",
              "focus-visible:ring-3 focus-visible:ring-ring/50",
              active && "font-medium",
              option.disabled && "cursor-not-allowed opacity-50",
            )}
            style={{ ...SEGMENT_STYLE, minWidth: minSegmentWidth }}
          >
            {active ? (
              <motion.span
                aria-hidden
                layoutId={reduceMotion ? undefined : layoutId}
                transition={reduceMotion ? { duration: 0 } : SEGMENT_TRANSITION}
                className="segmented-picker__indicator absolute inset-0"
                style={INDICATOR_STYLE}
              />
            ) : null}

            <span className="relative z-10 flex items-center justify-center gap-1.5">
              <SegmentContent option={option} />
            </span>
          </button>
        )
      })}
    </div>
  )
}

/* 链接形态 */

export type SegmentedLinkItem = {
  href: string
  label: string
  icon?: React.ReactNode
  /** 当前地址命中该段时为真。 */
  active: boolean
}

export type SegmentedLinkTabsProps = {
  items: readonly SegmentedLinkItem[]
  /** 无障碍名称，例如「法律与监管」。 */
  ariaLabel: string
  /** 默认不预取：该类链接多用于切换到尚未访问的视图。 */
  prefetch?: boolean
  fullWidth?: boolean
  /** 横向滚动模式，规则与按钮形态一致。 */
  scrollable?: boolean
  /** 每个分段的最小宽度，规则与按钮形态一致。 */
  minSegmentWidth?: string
  /** 外观变体，与按钮形态共用同一套。 */
  variant?: "default" | "world"
  className?: string
}

/**
 * 链接形态的分段选择器。每一段都是 Next `Link`，因此保留「一页一路由」的语义。
 *
 * 焦点模型与按钮形态一致：当前段可 Tab 进入，方向键 / Home / End 在段之间移动焦点，
 * 回车由链接原生处理。默认 `prefetch={false}`，避免为尚未打开的视图预先取数。
 */
export function SegmentedLinkTabs({
  items,
  ariaLabel,
  prefetch = false,
  fullWidth = false,
  scrollable = false,
  minSegmentWidth = "4rem",
  variant = "default",
  className,
}: SegmentedLinkTabsProps) {
  const reduceMotion = useReducedMotion() ?? false
  const layoutId = React.useId()
  const linkRefs = React.useRef<Array<HTMLAnchorElement | null>>([])

  const activeIndex = items.findIndex((item) => item.active)
  const focusIndex = activeIndex >= 0 ? activeIndex : 0

  function focusLink(index: number) {
    linkRefs.current[index]?.focus()
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (items.length === 0) return

    let next: number | null = null

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = (focusIndex + 1) % items.length
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = (focusIndex - 1 + items.length) % items.length
    } else if (event.key === "Home") {
      next = 0
    } else if (event.key === "End") {
      next = items.length - 1
    }

    if (next === null) return

    event.preventDefault()
    focusLink(next)
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      onKeyDown={handleKeyDown}
      className={cn(
        "segmented-picker h-(--form-control-height) items-center",
        scrollable
          ? "flex flex-row w-full justify-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:mx-auto md:w-fit"
          : "inline-grid grid-flow-col auto-cols-fr max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        !scrollable && (fullWidth ? "grid w-full" : "w-full md:w-fit"),
        scrollable && fullWidth && "md:w-full",
        variant === "world" && "segmented-picker--world",
        className,
      )}
      style={CONTAINER_STYLE}
    >
      {items.map((item, index) => (
        <Link
          key={item.href}
          ref={(element) => {
            linkRefs.current[index] = element
          }}
          href={item.href}
          prefetch={prefetch}
          role="tab"
          aria-selected={item.active}
          aria-current={item.active ? "page" : undefined}
          tabIndex={index === focusIndex ? 0 : -1}
          className={cn(
            "segmented-picker__atom relative flex h-11 items-center justify-center px-2.5 py-[5px] text-sm outline-none select-none md:h-9 md:px-3 md:py-0.5 md:text-[13px]",
            scrollable ? "flex-none" : "min-w-max",
            "focus-visible:ring-3 focus-visible:ring-ring/50",
            item.active && "font-medium",
          )}
          style={{ ...SEGMENT_STYLE, minWidth: minSegmentWidth }}
        >
          {item.active ? (
            <motion.span
              aria-hidden
              layoutId={reduceMotion ? undefined : layoutId}
              transition={reduceMotion ? { duration: 0 } : SEGMENT_TRANSITION}
              className="segmented-picker__indicator absolute inset-0"
              style={INDICATOR_STYLE}
            />
          ) : null}

          <span className="relative z-10 flex items-center justify-center gap-1.5">
            {item.icon === undefined ? null : (
              <span aria-hidden className="shrink-0 [&_svg]:size-4">
                {item.icon}
              </span>
            )}
            <span className="whitespace-nowrap">
              {item.label}
            </span>
          </span>
        </Link>
      ))}
    </div>
  )
}
