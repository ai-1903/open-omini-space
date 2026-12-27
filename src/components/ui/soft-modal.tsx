"use client"

import { XIcon } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion, type Transition } from "motion/react"
import * as React from "react"
import { createPortal } from "react-dom"

import { lockPageScroll as acquirePageScrollLock } from "@/lib/browser-scroll-lock"

import { cn } from "@/lib/utils"
import { useModalSizeMotion } from "@/components/ui/use-modal-size-motion"

/* 层管理 */

/**
 * 叠放顺序与滚动锁的共享状态。
 *
 * 不使用 Base UI Dialog 的原因：SoftModal 需要与现有反馈 Modal 分层共存（基础层级
 * 100 对 110），并且要显式规定「只有最上层响应 Escape 与遮罩点击」。把栈放在模块
 * 作用域里，各个实例只订阅所在下标，层级变化时再重算 z-index。
 *
 * 模块作用域同时承载滚动锁的计数：每开一层加一，最后一层关闭时才把页面还原，
 * 因此多层叠放期间页面始终锁住。
 */

type LayerId = string

const layers: LayerId[] = []
const listeners = new Set<() => void>()

let releasePageScroll: (() => void) | undefined

function notifyLayers() {
  for (const listener of listeners) listener()
}

function subscribeLayers(listener: () => void) {
  listeners.add(listener)

  return () => {
    listeners.delete(listener)
  }
}

function layerDepth(id: LayerId): number {
  return layers.indexOf(id)
}

function isTopLayer(id: LayerId): boolean {
  return layers[layers.length - 1] === id
}

function registerLayer(id: LayerId) {
  if (layers.includes(id)) return

  layers.push(id)
  if (layers.length === 1) releasePageScroll = acquirePageScrollLock()
  notifyLayers()
}

function unregisterLayer(id: LayerId) {
  const index = layers.indexOf(id)
  if (index === -1) return

  layers.splice(index, 1)
  if (layers.length === 0) {
    releasePageScroll?.()
    releasePageScroll = undefined
  }
  notifyLayers()
}

/** 让某一层在叠放顺序变化时重新渲染，返回下标（-1 表示未挂载）。 */
function useLayerDepth(id: LayerId): number {
  return React.useSyncExternalStore(
    subscribeLayers,
    () => layerDepth(id),
    () => -1,
  )
}

/* 尺寸 */

/** 遮罩与面板的层级基数。反馈 Modal 是 110、选择器是 130，均高于此处。 */
const LAYER_BASE = 100

/** 面板入场与退场的曲线与时值，照 betaDevuki 的设备弹窗。 */
const PANEL_TRANSITION: Transition = {
  duration: 0.4,
  ease: [0.4, 0, 0.2, 1],
}

/** 遮罩淡入淡出比面板快，与参考实现一致。 */
const SCRIM_TRANSITION: Transition = {
  duration: 0.3,
  ease: [0.4, 0, 0.2, 1],
}

const REDUCED_TRANSITION: Transition = { duration: 0.15 }

/** 无标题时的无障碍名称。 */
const DEFAULT_LABEL = "弹窗"

/** 媒体区底色：基础背景与前景色极轻混合，浅色近似设置页的 F2F2F7，深色近似黑。 */
const MEDIA_SURFACE_CLASS =
  "bg-[color-mix(in_oklab,var(--background),var(--foreground)_5%)] dark:bg-[color-mix(in_oklab,var(--background),var(--foreground)_2%)]"

/*
  只在客户端渲染。用 useSyncExternalStore 读「是否已 hydrate」，而不是在 effect 里
  setState —— 后一种写法会让服务端与客户端首次渲染的树不一致，也过不了 set-state
  的 lint 规则。
*/
const subscribeNever = () => () => {}

function useHydrated(): boolean {
  return React.useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  )
}

