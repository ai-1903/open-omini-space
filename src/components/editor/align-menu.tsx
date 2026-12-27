"use client";

import { CheckIcon, ChevronDownIcon, type LucideIcon } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { popoverStyle, usePopoverPosition } from "@/hooks/use-popover-position";
import { cn } from "@/lib/utils";

/**
 * 工具栏上的「排版」菜单：把居左 / 居中 / 居右 / 两端对齐 / 两端分散五项收进
 * 一个以触发按钮为锚点的浮层。
 *
 * 与 `insert-menu.tsx` 采用同一套做法：
 *
 *   · 不使用项目内的 `DropdownMenu` 组件 —— 此类组件打开时会把焦点搬进菜单。
 *     对普通弹层而言属于正确行为，此处相反：对齐作用于编辑器当前的选区，
 *     焦点一旦离开，选区即丢失，`setAlign` 将落不到任何块上。因此每个可点元素
 *     都在 `onMouseDown` 里 `preventDefault`，鼠标与触控的动作也直接写在该处，
 *     不拆成 onMouseDown + onClick。
 *   · portal 到 `document.body` 并使用 `position: fixed` —— 工具栏一层是
 *     `sticky z-20`，构成层叠上下文，内部 `z-50` 无法超出；就地渲染还会被编辑器
 *     的 `overflow` 容器裁掉。位置交给 `usePopoverPosition`：夹进视口、避让右侧
 *     设置栏、下方空间不足时翻到上方。
 *
 * 五项的名称、图标与「当前是哪一项」的判据均由调用方传入，本组件只负责弹层
 * 与选中标记。判据不能移入：「两端分散」不是普通的对齐取值 —— 该项是
 * `justify` 加一条 `text-align-last` 样式，只有工具栏一侧能区分两者
 * （见 `editor-toolbar.tsx` 的 `setAlign` 与 `alignActive`）。
 *
 * 选中标记需同时具备：右侧对勾是可见标记，`aria-checked` 是可朗读标记
 * （`role="menuitemradio"`，五项互斥，符合单选组语义）。
 *
 * 键盘：Esc 与点外部均收起（见下方 effect）。触发按钮与菜单项各接一条
 * `click` 兜底 —— 键盘激活的 click 的 `detail` 为 0，并非鼠标点击产生；
 * 缺此兜底时，Tab 定位到按钮后按 Enter 无法打开菜单。全程不搬焦点，
 * 编辑器选区不受影响。
 */

/**
 * 五种对齐。
 *
 * 取值与 Lexical 的块属性不是一一对应：「两端分散」在 Lexical 中无对应取值，
 * 实际落成 `justify` 加一条附加样式 —— 展开说明见工具栏的 `setAlign`。
 */
export type AlignmentValue =
  | "left"
  | "center"
  | "right"
  | "justify"
  | "distributed";

export type AlignMenuEntry = {
  value: AlignmentValue;
  label: string;
  icon: LucideIcon;
};

/*
  菜单尺寸。

  与下方 `className` 里的 `w-40` 是同一个值，改一处须同步另一处。
  左右夹紧必须在第一帧算出，而测量要等渲染之后，故只能写成常量。
*/
const MENU_WIDTH = 160;
const MENU_MAX_HEIGHT = 320;

