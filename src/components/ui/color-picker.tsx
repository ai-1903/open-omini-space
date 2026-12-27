"use client"

import {
  isPointInTriangle,
  isPointInWheelRing,
  oklchToRgb,
  rgbToOklch,
  rotatePoint,
  trianglePoint,
  triangleValue,
  vertices,
  wheelPoint,
} from "./color-picker-math"
import { parseSmartColorPaste, type ColorPasteContext } from "./color-picker-paste"
import { ChevronsUpDownIcon } from "lucide-react"
import * as React from "react"

import { useOptionalToast } from "@/components/feedback/toast"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { cn } from "@/lib/utils"

/** 色环与三角形共用高精度颜色状态，仅对外输出时量化。 */
export type Rgba = { r: number; g: number; b: number; a: number }
type Hsv = { h: number; s: number; v: number }

const HEX_PATTERN = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value))

/** 读一个十六进制颜色（3/4/6/8 位，带不带 # 都认）。认不出时给 null。 */
export function parseColor(value: string): Rgba | null {
  const match = HEX_PATTERN.exec(value.trim())
  if (!match) return null

  let hex = match[1]
  if (hex.length === 3 || hex.length === 4) {
    hex = hex
      .split("")
      .map((part) => part + part)
      .join("")
  }

  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
    a: hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1,
  }
}

/** 写成一个十六进制颜色；不透明度等于 1 时不带后两位。 */
export function toHexColor({ r, g, b, a }: Rgba): string {
  const part = (value: number) =>
    clamp(Math.round(value), 0, 255).toString(16).padStart(2, "0")
  const rgb = `#${part(r)}${part(g)}${part(b)}`

  return a >= 1 ? rgb : `${rgb}${part(a * 255)}`
}

export function rgbToHsv({ r, g, b }: Rgba): Hsv {
  const red = r / 255
  const green = g / 255
  const blue = b / 255
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const delta = max - min

  let hue = 0
  if (delta !== 0) {
    if (max === red) hue = ((green - blue) / delta) % 6
    else if (max === green) hue = (blue - red) / delta + 2
    else hue = (red - green) / delta + 4
    hue *= 60
    if (hue < 0) hue += 360
  }

  return { h: hue, s: max === 0 ? 0 : delta / max, v: max }
}

export function hsvToRgb({ h, s, v }: Hsv): { r: number; g: number; b: number } {
  const chroma = v * s
  const sector = (h % 360) / 60
  const second = chroma * (1 - Math.abs((sector % 2) - 1))
  const match = v - chroma

  let rgb: [number, number, number]
  if (sector < 1) rgb = [chroma, second, 0]
  else if (sector < 2) rgb = [second, chroma, 0]
  else if (sector < 3) rgb = [0, chroma, second]
  else if (sector < 4) rgb = [0, second, chroma]
  else if (sector < 5) rgb = [second, 0, chroma]
  else rgb = [chroma, 0, second]

  return {
    r: (rgb[0] + match) * 255,
    g: (rgb[1] + match) * 255,
    b: (rgb[2] + match) * 255,
  }
}

const PRESETS = [
  { key: "red", label: "红色", className: "bg-palette-red" },
  { key: "orange", label: "橙色", className: "bg-palette-orange" },
  { key: "yellow", label: "黄色", className: "bg-palette-yellow" },
  { key: "green", label: "绿色", className: "bg-palette-green" },
  { key: "mint", label: "薄荷色", className: "bg-palette-mint" },
  { key: "teal", label: "青色", className: "bg-palette-teal" },
  { key: "cyan", label: "天蓝色", className: "bg-palette-cyan" },
  { key: "blue", label: "蓝色", className: "bg-palette-blue" },
  { key: "indigo", label: "靛蓝色", className: "bg-palette-indigo" },
  { key: "purple", label: "紫色", className: "bg-palette-purple" },
  { key: "pink", label: "粉色", className: "bg-palette-pink" },
  { key: "brown", label: "棕色", className: "bg-palette-brown" },
  { key: "black", label: "黑色", className: "bg-black" },
  { key: "white", label: "白色", className: "bg-white" },
] as const

