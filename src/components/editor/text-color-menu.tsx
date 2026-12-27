"use client";

import { BaselineIcon } from "lucide-react";
import * as React from "react";

import {
  ColorMenuTrigger,
  ColorPanelViews,
  SwatchGrid,
  useInlineStyle,
  usePanelDismiss,
  type Swatch,
} from "@/components/editor/color-panel";

/**
 * 文字颜色。十二档，走 `--palette-*` 那套饱和色。
 *
 * ⚠️ **它与荧光笔是两个组件、两套色。**（荧光笔在 `highlight-menu.tsx`。）
 * 先前两者共用一个组件、只换一个 `variableOf` 回调，于是荧光笔里摆着十二个
 * 饱和色 —— 而底色要的是低饱和的那五个，铺一大片时饱和色会把字压住。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  存的是 `var(--palette-*)`，不是色值
 * ══════════════════════════════════════════════════════════════════════════
 *   · 站主改色板时，**已经写过的文章跟着变** —— 那正是「用变量」的意义。
 *   · `check:colors` 那条禁止硬编码颜色的规矩，在这一层也成立。
 *
 * 自定义取色回来的是一串十六进制 —— 那是站主自己挑的，没有对应的变量，只能原样
 * 存。它因此不跟着色板走，面板里也如实显示成那串十六进制。
 */

const COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "mint",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "purple",
  "pink",
  "brown",
] as const;

const SWATCHES: readonly Swatch[] = COLORS.map((name) => ({
  value: `var(--palette-${name})`,
  label: name,
  chip: `var(--palette-${name})`,
}));

export function TextColorMenu({ prefer }: { prefer?: "bottom" | "top" } = {}) {
  const [open, setOpen] = React.useState(false);
  /*
    锚点存 state，不存 ref。

    面板落在 `document.body` 上，位置由 `usePopoverPosition` 按锚点算，而该钩子在
    effect 与事件里都要读。渲染期读 ref 是 React 编译器的一条 lint 明令禁止的
    （渲染应当是纯的），所以把按钮元素存进 state。
  */
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const [current, apply] = useInlineStyle("color");
  const boxRef = React.useRef<HTMLDivElement | null>(null);
  const panelRef = React.useRef<HTMLDivElement | null>(null);

  usePanelDismiss(
    open,
    React.useCallback(() => setOpen(false), []),
    boxRef,
    panelRef,
  );

  const pick = (value: string | null) => {
    apply(value);
    setOpen(false);
  };

  return (
    <div ref={boxRef} className="relative">
      <ColorMenuTrigger
        icon={BaselineIcon}
        label="文字颜色"
        open={open}
        current={current}
        onClick={(element) => {
          setAnchor(element);
          setOpen((was) => !was);
        }}
      />

      {open ? (
        /*
          六列 size-7 加间距正好占满：6 × 28 + 5 × 6 = 198，再加两侧内边距 24。
          先前是六列 size-6 挤在 p-2 里，色块之间只隔 4px，看起来是一堆点。
        */
        <ColorPanelViews
          title="文字颜色"
          className="w-56"
          width={224}
          anchor={anchor}
          panelRef={panelRef}
          prefer={prefer}
          current={current}
          onPick={pick}
          clearLabel="清除颜色"
          preset={<SwatchGrid swatches={SWATCHES} current={current} onPick={pick} />}
        />
      ) : null}
    </div>
  );
}
