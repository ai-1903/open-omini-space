"use client"

import * as React from "react"

import {
  ticketBarcode,
  type TicketBarcodeFields,
} from "@/lib/travel/ticket-barcode"
import { cn } from "@/lib/utils"

/**
 * 票面上的条码。
 *
 * 内容由 `lib/travel/ticket-barcode` 对票面元信息做稳定散列得到；飞机用 PDF417，
 * 火车与船用 Code128，自驾不渲染。
 *
 * 条码库按需加载：`bwip-js` 只在组件真正挂载后才进入模块图，票面之外的主包不受影响。
 * 输出为 SVG，缩放与打印都保持清晰。
 *
 * 深浅票面上条码都保持黑条白底：反色条码在多数扫描器上不可靠，白底小托盘是与
 * 主题无关的取舍。`tone` 只调整外层对比，不反转条码。
 */

export type TravelBarcodeProps = TicketBarcodeFields & {
  className?: string
  /** 票面明暗，只影响外框对比；条码本身仍是黑条白底。 */
  tone?: "auto" | "light" | "dark"
}

/** 浏览器构建的入口形状：命名导出与默认导出各带一份函数。 */
type BwipModule = {
  toSVG?: (options: Record<string, unknown>) => string
  default?: { toSVG?: (options: Record<string, unknown>) => string }
}

/** 每种制式的渲染参数。数值只影响清晰度与长宽比，不改变内容。 */
const RENDER_OPTIONS = {
  pdf417: {
    bcid: "pdf417",
    scale: 2,
    columns: 2,
    rowmult: 2,
    paddingwidth: 2,
    paddingheight: 2,
  },
  code128: {
    bcid: "code128",
    scale: 2,
    height: 10,
    includetext: false,
    paddingwidth: 2,
    paddingheight: 2,
  },
} as const

export function TravelBarcode({
  transportKind,
  carrier,
  code,
  departure,
  arrival,
  departAt,
  arriveAt,
  className,
  tone = "auto",
}: TravelBarcodeProps) {
  const barcode = React.useMemo(
    () =>
      ticketBarcode({
        transportKind,
        carrier,
        code,
        departure,
        arrival,
        departAt,
        arriveAt,
      }),
    [transportKind, carrier, code, departure, arrival, departAt, arriveAt],
  )

  /*
    已渲染的条码与生成时的内容值放在一起：新内容还在加载时，旧值不参与渲染，
    既避免 effect 里同步重置状态，也避免短暂显示上一张票的条码。
  */
  const [rendered, setRendered] = React.useState<{
    value: string
    svg: string
  } | null>(null)

  React.useEffect(() => {
    if (barcode === null) return

    let cancelled = false

    void (async () => {
      try {
        /*
          取浏览器子入口：根入口在 Node 与浏览器下是两份实现，子入口的类型声明与
          浏览器实现一一对应；类型声明为 export = 形式，故按命名导出取函数。
        */
        const bwip = (await import("bwip-js/browser")) as unknown as BwipModule
        if (cancelled) return

        const toSVG = bwip.toSVG ?? bwip.default?.toSVG
        if (toSVG === undefined) throw new Error("bwip-js browser build has no toSVG")

        /*
          制式专属项（columns、rowmult）不在公共选项接口里，而该类项只影响排版。
          以宽松记录传入，断言集中在此处。
        */
        const svgMarkup = toSVG({
          ...RENDER_OPTIONS[barcode.kind],
          text: barcode.value,
        })
        if (!cancelled) setRendered({ value: barcode.value, svg: svgMarkup })
      } catch {
        // 生成失败时保持空白，票面其余信息照常显示；此处属展示层，不阻塞内容。
      }
    })()

    return () => {
      cancelled = true
    }
  }, [barcode])

  if (barcode === null) return null

  const svg = rendered !== null && rendered.value === barcode.value ? rendered.svg : null

  return (
    <div
      role="img"
      aria-label="票券条码"
      data-tone={tone}
      className={cn(
        "flex h-full w-full items-center justify-center overflow-hidden rounded-sm bg-white p-1.5",
        tone === "dark" ? "ring-1 ring-white/20" : "ring-1 ring-black/5",
        className,
      )}
    >
      {svg === null ? (
        <span aria-hidden className="block h-full w-full rounded-sm bg-muted/30" />
      ) : (
        /*
          内容是 bwip-js 生成的 SVG，文本部分只含十六进制散列值；不含用户输入直出。
          用 innerHTML 是因为库直接返回标记，转成 React 元素等于再实现一遍解析。
        */
        <span
          aria-hidden
          className="block h-full w-full [&>svg]:block [&>svg]:h-auto [&>svg]:max-h-full [&>svg]:w-full"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      )}
    </div>
  )
}
