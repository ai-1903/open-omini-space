"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { Select as SelectPrimitive } from "@base-ui/react/select"
import { cn } from "cn"

import { useSurfaceMotion } from "@/hooks/use-surface-motion"
import { ChevronDownIcon, CheckIcon, ChevronUpIcon } from "lucide-react"

/* 移动端形态 */

/**
 * 视口窄于 md 时为真。
 *
 * 用 `matchMedia` 订阅而不是监听 resize 后读一次窗口宽度：断点判断只有两种结果，
 * 订阅更省，也不会在 resize 过程中产生成串的重渲染。服务端渲染时按桌面处理，
 * 弹层只在客户端交互后挂载，因此不会出现首屏不一致。
 */
function useNarrowViewport(): boolean {
  const query = "(max-width: 767px)"

  const subscribe = React.useCallback(
    (notify: () => void) => {
      if (typeof window === "undefined") return () => {}
      const media = window.matchMedia(query)
      media.addEventListener("change", notify)

      return () => media.removeEventListener("change", notify)
    },
    [],
  )

  const snapshot = React.useCallback(() => {
    if (typeof window === "undefined") return false

    return window.matchMedia(query).matches
  }, [])

  return React.useSyncExternalStore(subscribe, snapshot, () => false)
}

/** 移动端普通下拉改用的底部选择面板形态。 */
type SelectMobileMode = "sheet" | "menu"

type SelectSheetContextValue = {
  narrow: boolean
  mode: SelectMobileMode
}

const SelectSheetContext = React.createContext<SelectSheetContextValue | null>(
  null,
)

/** 把 Base UI 的 `items` 展平为「值 + 标签」条目，移动端面板与桌面下拉共用同一份。 */
function flattenSelectItems(
  items: unknown,
): Array<{ value: unknown; label: React.ReactNode }> {
  if (items === undefined || items === null) return []

  if (Array.isArray(items)) {
    const out: Array<{ value: unknown; label: React.ReactNode }> = []

    for (const entry of items) {
      if (entry === null || typeof entry !== "object") continue

      if (Array.isArray((entry as { items?: unknown }).items)) {
        out.push(
          ...flattenSelectItems((entry as { items: unknown }).items),
        )
        continue
      }

      if ("value" in entry) {
        out.push({
          value: (entry as { value: unknown }).value,
          label: (entry as { label?: React.ReactNode }).label,
        })
      }
    }

    return out
  }

  if (typeof items === "object") {
    return Object.entries(items as Record<string, React.ReactNode>).map(
      ([value, label]) => ({ value, label }),
    )
  }

  return []
}

/**
 * 一个受控的选择器根节点。
 *
 * 与 Base UI 的 `Select.Root` 同参，只多一个 `mobile`：
 *
 *   "sheet"（默认）  视口窄于 md 时改在底部弹出大行高的选择面板，桌面仍是下拉。
 *   "menu"           保持现有下拉。用于主题、样式等快速切换场景：此类操作
 *                    中下拉比整屏面板更快。
 *
 * 打开状态由本层镜像一份：底部面板需能自行关闭，而关闭意味着把 Select 的开关
 * 也置回 false。受控 `open` 原样透传，不受影响。
 */
