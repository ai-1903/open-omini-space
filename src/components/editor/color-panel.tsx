"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $patchStyleText } from "@lexical/selection";
import { $getSelection, $isRangeSelection } from "lexical";
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, type LucideIcon } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { popoverStyle, usePopoverPosition } from "@/hooks/use-popover-position";
import { cn } from "@/lib/utils";

/**
 * 取色面板的各块零件：关掉它的钩子、触发按钮、面板外壳、色块网格、面板内的
 * 自定义取色视图，以及上色那个动作。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里**不是**那两个菜单本身
 * ══════════════════════════════════════════════════════════════════════════
 * 文字颜色与荧光笔是两个菜单，各自的组件在 `text-color-menu.tsx` 与
 * `highlight-menu.tsx` —— 因为**它们不是同一套颜色**：文字颜色走 `--palette-*`
 * 那十二档饱和色，荧光笔走 `--hl-*` 那五个低饱和底色。先前把两者塞进一个组件、
 * 只换一个 `variableOf` 回调，结果是荧光笔里摆着十二个不该有的颜色。
 *
 * 这个文件里剩下的，是两者**确实同形**的那几块。它们一个颜色都不决定 ——
 * 色板由调用方以 `preset` 传进来。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 自定义取色必须长在**同一个面板里**
 * ══════════════════════════════════════════════════════════════════════════
 * 先前这里放的是上游 `@haklex/rich-editor-ui` 的 `ColorPicker`。那是它自己的一个
 * 完整下拉（自带触发按钮、自带弹出层），嵌在这个面板里就变成「面板里还有一个
 * 下拉」；而它那个弹出层是 **portal 到 body 的**，于是点它里面任何一处，外层那句
 * 「点到面板外面就关」都判定为「外面」—— 固定色板连同正在挑的颜色一起消失。
 *
 * 现在没有第二层：自定义那一档**替换**固定色板的位置，同一个面板、同一块地方，
 * 左上角一个返回。
 *
 * 📌 也没有直接用上游那个 `ColorPicker`：它的预设色板是写死的十二个 Tailwind 色
 * （`#6b7280` / `#ef4444` / `#f97316` …），而 `ColorPickerProps` 只有
 * `{ className, currentColor, onSelect }` —— **没有任何入口能换掉那套色**。
 * 用了它，站主要的那五个荧光笔颜色就摆不出来。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 焦点是这里唯一的难点
 * ══════════════════════════════════════════════════════════════════════════
 * 上色依赖编辑器的**选区**，焦点一走选区就没了，颜色落不到任何地方。所以：
 *
 *   一、面板的 `onMouseDown` 一律 `preventDefault`，不让点击把焦点搬走 ——
 *       唯一例外是十六进制那个输入框，它需要真焦点才打得进字。
 *   二、**不能用项目那套 `DropdownMenu`** —— 它打开时主动把焦点搬进菜单里，
 *       与这里需要的正好相反。
 *   三、关掉面板靠 `mousedown` 判断点没点在面板外，不靠失焦 —— 失焦在这里
 *       根本不会发生（焦点压根没进来）。
 */

/* -------------------------------------------------------------------------- */
/* 面板外壳                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 面板收起的两条路：点到外面、按 Escape。
 *
 * 要判两处，不是一个。
 *
 * 面板落在 `document.body` 上（理由见 `ColorPanel`），于是面板不在触发按钮的盒子里。
 * 只判触发按钮的话，点面板自身也算「点到外面」，表现是选一个颜色就没了，而重开
 * 之后颜色并没落上去 —— 看起来像「点了没反应」。
 */
export function usePanelDismiss(
  open: boolean,
  close: () => void,
  triggerRef: React.RefObject<HTMLElement | null>,
  panelRef: React.RefObject<HTMLElement | null>,
) {
  React.useEffect(() => {
    if (!open) return;

    const onDown = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;
      if (triggerRef.current?.contains(event.target)) return;
      if (panelRef.current?.contains(event.target)) return;

      close();
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };

    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close, triggerRef, panelRef]);
}

/**
 * 触发按钮：一个图标，底下一道色条显示当前颜色，右侧一个小箭头。
 *
 * 色条取自 Word 的「A」—— 不看面板也知道现在用着哪一档。
 * 没选过颜色时用 `currentColor`，跟着图标本身的颜色走。
 */