export type SoftModalProps = {
  /** 是否打开。关闭时先播退场动画再卸载。 */
  open: boolean
  onClose: () => void
  title?: React.ReactNode
  description?: React.ReactNode
  /** 头部媒体：图片地址或任意节点；为空则不显示媒体区。 */
  media?: React.ReactNode | string | null
  /** 正文内容。与 description 都放进滚动区。 */
  children?: React.ReactNode
  /** 底部操作区，位于滚动区之外。 */
  footer?: React.ReactNode
  /** 面板最大宽度，默认 420。数字按 px 处理。 */
  width?: number | string
  /** 面板圆角，默认 24。工业风等主题用更小的值。 */
  radius?: number
  /** 头部媒体区高度，默认 240。 */
  mediaHeight?: number
  /**
   * 渲染形态。
   * - `default` 头部媒体加正文卡片。
   * - `media` 不渲染默认头与正文外壳，交给 `SoftModalMedia` 铺满整块。
   */
  variant?: "default" | "media"
  /** 面板的无障碍名称。有 title 时由 title 承担。 */
  label?: string
  /** 允许 Escape 与遮罩点击关闭，默认 true。 */
  dismissible?: boolean
  className?: string
}

type SoftModalLayerProps = SoftModalProps & { layerId: string }

/**
 * 一层 SoftModal。挂载在 AnimatePresence 下，负责动画、层级与焦点。
 *
 * 拆成独立组件是退场动画的前提：AnimatePresence 要看到子元素被移除才会播退场，
 * 因此条件渲染必须发生在外层；而层级、焦点该类副作用只应在单层挂载期间存在。
 */