export function AlignMenu({
  entries,
  isActive,
  onAlign,
}: {
  entries: readonly AlignMenuEntry[];
  /** 当前块是否采用该种对齐；判据由调用方提供，见文件头。 */
  isActive: (value: AlignmentValue) => boolean;
  /** 选中一项。调用方执行 `setAlign`。 */
  onAlign: (value: AlignmentValue) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  /*
    锚点存入 state，不直接读 `triggerRef.current`。

    React 编译器 lint 不允许在渲染期读 ref —— 渲染应当是纯的。触发按钮的
    `currentTarget` 即该元素，在事件里存下即可。

    关闭时传入 `null`（见下方 `open ? anchor : null`）：该钩子按锚点注册滚动与
    改窗口监听，保留旧锚点会导致菜单收起后监听仍在。
  */
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);

  const position = usePopoverPosition({
    anchor: open ? anchor : null,
    panelRef: menuRef,
    width: MENU_WIDTH,
    maxHeight: MENU_MAX_HEIGHT,
  });

  /* 点外部、按 Esc 均收起。 */
  React.useEffect(() => {
    if (!open) return;

    const onDown = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;
      if (menuRef.current?.contains(event.target)) return;
      // 点在触发按钮上时由该按钮自行切换，此处不再关闭（否则会闪一下又打开）。
      if (triggerRef.current?.contains(event.target)) return;

      setOpen(false);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  /*
    触发按钮图标显示当前对齐项。未设置对齐时（Lexical 默认值，块属性为空串）
    退回第一项「居左」的图标 —— 默认即左对齐，图标应体现该状态。
    该差异也解释了 `alignActive` 未把空串当成 left 的原因：未设置与明确设为
    左对齐在数据上属于两种状态。
  */
  const current = entries.find((entry) => isActive(entry.value)) ?? null;
  const CurrentIcon = current?.icon ?? entries[0]?.icon ?? null;

  const pick = (value: AlignmentValue) => {
    // 先在事件里收起菜单，再执行动作 —— 顺序相反时重渲染会抽走事件源。
    setOpen(false);
    onAlign(value);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        title={current ? `排版（当前：${current.label}）` : "排版"}
        aria-label="排版"
        aria-expanded={open}
        aria-haspopup="menu"
        // 见文件头：不夺焦。
        onMouseDown={(event) => {
          event.preventDefault();

          if (open) {
            setOpen(false);
            return;
          }

          /*
            记录触发按钮本身 —— 该按钮是菜单的定位锚点。
            使用 `currentTarget` 而不用 `triggerRef.current`：前者即本次事件中
            被按下的元素，读取时不违反「渲染期不读 ref」。
          */
          setAnchor(event.currentTarget);
          setOpen(true);
        }}
        onClick={(event) => {
          /*
            只处理键盘 / 辅助技术发起的 click。

            鼠标与触控路径已在 `onMouseDown` 里完成；click 会随后再触发一次，
            此处若不判断 `detail`，表现即为「点一下菜单开了又立刻关」。键盘激活
            （Enter / Space）不先发 mousedown，`detail` 为 0，该路径由此处补足。
          */
          if (event.detail !== 0) return;

          setAnchor(event.currentTarget);
          setOpen((was) => !was);
        }}
        className={cn(
          "flex h-7 shrink-0 items-center gap-0.5 rounded-md px-1.5 transition-colors",
          current
            ? "bg-primary/15 text-foreground"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        {CurrentIcon ? <CurrentIcon className="size-3.5" /> : null}
        <ChevronDownIcon aria-hidden className="size-2.5 opacity-60" />
      </button>

      {open && position
        ? createPortal(
            /*
              渲染到 `document.body`，不就地渲染 —— 原因见文件头（层叠上下文、
              编辑器容器裁剪）。
            */
            <div
              ref={menuRef}
              role="menu"
              aria-label="排版"
              style={popoverStyle(position)}
              /*
                面板自身的空白处也不夺焦：菜单边框内的 `p-1` 同样属于面板。
                菜单项的 `onMouseDown` 先执行，再冒泡至此，两处共同拦截默认行为，
                选中的块才不会在按下瞬间丢选区。
              */
              onMouseDown={(event) => event.preventDefault()}
              className="fixed z-50 w-40 rounded-xl border border-border bg-popover p-1 shadow-lg max-h-[calc(100dvh-1rem)] overflow-y-auto"
            >
              {entries.map((entry) => {
                const checked = isActive(entry.value);

                return (
                  <button
                    key={entry.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={checked}
                    // 鼠标 / 触控：在 onMouseDown 里完成，理由见文件头。
                    onMouseDown={(event) => {
                      event.preventDefault();
                      pick(entry.value);
                    }}
                    // 键盘 / 辅助技术：click 的 detail 为 0，见触发按钮处说明。
                    onClick={(event) => {
                      if (event.detail !== 0) return;
                      pick(entry.value);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                      checked
                        ? "bg-primary/15 text-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <entry.icon className="size-3.5 shrink-0" aria-hidden />
                    <span className="flex-1">{entry.label}</span>
                    {/*
                      对勾与占位同宽：选中项多出一个图标时不会挤歪其余项文字。
                    */}
                    {checked ? (
                      <CheckIcon
                        aria-hidden
                        className="size-3.5 shrink-0 text-foreground"
                      />
                    ) : (
                      <span aria-hidden className="size-3.5 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