export function ColorMenuTrigger({
  icon: Icon,
  label,
  open,
  current,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  open: boolean;
  current: string | null;
  /** 参数是按钮自身，面板以之作锚定位。 */
  onClick: (anchor: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-expanded={open}
      /* 见文件头：按下时不能让它抢走焦点，否则选区没了。 */
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => onClick(event.currentTarget)}
      className={cn(
        "flex h-7 items-center gap-0.5 rounded-md px-1.5 transition-colors",
        "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <span className="relative flex flex-col items-center">
        <Icon className="size-3.5" />
        <span
          aria-hidden
          className="mt-px h-[3px] w-4 rounded-full"
          style={{ backgroundColor: current ?? "currentColor" }}
        />
      </span>
      <ChevronDownIcon aria-hidden className="size-2.5 opacity-60" />
    </button>
  );
}

/**
 * 面板本身。
 *
 * 落在 `document.body` 上，位置由 `usePopoverPosition` 算。两件事各解决一半问题：
 * 落到 body 上是为了让 `z-50` 出得来（工具栏一层是 `sticky z-20`，自己构成层叠
 * 上下文）；用该钩子是为了夹进视口、避让编辑器右侧的设置栏、放不下时翻向另一侧。
 *
 * 先前写的是 `absolute top-8 left-0`，相对触发按钮定位。工具栏居中时看着没问题，
 * 靠近右边缘就整个探出视口，而在悬浮快捷条里会盖住刚选中的一行字。
 */
export function ColorPanel({
  panelRef,
  style,
  className,
  children,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  style: React.CSSProperties;
  className?: string;
  children: React.ReactNode;
}) {
  /*
    SSR 守卫。createPortal 的第二个参数在渲染期求值，而服务端没有 document。
    缺了该判断，编辑器整页在服务端渲染时抛 ReferenceError，浏览器拿到 500，
    而现场看到的是工具栏点了没反应，与根因隔得很远。
  */
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={panelRef}
      style={style}
      /* 见文件头第一条：按下时不能让焦点离开编辑器。 */
      onMouseDown={(event) => {
        /*
          ⚠️ 唯一放行的是输入控件。十六进制那个框要真焦点才打得进字；把它也拦下来
          的话，表现是「框在，但点不进、打不了字」。
        */
        const target = event.target as HTMLElement | null;
        if (target?.closest("input, textarea")) return;

        event.preventDefault();
      }}
      className={cn(
        "z-50 max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-xl border border-border bg-popover p-3 shadow-lg",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}

export function PanelTitle({ children }: { children: React.ReactNode }) {
  return <p className="pb-2.5 text-xs font-medium text-muted-foreground">{children}</p>;
}

/** 面板里的一条分隔线。 */
export function PanelDivider() {
  return <div className="my-2.5 h-px bg-border/60" />;
}

export function PanelAction({
  onClick,
  muted,
  children,
}: {
  onClick: () => void;
  muted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
        muted
          ? "text-muted-foreground hover:bg-muted hover:text-foreground"
          : "hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* 固定色板                                                                    */
/* -------------------------------------------------------------------------- */

export type Swatch = {
  /** 写进正文的那个值 —— 文字颜色与荧光笔都是 `var(--…)` 引用。 */
  value: string;
  /** 面板上显示的名字。 */
  label: string;
  /** 色块画什么。多半与 `value` 同一个变量，但也可能不是。 */
  chip: string;
};

/**
 * 一排色块。
 *
 * ⚠️ 色块画的是 `chip` 而不是 `value`：`value` 是要写进正文的**引用**，
 * 荧光笔那一侧要的是带透明度的那个变量本身（与正文观感一致），而不是原色。
 */
export function SwatchGrid({
  swatches,
  current,
  onPick,
  columns = 6,
}: {
  swatches: readonly Swatch[];
  current: string | null;
  onPick: (value: string) => void;
  columns?: number;
}) {
  return (
    <div
      className="grid gap-1.5"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {swatches.map((swatch) => (
        <button
          key={swatch.value}
          type="button"
          title={swatch.label}
          aria-label={swatch.label}
          onClick={() => onPick(swatch.value)}
          style={{ backgroundColor: swatch.chip }}
          className={cn(
            "grid size-7 place-items-center rounded-md border border-border/60",
            "transition-transform hover:scale-110",
          )}
        >
          {current === swatch.value ? (
            <CheckIcon aria-hidden className="size-4 text-white drop-shadow" />
          ) : null}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 自定义取色                                                                  */
/* -------------------------------------------------------------------------- */

type Hsv = { h: number; s: number; v: number };

/** 只认完整的六位。输到一半的 `#00` 不该被当成颜色。 */
function parseHex(input: string): { r: number; g: number; b: number } | null {
  const matched = /^#?([0-9a-f]{6})$/i.exec(input.trim());
  if (matched === null) return null;

  const value = Number.parseInt(matched[1], 16);

  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function toHex(rgb: { r: number; g: number; b: number }): string {
  const part = (n: number) => n.toString(16).padStart(2, "0");

  return `#${part(rgb.r)}${part(rgb.g)}${part(rgb.b)}`;
}

function rgbToHsv(r: number, g: number, b: number): Hsv {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === red) h = ((green - blue) / delta) % 6;
    else if (max === green) h = (blue - red) / delta + 2;
    else h = (red - green) / delta + 4;

    h *= 60;
    if (h < 0) h += 360;
  }

  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

function hsvToRgb({ h, s, v }: Hsv): { r: number; g: number; b: number } {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;

  let rgb: [number, number, number];

  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];

  return {
    r: Math.round((rgb[0] + m) * 255),
    g: Math.round((rgb[1] + m) * 255),
    b: Math.round((rgb[2] + m) * 255),
  };
}

function clamp01(n: number): number {
  return Math.min(Math.max(n, 0), 1);
}

/*
  ⚠️ 色相条用 `hsl(… 100% 50%)` 写成一条**色相扫描**，不写成七个十六进制。

  它画的不是「一种颜色」，是色轮的横切面 —— 那七个值除了「色相从 0 走到 360、
  饱和与明度拉满」之外没有别的含义。写成 `#f00` / `#ff0` 那种，`check:colors`
  会（正确地）当成七处写死的颜色，而它们其实一个色都没选。
*/
const HUE_STOPS =
  "linear-gradient(to right, hsl(0 100% 50%), hsl(60 100% 50%), hsl(120 100% 50%), " +
  "hsl(180 100% 50%), hsl(240 100% 50%), hsl(300 100% 50%), hsl(360 100% 50%))";

/**
 * 面板**内部**的自定义取色。饱和度方块 + 色相条 + 十六进制输入。
 *
 * ⚠️ 它替换固定色板的位置，不弹第二层 —— 理由见文件头。所以这里没有被 portal 到
 * 别处的东西，点它里面任何一处都不会被判成「点在面板外面」。
 *
 * 十六进制那个框与拖拽是双向的：拖的时候框跟着变，框里输一个完整的六位时方块跟着
 * 跳。输到一半的内容留在框里不动 —— 把它立刻回写会让「打第三个字符」变成不可能。
 */
export function CustomColorView({
  initial,
  onApply,
  onCancel,
}: {
  /** 当前值。多半是 `var(--…)` 或 null，两者都不是合法十六进制，那就从黑色起。 */
  initial: string | null;
  onApply: (hex: string) => void;
  onCancel: () => void;
}) {
  const [hsv, setHsv] = React.useState<Hsv>(() => {
    const rgb = parseHex(initial ?? "") ?? { r: 0, g: 0, b: 0 };

    return rgbToHsv(rgb.r, rgb.g, rgb.b);
  });
  /* 正在输入的内容。null 表示「跟着拖拽走」。 */
  const [draft, setDraft] = React.useState<string | null>(null);

  const areaRef = React.useRef<HTMLDivElement | null>(null);
  const hueRef = React.useRef<HTMLDivElement | null>(null);
  const dragging = React.useRef(false);

  const hex = toHex(hsvToRgb(hsv));

  const pickArea = (clientX: number, clientY: number) => {
    const rect = areaRef.current?.getBoundingClientRect();
    if (!rect) return;

    setDraft(null);
    setHsv((prev) => ({
      ...prev,
      s: clamp01((clientX - rect.left) / rect.width),
      v: 1 - clamp01((clientY - rect.top) / rect.height),
    }));
  };

  const pickHue = (clientX: number) => {
    const rect = hueRef.current?.getBoundingClientRect();
    if (!rect) return;

    setDraft(null);
    setHsv((prev) => ({ ...prev, h: clamp01((clientX - rect.left) / rect.width) * 360 }));
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label="返回固定颜色"
          onClick={onCancel}
          className="grid size-5 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ChevronLeftIcon aria-hidden className="size-3.5" />
        </button>
        <span className="text-xs font-medium text-muted-foreground">自定义颜色</span>
      </div>

      {/* 饱和度方块：底色是纯色相，上面压一层白（左到右）与一层黑（下到上）。 */}
      <div
        ref={areaRef}
        role="presentation"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          dragging.current = true;
          pickArea(event.clientX, event.clientY);
        }}
        onPointerMove={(event) => {
          if (dragging.current) pickArea(event.clientX, event.clientY);
        }}
        onPointerUp={(event) => {
          dragging.current = false;
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        className="relative h-28 w-full cursor-crosshair touch-none rounded-lg border border-border/60"
        style={{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
      >
        <div className="absolute inset-0 rounded-lg bg-gradient-to-r from-white to-transparent" />
        <div className="absolute inset-0 rounded-lg bg-gradient-to-t from-black to-transparent" />
        <span
          aria-hidden
          className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, backgroundColor: hex }}
        />
      </div>

      {/* 色相条。 */}
      <div
        ref={hueRef}
        role="presentation"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          dragging.current = true;
          pickHue(event.clientX);
        }}
        onPointerMove={(event) => {
          if (dragging.current) pickHue(event.clientX);
        }}
        onPointerUp={(event) => {
          dragging.current = false;
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        className="relative h-3 w-full cursor-pointer touch-none rounded-full border border-border/60"
        style={{ backgroundImage: HUE_STOPS }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
          style={{ left: `${(hsv.h / 360) * 100}%`, backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
        />
      </div>

      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="size-7 shrink-0 rounded-md border border-border/60"
          style={{ backgroundColor: hex }}
        />
        <input
          aria-label="十六进制色值"
          value={draft ?? hex}
          onChange={(event) => {
            const raw = event.target.value;
            setDraft(raw);

            const rgb = parseHex(raw);
            if (rgb) setHsv(rgbToHsv(rgb.r, rgb.g, rgb.b));
          }}
          className="h-7 min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 font-mono text-xs outline-none focus-visible:border-ring"
        />
      </div>

      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 rounded-lg border border-border py-1.5 text-xs transition-colors hover:bg-muted"
        >
          取消
        </button>
        <button
          type="button"
          onClick={() => onApply(hex)}
          className="flex-1 rounded-lg bg-primary py-1.5 text-xs text-primary-foreground transition-opacity hover:opacity-90"
        >
          确定
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 面板的两档视图                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 固定色板与自定义取色之间的切换。
 *
 * ⚠️ 两档是**互斥的一段地方**，不是两层：切到自定义时色板整块让位。先前那种
 * 「色板在下面，再挂一个自带弹出层的取色器」会同时留下两层，而外层那个
 * 「点到外面就关」会误判成点到了外面。
 */
export function ColorPanelViews({
  title,
  preset,
  current,
  onPick,
  clearLabel,
  className,
  width,
  anchor,
  panelRef,
  maxHeight = 420,
  prefer = "bottom",
}: {
  title: string;
  /** 固定色板那一整块，由调用方给 —— 两个菜单的色不一样。 */
  preset: React.ReactNode;
  current: string | null;
  onPick: (value: string | null) => void;
  clearLabel: string;
  /** 面板宽度的类名（如 `w-56`）。 */
  className: string;
  /**
   * 同一宽度的像素值。
   *
   * 与上面的类名是同一个值，改一处要改两处。左右夹紧必须在第一帧算出来，而测量
   * 要等渲染之后，所以只能写成常量。
   */
  width: number;
  /** 触发按钮。定位以之作锚。 */
  anchor: HTMLElement | null;
  panelRef: React.RefObject<HTMLDivElement | null>;
  maxHeight?: number;
  /** 撇开在锚点的哪一侧。悬浮快捷条要传给本项 `top`。 */
  prefer?: "bottom" | "top";
}) {
  const [view, setView] = React.useState<"preset" | "custom">("preset");

  const position = usePopoverPosition({ anchor, panelRef, width, maxHeight, prefer });

  if (position === null) return null;

  return (
    <ColorPanel panelRef={panelRef} style={popoverStyle(position)} className={className}>
      {view === "preset" ? (
        <>
          <PanelTitle>{title}</PanelTitle>
          {preset}

          <PanelDivider />
          <PanelAction muted onClick={() => setView("custom")}>
            <span
              aria-hidden
              className="size-4 shrink-0 rounded-full border border-border/60"
              style={{ backgroundImage: "var(--rainbow)" }}
            />
            自定义颜色
          </PanelAction>

          <PanelDivider />
          <PanelAction muted onClick={() => onPick(null)}>
            {clearLabel}
          </PanelAction>
        </>
      ) : (
        <CustomColorView
          initial={current}
          onApply={(hex) => onPick(hex)}
          onCancel={() => setView("preset")}
        />
      )}
    </ColorPanel>
  );
}

/* -------------------------------------------------------------------------- */
/* 上色                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 上色：给选中的文字加一条行内样式，并记住当前是哪一个值。
 *
 * ⚠️ 走 `$patchStyleText` —— Lexical 官方给「给选中的文字加行内样式」的那条路。
 * 它把值写进文本节点的 `__style`，而**前台直接渲染 Lexical state**，所以那个值
 * 天然活着，不需要投影层或净化白名单配合（那两处此前是拦路的东西）。
 *
 * 传 `null` 是清除，与上游约定一致。
 */
export function useInlineStyle(property: "color" | "background-color") {
  const [editor] = useLexicalComposerContext();
  const [current, setCurrent] = React.useState<string | null>(null);

  const apply = React.useCallback(
    (value: string | null) => {
      editor.update(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return;

        $patchStyleText(selection, { [property]: value });
      });

      setCurrent(value);
    },
    [editor, property],
  );

  return [current, apply] as const;
}