function SoftModalLayer({
  open,
  onClose,
  title,
  description,
  media,
  children,
  footer,
  width = 420,
  radius = 24,
  mediaHeight = 240,
  variant = "default",
  label,
  dismissible = true,
  className,
  layerId,
}: SoftModalLayerProps) {
  const reduceMotion = useReducedMotion() ?? false
  const { shellRef, naturalRef, guideRef } = useModalSizeMotion(reduceMotion)
  const titleId = React.useId()
  const descriptionId = React.useId()
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const closeRef = React.useRef<HTMLButtonElement | null>(null)
  const previousFocusRef = React.useRef<HTMLElement | null>(null)

  const depth = useLayerDepth(layerId)
  const top = depth >= 0 && depth === layers.length - 1

  /* 注册层级、锁滚动、接管焦点；退出时按相反顺序恢复。 */
  React.useLayoutEffect(() => {
    registerLayer(layerId)
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null

    const frame = window.requestAnimationFrame(() => {
      closeRef.current?.focus({ preventScroll: true })
    })

    return () => {
      window.cancelAnimationFrame(frame)
      unregisterLayer(layerId)
      previousFocusRef.current?.focus({ preventScroll: true })
      previousFocusRef.current = null
    }
  }, [layerId])

  /* 只有最上层响应 Escape。 */
  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (!open || !dismissible || !isTopLayer(layerId)) return

      event.preventDefault()
      onClose()
    }

    document.addEventListener("keydown", handleKeyDown)

    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [dismissible, layerId, onClose, open])

  /* 焦点圈定：Tab 在本层内循环，不落到背景页面。 */
  function handlePanelKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab" || !isTopLayer(layerId)) return

    const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
    )
    if (!focusable || focusable.length === 0) {
      event.preventDefault()
      panelRef.current?.focus({ preventScroll: true })
      return
    }

    const first = focusable[0]
    const last = focusable[focusable.length - 1]

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const maxWidth = typeof width === "number" ? `${width}px` : width
  const isMedia = variant === "media"
  const hasTitle = title !== undefined && title !== null
  const zIndex = LAYER_BASE + Math.max(depth, 0)

  const overlay = (
    <motion.div
      className="fixed inset-0 flex items-center justify-center p-4"
      style={{ zIndex }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={reduceMotion ? REDUCED_TRANSITION : SCRIM_TRANSITION}
    >
      <div
        aria-hidden
        onClick={() => {
          if (dismissible && isTopLayer(layerId)) onClose()
        }}
        className={cn(
          "absolute inset-0 backdrop-blur-[20px]",
          "bg-[rgba(255,255,255,0.5)] dark:bg-[rgba(0,0,0,0.5)]",
        )}
      />

      <div ref={guideRef} className="relative flex w-[90%] justify-center" style={{ maxWidth }}>
      <motion.div
        ref={(node) => { panelRef.current = node; shellRef.current = node }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={hasTitle ? titleId : undefined}
        aria-label={hasTitle ? undefined : (label ?? DEFAULT_LABEL)}
        aria-describedby={description !== undefined ? descriptionId : undefined}
        aria-hidden={top ? undefined : true}
        inert={!top || undefined}
        tabIndex={-1}
        onKeyDown={handlePanelKeyDown}
        initial={{
          opacity: 0,
          y: reduceMotion ? 0 : 30,
          scale: reduceMotion ? 1 : 0.95,
        }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{
          opacity: 0,
          y: reduceMotion ? 0 : 30,
          scale: reduceMotion ? 1 : 0.95,
        }}
        transition={reduceMotion ? REDUCED_TRANSITION : PANEL_TRANSITION}
        className={cn(
          "relative flex max-h-[85dvh] w-full flex-col overflow-hidden",
          "border border-border/60 bg-card",
          "shadow-[0_30px_60px_rgba(0,0,0,0.15)]",
          "outline-none",
          className,
        )}
        style={{ borderRadius: radius }}
      >
        <button
          ref={closeRef}
          type="button"
          aria-label="关闭"
          onClick={() => {
            if (dismissible) onClose()
          }}
          className={cn(
            "absolute right-[15px] top-[15px] z-20 grid size-8 place-items-center rounded-full",
            "backdrop-blur-[10px] transition-colors",
            "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            isMedia
              ? "bg-black/25 text-white hover:bg-black/40"
              : "bg-[rgba(128,128,128,0.15)] text-foreground hover:bg-[rgba(128,128,128,0.25)]",
          )}
        >
          <XIcon aria-hidden className="size-[18px]" />
        </button>

        <div ref={naturalRef} className="flex max-h-[calc(85dvh-2px)] shrink-0 flex-col">
        {isMedia ? (
          children
        ) : (
          <>
            {media === undefined || media === null ? null : (
              <div
                className={cn(
                  "flex w-full shrink-0 items-center justify-center overflow-hidden p-5 pt-10",
                  MEDIA_SURFACE_CLASS,
                )}
                style={{ height: mediaHeight }}
              >
                {typeof media === "string" ? (
                  /* eslint-disable-next-line @next/next/no-img-element -- 媒体地址来自站主上传或外部图库，尺寸由容器约束。 */
                  <img
                    src={media}
                    alt=""
                    className="max-h-full max-w-full object-contain drop-shadow-[0_10px_15px_rgba(0,0,0,0.1)]"
                  />
                ) : (
                  media
                )}
              </div>
            )}

            <div className="flex min-h-0 flex-1 flex-col bg-card px-6 py-6">
              {hasTitle ? (
                <h3
                  id={titleId}
                  className="text-center text-[22px] font-bold leading-snug text-foreground"
                >
                  {title}
                </h3>
              ) : null}

              {hasTitle && (description !== undefined || children !== undefined) ? (
                <hr className="my-4 h-px w-full border-none bg-border/60" />
              ) : null}

              {description !== undefined || children !== undefined ? (
                <div
                  id={descriptionId}
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-2 text-[15px] leading-relaxed text-foreground"
                >
                  {description !== undefined ? <div>{description}</div> : null}
                  {children}
                </div>
              ) : null}

              {footer === undefined ? null : (
                <div className="mt-4 shrink-0 border-t border-border/60 pt-4">
                  {footer}
                </div>
              )}
            </div>
          </>
        )}
        </div>
      </motion.div>
      </div>
    </motion.div>
  )

  return createPortal(overlay, document.body)
}

export function SoftModal(props: SoftModalProps) {
  const hydrated = useHydrated()
  const layerId = React.useId()

  return (
    <AnimatePresence>
      {props.open && hydrated ? (
        <SoftModalLayer key={layerId} layerId={layerId} {...props} />
      ) : null}
    </AnimatePresence>
  )
}

/* SoftModalMedia */

export type SoftModalMediaProps = {
  /** 横幅或海报图；为空时用媒体区底色。 */
  image?: string | null
  alt?: string
  title: React.ReactNode
  /** 年份或其它副标题。 */
  year?: number | string | null
  /** 标题上方的小字，例如类型或分类。 */
  kicker?: React.ReactNode
  /** 英雄区高度，默认 300。 */
  height?: number
  /** 横幅铺满；海报用更高比例并保持图片主体。 */
  variant?: "banner" | "poster"
  /** 正文滚动区。 */
  children?: React.ReactNode
  /** 正文下方的固定操作区。 */
  footer?: React.ReactNode
  className?: string
}

/**
 * 媒体型弹窗体：顶部英雄头（图片或底色加渐变压暗）与标题年份，下方正文滚动。
 *
 * 与 `SoftModal variant="media"` 搭配使用；也接受单独放进 `children`，用于需要
 * 自定义更多结构的地方。关闭按钮由 SoftModal 提供，固定在右上角。
 */
export function SoftModalMedia({
  image,
  alt = "",
  title,
  year,
  kicker,
  height,
  variant = "banner",
  children,
  footer,
  className,
}: SoftModalMediaProps) {
  const heroHeight = height ?? (variant === "poster" ? 420 : 300)

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <div
        className="relative w-full shrink-0 overflow-hidden bg-black"
        style={{ height: heroHeight }}
      >
        {image === undefined || image === null || image === "" ? (
          <div className="absolute inset-0 bg-muted/60" />
        ) : (
          /* eslint-disable-next-line @next/next/no-img-element -- 封面地址来自收录内容，尺寸由英雄区约束。 */
          <img
            src={image}
            alt={alt}
            className={cn(
              "absolute inset-0 size-full object-cover",
              variant === "poster" && "object-top",
            )}
          />
        )}

        <div
          aria-hidden
          className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent"
        />

        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 p-6 pr-16 text-white">
          {kicker === undefined ? null : (
            <span className="text-xs font-medium tracking-wide text-white/75">
              {kicker}
            </span>
          )}
          <h3 className="text-2xl font-bold leading-tight">{title}</h3>
          {year === undefined || year === null || year === "" ? null : (
            <span className="text-sm text-white/75">{year}</span>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-card px-6 py-6 text-[15px] leading-relaxed text-foreground">
        {children}
      </div>

      {footer === undefined ? null : (
        <div className="shrink-0 border-t border-border/60 bg-card px-6 py-4">
          {footer}
        </div>
      )}
    </div>
  )
}

/* SoftModalWorld */

export type SoftModalWorldProps = Omit<SoftModalProps, "variant" | "radius">;

/**
 * 「世界」工业风主题的弹窗外壳多态。
 *
 * 与 `SoftModal variant="media"` 相同的能力与行为，只在面板上增加一层
 * `romance-world-modal`：面板的底色、细边、硬阴影与直角由浪漫绮绘的页面样式段
 * 用变量定义（`.romance-world-modal`），此处不写任何色值。
 *
 * 层管理、滚动锁、焦点、ESC 与开合动画全部复用 SoftModal 本体 —— 此处属于外壳
 * 差异，不是第二套弹窗。
 */
export function SoftModalWorld({
  className,
  ...props
}: SoftModalWorldProps) {
  return (
    <SoftModal
      {...props}
      variant="media"
      radius={2}
      className={cn("romance-world-modal", className)}
    />
  )
}
