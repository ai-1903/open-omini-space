"use client";

import { CheckIcon, HighlighterIcon } from "lucide-react";
import * as React from "react";

import {
  ColorMenuTrigger,
  ColorPanelViews,
  useInlineStyle,
  usePanelDismiss,
} from "@/components/editor/color-panel";
import { cn } from "@/lib/utils";

/**
 * 荧光笔。五档，走 `--hl-*` 那套低饱和底色。
 *
 * ⚠️ **它与文字颜色是两个组件、两套色。**（文字颜色在 `text-color-menu.tsx`。）
 * 底色的取值与文字颜色不是一回事：色板那十二档是给字用的饱和色，铺成一大片会
 * 把字压住。这五个是站主 2026-09-19 指定的低饱和取值。
 *
 * ── 透明度不在这一层 ──────────────────────────────────────────────────────
 * 正文里落下去的是 `color-mix(… 24% …, transparent)` —— 浅色 24%、深色 48%，
 * 两套值在 `globals.css` 的 `--hl-*` 里。
 *
 * ⚠️ 存进正文的是 `var(--hl-*)` **这个引用**，不是算好的颜色。存算好的话，
 * 切到深色主题它仍然是 24% —— 那个值已经写死在正文里了，明暗两套就不成立。
 *
 * 📌 颜色名与十六进制都列在面板上：底色淡，色块之间差得不多，只给一块色很难
 * 分清哪一个是哪一个。
 */

const COLORS: ReadonlyArray<{ name: string; label: string; hex: string }> = [
  { name: "wheat", label: "麦黄", hex: "DBBE75" },
  { name: "sky", label: "晴蓝", hex: "72D0ED" },
  { name: "lilac", label: "丁香", hex: "CAB3F7" },
  { name: "mint", label: "薄荷", hex: "73D6C3" },
  { name: "coral", label: "珊瑚", hex: "FAAA99" },
];

export function HighlightMenu({ prefer }: { prefer?: "bottom" | "top" } = {}) {
  const [open, setOpen] = React.useState(false);
  /*
    锚点存 state，不存 ref。

    面板落在 `document.body` 上，位置由 `usePopoverPosition` 按锚点算，而该钩子在
    effect 与事件里都要读。渲染期读 ref 是 React 编译器的一条 lint 明令禁止的
    （渲染应当是纯的），所以把按钮元素存进 state。
  */
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const [current, apply] = useInlineStyle("background-color");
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
        icon={HighlighterIcon}
        label="荧光笔"
        open={open}
        current={current}
        onClick={(element) => {
          setAnchor(element);
          setOpen((was) => !was);
        }}
      />

      {open ? (
        <ColorPanelViews
          title="荧光笔"
          className="w-60"
          width={240}
          anchor={anchor}
          panelRef={panelRef}
          prefer={prefer}
          current={current}
          onPick={pick}
          clearLabel="清除底色"
          /* 左色块右颜色：底色淡，五块排成一排时几乎分不出来。 */
          preset={
            <div className="flex flex-col gap-0.5">
              {COLORS.map((color) => {
                const value = `var(--hl-${color.name})`;

                return (
                  <button
                    key={color.name}
                    type="button"
                    aria-label={color.label}
                    onClick={() => pick(value)}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors",
                      "hover:bg-muted",
                    )}
                  >
                    {/*
                      ⚠️ 色块画的是 `--hl-*` 本身，不是那个十六进制原色。
                      它是带透明度的，所以这一块看起来就是正文里落下去的效果 ——
                      深色主题下同一个变量是 48%，色块跟着变浓，与正文一致。
                      画原色的话，面板上看到的是一个比正文深得多的色，反而不准。
                    */}
                    <span
                      aria-hidden
                      className="size-5 shrink-0 rounded-md border border-border/60"
                      style={{ backgroundColor: value }}
                    />
                    <span className="flex-1 text-left text-xs">{color.label}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{color.hex}</span>
                    {current === value ? (
                      <CheckIcon aria-hidden className="size-3.5 text-foreground" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          }
        />
      ) : null}
    </div>
  );
}