/** 把 `rgb(…)` / `rgba(…)` 形式的计算值读回三个通道；认不出给 null。 */
function rgbFromComputed(value: string): { r: number; g: number; b: number } | null {
  const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value)
  if (!match) return null

  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
  }
}

/** RGB 三个框与 A 百分比的显示值。 */
function channelsFromRgba({ r, g, b, a }: Rgba) {
  return {
    r: String(Math.round(r)),
    g: String(Math.round(g)),
    b: String(Math.round(b)),
    a: String(Math.round(a * 100)),
  }
}

export function ColorPicker({
  value,
  onChange,
  className,
  presets = true,
  alpha = true,
}: {
  /** `#rrggbb` 或 `#rrggbbaa`；认不出的值按纯黑显示，但不改写。 */
  value: string
  onChange: (value: string) => void
  className?: string
  /** 关闭预设色板（嵌入弹窗等空间较紧的位置）。 */
  presets?: boolean
  /** 关闭不透明度（仅接受实色的设置项）。 */
  alpha?: boolean
}) {
  const id = React.useId()
  const toast = useOptionalToast()
  const [colorModel, setColorModel] = React.useState<"rgba" | "oklch">("rgba")
  const [local, setLocal] = React.useState<{ emitted: string; rgb: Rgba; hue: number } | null>(null)
  const parsed = parseColor(value)
  const current: Rgba = local?.emitted === value ? local.rgb : parsed ?? { r: 0, g: 0, b: 0, a: 1 }
  const currentAlpha = alpha ? current.a : 1
  const hsv = rgbToHsv(current)
  const hue = hsv.s > .000001 ? hsv.h : local?.hue ?? 0
  const canonicalHex = toHexColor({ ...current, a: currentAlpha })
  const [mapped, setMapped] = React.useState(false)
  const [draft, setDraft] = React.useState<{ field: string; base: string; text: string } | null>(null)
  const activeDraft = draft?.base === value ? draft : null
  function commit(next: Rgba, nextHue = hue) {
    const rgb = { ...next, a: alpha ? next.a : 1 }
    const emitted = toHexColor(rgb)
    setLocal({ emitted, rgb, hue: nextHue })
    onChange(emitted)
    return emitted
  }
  const channels = channelsFromRgba({ ...current, a: currentAlpha })
  const lch = rgbToOklch(current)
  const shown = activeDraft && activeDraft.field !== "hex" ? { ...channels, [activeDraft.field]: activeDraft.text } : channels
  const hexWithoutHash = canonicalHex.startsWith("#") ? canonicalHex.slice(1) : canonicalHex
  const hexShown = activeDraft?.field === "hex" ? activeDraft.text : hexWithoutHash
  function commitHex(text: string) {
    const next = parseColor(text)
    const cleanText = text.startsWith("#") ? text.slice(1) : text
    setDraft({ field: "hex", base: next ? commit(next) : value, text: cleanText })
    setMapped(false)
  }
  function commitChannel(field: "r" | "g" | "b" | "a", text: string) {
    const cleaned = field === "a" ? text.replace(/%$/, "") : text
    const numeric = cleaned.trim() === "" ? NaN : Number(cleaned)
    const next = { ...current, a: currentAlpha }
    if (field === "a") next.a = clamp(numeric / 100, 0, 1)
    else next[field] = clamp(numeric, 0, 255)
    setDraft({ field, base: Number.isFinite(numeric) ? commit(next) : value, text: cleaned })
    setMapped(false)
  }
  function commitLch(field: "l" | "c" | "h", text: string) {
    const cleaned = field === "l" ? text.replace(/%$/, "") : text
    const numeric = cleaned.trim() === "" ? NaN : Number(cleaned)
    let base = value
    if (Number.isFinite(numeric)) {
      const next = {
        ...lch,
        [field]:
          field === "l"
            ? clamp(numeric / 100, 0, 1)
            : field === "c"
              ? clamp(numeric, 0, 1)
              : ((numeric % 360) + 360) % 360,
      }
      const result = oklchToRgb(next)
      base = commit({ ...result.rgb, a: currentAlpha })
      setMapped(result.mapped)
    }
    setDraft({ field, base, text: cleaned })
  }
  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>, context: ColorPasteContext) {
    const raw = event.clipboardData.getData("text/plain")
    const result = parseSmartColorPaste(raw, context)
    if (!result.ok) {
      if (result.isAdvanced) {
        event.preventDefault()
        toast?.error("未能识别粘贴的色值", result.reason)
      }
      return
    }
    event.preventDefault()
    setDraft(null)
    setMapped(false)
    commit({
      r: result.r,
      g: result.g,
      b: result.b,
      a: alpha && result.a !== undefined ? result.a : currentAlpha,
    })
    if (result.isAdvanced) {
      toast?.success("已自动识别并填入色值", result.formatLabel)
    }
  }
  /* 预设色块：读取 token 类的计算色，浅深切换后重读。 */
  const presetRefs = React.useRef<Array<HTMLButtonElement | null>>([])
  const [presetColors, setPresetColors] = React.useState<Record<string, string>>({})

  React.useEffect(() => {
    function resolve() {
      const next: Record<string, string> = {}
      PRESETS.forEach((preset, index) => {
        const element = presetRefs.current[index]
        if (!element) return
        const rgb = rgbFromComputed(getComputedStyle(element).backgroundColor)
        if (rgb) next[preset.key] = toHexColor({ ...rgb, a: 1 })
      })
      setPresetColors(next)
    }

    const frame = window.requestAnimationFrame(resolve)
    const observer = new MutationObserver(resolve)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    })

    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [])

  const triangleCursor = rotatePoint(trianglePoint(hsv),hue)
  const canvas = React.useRef<HTMLCanvasElement>(null)
  React.useEffect(() => {
    const context = canvas.current?.getContext("2d")
    if (!context) return
    const scale = Math.min(window.devicePixelRatio || 1, 3)
    const width = Math.round(256 * scale), height = Math.round(224 * scale)
    context.canvas.width = width
    context.canvas.height = height
    const image = context.createImageData(width, height)
    for (let py=0; py<height; py++) for(let px=0; px<width; px++) {
      const x=px/scale,y=py/scale
      const point = rotatePoint({x,y},-hue), sv = triangleValue(point), projected = trianglePoint(sv)
      if (Math.hypot(projected.x-point.x,projected.y-point.y) > .5/scale) continue
      const rgb = hsvToRgb({h:hue,...sv}), offset=(py*width+px)*4
      image.data.set([rgb.r,rgb.g,rgb.b,255],offset)
    }
    context.putImageData(image,0,0)
  }, [hue])
  function point(event: React.PointerEvent<SVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return wheelPoint({x:event.clientX,y:event.clientY},rect)
  }
  const dragMode = React.useRef<"hue" | "sv" | null>(null)
  function drag(event: React.PointerEvent<SVGElement>, mode: "hue" | "sv") {
    if(event.type === "pointermove" && !event.currentTarget.hasPointerCapture(event.pointerId)) return
    if(event.type === "pointerdown") { dragMode.current=mode; event.currentTarget.setPointerCapture(event.pointerId) }
    mode=dragMode.current ?? mode
    const p=point(event)
    setDraft(null); setMapped(false)
    if(mode === "hue") {
      const h=(Math.atan2(p.y-112,p.x-128)*180/Math.PI+360)%360
      commit({...hsvToRgb({...hsv,h}),a:currentAlpha},h)
    } else commit({...hsvToRgb({h:hue,...triangleValue(rotatePoint(p,-hue))}),a:currentAlpha})
  }
  return (
    <div className={cn("w-[264px] space-y-3", className)}>
      <div className="relative aspect-[256/224] w-full select-none">
        <div aria-hidden className="absolute left-[6.25%] top-0 aspect-square w-[87.5%] rounded-full" style={{background:"conic-gradient(from 90deg, red, yellow, lime, cyan, blue, magenta, red)",maskImage:"radial-gradient(transparent 58%, black 59%)"}} />
        <canvas ref={canvas} width={256} height={224} className="absolute inset-0 size-full" aria-hidden />
        <svg
          onPointerUp={e=>{dragMode.current=null;if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId)}}
          onPointerCancel={()=>{dragMode.current=null}}
          viewBox="0 0 256 224"
          className="relative size-full touch-none"
          onPointerDown={e=>{
            const p=point(e)
            if(isPointInWheelRing(p)) { drag(e,"hue"); return }
            if(isPointInTriangle(rotatePoint(p,-hue))) { drag(e,"sv") }
          }}
          onPointerMove={e=>{if(dragMode.current) drag(e,dragMode.current)}}
        >
          <polygon tabIndex={0} role="slider" aria-label="饱和度与明度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hsv.s*100)} aria-valuetext={`饱和度 ${Math.round(hsv.s*100)}%，明度 ${Math.round(hsv.v*100)}%`} className="focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" onKeyDown={e=>{if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;e.preventDefault();const delta=e.shiftKey?.1:.01;commit({...hsvToRgb({h:hue,s:clamp(hsv.s+(e.key==="ArrowRight"?delta:e.key==="ArrowLeft"?-delta:0),0,1),v:clamp(hsv.v+(e.key==="ArrowUp"?delta:e.key==="ArrowDown"?-delta:0),0,1)}),a:currentAlpha})}} points={vertices.map(p=>rotatePoint(p,hue)).map(p=>`${p.x},${p.y}`).join(" ")} fill="transparent" stroke="var(--border)"/>
          <circle tabIndex={0} role="slider" aria-label="色相" aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hue)} className="focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" onKeyDown={e=>{if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(e.key))return;e.preventDefault();const h=e.key==="Home"?0:e.key==="End"?359:(hue+(["ArrowRight","ArrowUp"].includes(e.key)?1:-1)*(e.shiftKey?10:1)+360)%360;commit({...hsvToRgb({...hsv,h}),a:currentAlpha},h)}} cx={128+101*Math.cos(hue*Math.PI/180)} cy={112+101*Math.sin(hue*Math.PI/180)} r={6} fill="none" stroke="white" strokeWidth={3}/>
          <circle cx={triangleCursor.x} cy={triangleCursor.y} r={5} fill="none" stroke="white" strokeWidth={2}/>
        </svg>
      </div>

      {alpha ? (
        <label className="block text-xs">
          <span className="sr-only">不透明度</span>
          <span className="relative block h-5 rounded-full border border-border bg-muted" style={{backgroundImage:"repeating-conic-gradient(var(--border) 0% 25%, transparent 0% 50%)",backgroundSize:"8px 8px"}}>
            <span aria-hidden className="pointer-events-none absolute inset-0 rounded-full" style={{background:`linear-gradient(to right, transparent, rgb(${current.r} ${current.g} ${current.b}))`}}/>
            <input aria-label="不透明度滑块" type="range" min={0} max={1} step={.001} value={currentAlpha} onChange={e=>commit({...current,a:Number(e.target.value)})} className="color-alpha-range absolute inset-0 m-0 h-full w-full appearance-none rounded-full bg-transparent"/>
          </span>
        </label>
      ) : null}
      <style>{`.color-alpha-range::-webkit-slider-runnable-track{height:18px;background:transparent}.color-alpha-range::-moz-range-track{height:18px;background:transparent}.color-alpha-range::-webkit-slider-thumb{appearance:none;width:14px;height:14px;margin-top:2px;border:2px solid white;border-radius:50%;background:var(--foreground);box-shadow:0 0 0 1px var(--border)}.color-alpha-range::-moz-range-thumb{width:10px;height:10px;border:2px solid white;border-radius:50%;background:var(--foreground);box-shadow:0 0 0 1px var(--border)}.color-alpha-range:focus-visible{outline:2px solid var(--ring);outline-offset:3px}`}</style>

      {/* 数值编辑区（贴近 RGBA / OKLCH 胶囊输入样式，高度统一 h-9） */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setDraft(null)
              setColorModel((prev) => (prev === "rgba" ? "oklch" : "rgba"))
            }}
            className="inline-flex h-6 items-center gap-1 rounded-md px-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            aria-label="切换色彩空间模式"
          >
            <span>{colorModel === "rgba" ? "RGBA" : "OKLCH"}</span>
            <ChevronsUpDownIcon className="size-3.5 text-muted-foreground" aria-hidden />
          </button>
          <span role="status" className="text-[11px] text-muted-foreground">
            {mapped ? "已压缩至 sRGB 色域" : "sRGB"}
          </span>
        </div>

        {colorModel === "rgba" ? (
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { field: "r", label: "R" },
                { field: "g", label: "G" },
                { field: "b", label: "B" },
              ] as const
            ).map(({ field, label }) => (
              <label
                key={field}
                htmlFor={`${id}-${field}`}
                className="flex h-9 items-center gap-1.5 rounded-xl bg-muted/70 px-2.5 text-xs focus-within:ring-2 focus-within:ring-ring"
              >
                <span className="shrink-0 font-medium text-muted-foreground select-none">
                  {label}
                </span>
                <input
                  id={`${id}-${field}`}
                  inputMode="numeric"
                  aria-label={`RGB ${label}`}
                  value={shown[field]}
                  onChange={(event) => commitChannel(field, event.target.value)}
                  onPaste={(event) => handlePaste(event, "rgb")}
                  onBlur={() => setDraft(null)}
                  spellCheck={false}
                  autoComplete="off"
                  className="min-w-0 flex-1 bg-transparent text-right font-mono text-xs font-medium text-foreground tabular-nums outline-none"
                />
              </label>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { field: "l", label: "L" },
                { field: "c", label: "C" },
                { field: "h", label: "H" },
              ] as const
            ).map(({ field, label }) => {
              const displayValue =
                activeDraft?.field === field
                  ? activeDraft.text
                  : String(Number((field === "l" ? lch.l * 100 : lch[field]).toFixed(field === "c" ? 3 : 1)))
              return (
                <label
                  key={field}
                  htmlFor={`${id}-lch-${field}`}
                  className="flex h-9 items-center gap-1 rounded-xl bg-muted/70 px-2.5 text-xs focus-within:ring-2 focus-within:ring-ring"
                >
                  <span className="shrink-0 font-medium text-muted-foreground select-none">
                    {label}
                  </span>
                  <input
                    id={`${id}-lch-${field}`}
                    inputMode="decimal"
                    aria-label={`OKLCH ${label}`}
                    value={displayValue}
                    onChange={(event) => commitLch(field, event.target.value)}
                    onPaste={(event) => handlePaste(event, "lch")}
                    onBlur={() => setDraft(null)}
                    spellCheck={false}
                    autoComplete="off"
                    className="min-w-0 flex-1 bg-transparent text-right font-mono text-xs font-medium text-foreground tabular-nums outline-none"
                  />
                </label>
              )
            })}
          </div>
        )}

        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-1.5">
          <label
            htmlFor={`${id}-hex`}
            className="flex h-9 items-center gap-1.5 rounded-xl bg-muted/70 px-2.5 text-xs focus-within:ring-2 focus-within:ring-ring"
          >
            <span className="shrink-0 font-mono font-medium text-muted-foreground select-none">
              #
            </span>
            <input
              id={`${id}-hex`}
              aria-label="十六进制色值"
              value={hexShown}
              onChange={(event) => commitHex(event.target.value)}
              onPaste={(event) => handlePaste(event, "hex")}
              onBlur={() => setDraft(null)}
              spellCheck={false}
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent font-mono text-xs font-medium text-foreground tabular-nums outline-none"
            />
          </label>

          <label
            htmlFor={`${id}-a`}
            title={alpha ? "不透明度百分比" : "当前配置仅支持实色（6 位十六进制）"}
            className={cn(
              "flex h-9 items-center gap-1 rounded-xl bg-muted/70 px-2.5 text-xs",
              alpha
                ? "focus-within:ring-2 focus-within:ring-ring"
                : "cursor-not-allowed opacity-60",
            )}
          >
            <span className="shrink-0 font-medium text-muted-foreground select-none">
              A
            </span>
            <input
              id={`${id}-a`}
              inputMode="numeric"
              aria-label="Alpha 通道百分比"
              disabled={!alpha}
              value={shown.a}
              onChange={(event) => commitChannel("a", event.target.value)}
              onBlur={() => setDraft(null)}
              spellCheck={false}
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent text-right font-mono text-xs font-medium text-foreground tabular-nums outline-none disabled:cursor-not-allowed"
            />
            <span className="shrink-0 text-[11px] text-muted-foreground select-none">
              %
            </span>
          </label>
        </div>
      </div>

      {presets ? (
        <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="预设颜色">
          {PRESETS.map((preset, index) => {
            const color = presetColors[preset.key]
            const selected = color !== undefined && color === canonicalHex

            return (
              <button
                key={preset.key}
                ref={(element) => {
                  presetRefs.current[index] = element
                }}
                type="button"
                aria-label={preset.label}
                aria-pressed={selected}
                title={preset.label}
                onClick={() => {
                  const element = presetRefs.current[index]
                  if (!element) return
                  const rgb = rgbFromComputed(getComputedStyle(element).backgroundColor)
                  if (!rgb) return
                  commit({ ...rgb, a: currentAlpha })
                }}
                className={cn(
                  "size-6 justify-self-center rounded-full transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
                  preset.className,
                  selected
                    ? "ring-2 ring-foreground ring-offset-2 ring-offset-popover"
                    : "ring-1 ring-border",
                  preset.key === "white" && !selected && "border border-border",
                )}
              />
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

/**
 * 一个色块按钮，点开调色板弹层。
 *
 * 与 `ColorField`（带标签与输入框的一行）分开，便于「已有输入行、仅缺取色入口」
 * 的位置直接使用，例如后台结构化设置里的颜色项。
 */
export function ColorPickerButton({
  id,
  value,
  onChange,
  label,
  className,
  alpha = true,
  side = "bottom",
}: {
  /** 供外部 `Label htmlFor` 关联。 */
  id?: string
  value: string
  onChange: (value: string) => void
  /** 无障碍名称，例如「当前颜色」；弹层内不再重复该说明。 */
  label: string
  className?: string
  alpha?: boolean
  side?: "top" | "bottom" | "left" | "right"
}) {
  const parsed = parseColor(value)

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            id={id}
            type="button"
            aria-label={label}
            title={label}
            className={cn(
              "relative size-9 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-border",
              className,
            )}
          >
            {/* 棋盘格打底：半透明颜色也能看出下层内容。 */}
            <span
              aria-hidden
              className="absolute inset-0"
              style={{
                backgroundImage:
                  "repeating-conic-gradient(var(--border) 0% 25%, transparent 0% 50%)",
                backgroundSize: "8px 8px",
              }}
            />
            <span
              aria-hidden
              className="absolute inset-0"
              style={{
                backgroundColor: parsed
                  ? `rgba(${parsed.r} ${parsed.g} ${parsed.b} / ${parsed.a})`
                  : "transparent",
              }}
            />
          </button>
        }
      />
      <PopoverContent initialFocus={false} side={side} className="w-auto p-3">
        <ColorPicker value={value} onChange={onChange} alpha={alpha} />
      </PopoverContent>
    </Popover>
  )
}