function Select<Value, Multiple extends boolean | undefined = false>({
  mobile = "sheet",
  ...props
}: Omit<SelectPrimitive.Root.Props<Value, Multiple>, "items"> & {
  /** Base UI 的 SelectValue 依赖 items 将值映射为可读标签，强制必填避免界面露出原始值。 */
  items: NonNullable<SelectPrimitive.Root.Props<Value, Multiple>["items"]>
  mobile?: SelectMobileMode
}) {
  const narrow = useNarrowViewport()
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(
    props.defaultOpen ?? false,
  )
  const [uncontrolledValue, setUncontrolledValue] = React.useState<unknown>(
    props.defaultValue,
  )

  const open = props.open ?? uncontrolledOpen
  const value = props.value !== undefined ? props.value : uncontrolledValue

  type OpenChange = NonNullable<typeof props.onOpenChange>
  type ValueChange = NonNullable<typeof props.onValueChange>

  function handleOpenChange(next: boolean, details: Parameters<OpenChange>[1]) {
    if (props.open === undefined) setUncontrolledOpen(next)
    props.onOpenChange?.(next, details)
  }

  function handleValueChange(
    next: Parameters<ValueChange>[0],
    details: Parameters<ValueChange>[1],
  ) {
    if (props.value === undefined) setUncontrolledValue(next)
    props.onValueChange?.(next, details)
  }

  const sheetMode = narrow && mobile === "sheet"
  const items = flattenSelectItems(props.items)

  return (
    <SelectSheetContext.Provider value={{ narrow, mode: mobile }}>
      <SelectPrimitive.Root
        {...props}
        open={open}
        onOpenChange={handleOpenChange}
        onValueChange={handleValueChange}
      />

      {sheetMode ? (
        <MobileSelectSheet
          open={open}
          items={items}
          value={value}
          onSelect={(next) => {
            handleValueChange(next as Parameters<ValueChange>[0], undefined as never)
            handleOpenChange(false, undefined as never)
          }}
          onCancel={() => handleOpenChange(false, undefined as never)}
        />
      ) : null}
    </SelectSheetContext.Provider>
  )
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn("scroll-my-1 p-1", className)}
      {...props}
    />
  )
}

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn("flex flex-1 text-left", className)}
      {...props}
    />
  )
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default"
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "flex min-w-0 max-w-full items-center justify-between gap-1.5 rounded-lg border border-input bg-card py-2 pr-2.5 pl-3 text-sm whitespace-nowrap shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground data-[size=default]:h-(--form-control-height) data-[size=sm]:h-8 data-[size=sm]:rounded-[min(var(--radius-md),10px)] *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 dark:bg-input/30 dark:shadow-none dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        size === "sm" ? "w-fit" : "w-(--form-control-compact)",
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon
        render={
          <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground" />
        }
      />
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  alignItemWithTrigger = true,
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
  >) {
  /* 按自身尺寸决定时长与曲线，见 hooks/use-surface-motion.ts。 */
  const surfaceRef = useSurfaceMotion<HTMLDivElement>()
  const sheet = React.useContext(SelectSheetContext)

  /*
    窄屏且选择器用底部面板时，此处不渲染原生弹层 —— 面板由根节点绘制。
    `items` 已由根节点保存，触发器上的当前值照常显示。
  */
  if (sheet !== null && sheet.narrow && sheet.mode === "sheet") return null

  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
        className="isolate z-50"
      >
        <SelectPrimitive.Popup
          ref={surfaceRef}
          data-slot="select-content"
          data-align-trigger={alignItemWithTrigger}
          className={cn("surface-motion relative isolate z-50 max-h-(--available-height) w-(--anchor-width) min-w-36 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-xl bg-popover p-1 text-popover-foreground shadow-[0_16px_36px_-6px_rgba(0,0,0,0.12),0_4px_12px_-2px_rgba(0,0,0,0.06)] ring-1 ring-foreground/10 dark:shadow-[0_20px_44px_-8px_rgba(0,0,0,0.72)] data-[align-trigger=true]:animate-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95", className )}
          {...props}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.List>{children}</SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({
  className,
  ...props
}: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn("px-1.5 py-1 text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex w-full cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className
      )}
      {...props}
    >
      <SelectPrimitive.ItemText className="flex flex-1 shrink-0 gap-2 whitespace-nowrap">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator
        render={
          <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center" />
        }
      >
        <CheckIcon className="pointer-events-none" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "top-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronUpIcon
      />
    </SelectPrimitive.ScrollUpArrow>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "bottom-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronDownIcon
      />
    </SelectPrimitive.ScrollDownArrow>
  )
}

/* 移动端底部面板 */

/**
 * 底部选择面板：大行高、当前项打勾、右上角取消。
 *
 * 与桌面下拉同一份条目（`items`），只是呈现方式不同。面板本身用 Dialog 原语，
 * 因此焦点圈定、Esc 关闭与背景滚动锁定沿用项目既有实现。
 */
function MobileSelectSheet({
  open,
  items,
  value,
  onSelect,
  onCancel,
}: {
  open: boolean
  items: Array<{ value: unknown; label: React.ReactNode }>
  value: unknown
  onSelect: (value: unknown) => void
  onCancel: () => void
}) {
  const rowRefs = React.useRef<Array<HTMLButtonElement | null>>([])

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const current = rowRefs.current.findIndex(
      (row) => row === document.activeElement,
    )

    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    if (items.length === 0) return

    event.preventDefault()

    const direction = event.key === "ArrowDown" ? 1 : -1
    const start = current < 0 ? (direction === 1 ? -1 : 0) : current
    const next = (start + direction + items.length) % items.length
    rowRefs.current[next]?.focus()
  }

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-[130] bg-black/40" />
        <DialogPrimitive.Popup
          className={cn(
            "fixed inset-x-0 bottom-0 z-[130] flex max-h-[70dvh] flex-col overflow-hidden rounded-t-2xl bg-popover text-popover-foreground shadow-2xl outline-none",
            "pb-[env(safe-area-inset-bottom)]",
            "data-open:animate-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:slide-out-to-bottom-2 motion-reduce:animate-none",
          )}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-border/60 px-4 py-2">
            <DialogPrimitive.Title className="text-sm font-medium text-muted-foreground">
              选择一项
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              className="rounded-md px-2 py-1 text-sm font-medium text-primary transition-colors hover:bg-muted"
            >
              取消
            </DialogPrimitive.Close>
          </div>

          <div
            role="listbox"
            aria-label="选项"
            onKeyDown={handleKeyDown}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            {items.map((item, index) => {
              const selected = item.value === value

              return (
                <button
                  key={String(item.value) + String(index)}
                  ref={(element) => {
                    rowRefs.current[index] = element
                  }}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => onSelect(item.value)}
                  className={cn(
                    "flex min-h-12 w-full items-center justify-between gap-3 border-b border-border/60 px-4 py-3 text-left text-base transition-colors last:border-b-0",
                    "focus-visible:bg-muted focus-visible:outline-none active:bg-muted",
                    selected ? "font-medium text-foreground" : "text-foreground/80",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {selected ? (
                    <CheckIcon aria-hidden className="size-5 shrink-0 text-primary" />
                  ) : null}
                </button>
              )
            })}
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
