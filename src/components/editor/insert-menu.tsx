"use client";

import { PlusIcon, type LucideIcon } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { popoverStyle, usePopoverPosition } from "@/hooks/use-popover-position";
import { cn } from "@/lib/utils";

/**
 * 工具栏上的「插入」溢出菜单。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要把插入收起来
 * ══════════════════════════════════════════════════════════════════════════
 * 插入类的东西是**一次性的** —— 一篇文章里插几次表格、几次公式就完了，
 * 而加粗、列表那些是边写边按的。把十来个插入按钮平铺在工具栏上，占掉的是
 * 每一次写作都要经过的位置，换来的却是偶尔才按一次的东西。
 *
 * 收进一个「+」之后，工具栏的宽度回到一行放得下。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 不能用项目那套 `DropdownMenu`
 * ══════════════════════════════════════════════════════════════════════════
 * 那些组件打开时会把**焦点搬进菜单里** —— 那是它们的正确行为，只是与这里的需要
 * 相反：插入命令依赖编辑器的选区，而焦点一走，选区就没了，命令落不到任何地方。
 *
 * 同族的处理在 `node-toolbar.tsx` 与 `insert-form.tsx` 里各做过一次，这套做法
 * 在本仓已经是第三次用了：**每个可点的东西都在 `onMouseDown` 里 `preventDefault`，
 * 并且把动作也写在那里**，不拆成 onMouseDown + onClick。
 */

export type InsertMenuEntry = {
  /** 稳定且唯一。它是 React 的 key，也是测试里指认某一项的东西。 */
  id: string;
  label: string;
  icon: LucideIcon;
  /** 快捷键提示，只显示不绑定 —— 它提示的是浏览器/输入法里已有的行为。 */
  hint?: string;
  /**
   * 此刻能不能用。少了作用对象时置灰。
   *
   * 目前只有剧透用到：该一项作用于选中的文字，未选中时按下去无任何结果。
   * 置灰是为了把「为何没反应」提前说出来 —— 不置灰时，作者按一下、屏幕纹丝不动，
   * 会去怀疑按钮故障。
   */
  disabled?: boolean;
  /**
   * ⚠️ 参数是**触发按钮**本身。
   *
   * 有几项会再弹一个表单浮窗（横幅、标签、公式），而那个浮窗要紧贴触发它的地方
   * 定位。菜单项在点击之后立刻就卸载了，拿它当锚点会算出一个已经不存在的位置 ——
   * 所以传的是还留在页面上的那个触发按钮。
   */
  onPick: (anchor: HTMLElement) => void;
};

/*
  菜单的尺寸。

  ⚠️ 与下面 `className` 里的 `w-44` 是同一个值，改一处要改两处。
  左右夹紧必须在第一帧算出来，而测量要等渲染之后，所以只能写成常量。
*/
const MENU_WIDTH = 176;
const MENU_MAX_HEIGHT = 360;

export function InsertMenu({
  entries,
}: {
  entries: readonly InsertMenuEntry[];
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  /*
    ⚠️ 锚点存 state，不直接读 `triggerRef.current`。

    React 编译器那条 lint 不允许在渲染期读 ref —— 渲染应当是纯的，而读 ref 等于
    读一个可能已经变了的外部值。触发按钮自己的 `currentTarget` 就是那个元素，
    在事件里存下来即可。

    ⚠️ 关掉时传 `null`（见下面的 `open ? anchor : null`）：钩子是按锚点挂滚动
    监听的，留着旧锚点等于菜单收起来了监听还挂着。
  */
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);

  const position = usePopoverPosition({
    anchor: open ? anchor : null,
    panelRef: menuRef,
    width: MENU_WIDTH,
    maxHeight: MENU_MAX_HEIGHT,
  });

  /* 点外面、按 Esc 都收起来。 */
  React.useEffect(() => {
    if (!open) return;

    const onDown = (event: MouseEvent) => {
      const menu = menuRef.current;
      const trigger = triggerRef.current;

      if (!(event.target instanceof Node)) return;
      if (menu?.contains(event.target)) return;
      // 点在触发按钮上时让它自己切换，别在这里再关一次（会闪一下又开）。
      if (trigger?.contains(event.target)) return;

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

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        title="插入"
        aria-label="插入"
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
            ⚠️ 记下触发按钮自己 —— 它是菜单的定位锚点。
            用 `currentTarget` 而不是 `triggerRef.current`：前者就是这次事件里
            被按下的那个元素，读它不违反「渲染期不读 ref」。
          */
          setAnchor(event.currentTarget);
          setOpen(true);
        }}
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors",
          open
            ? "bg-primary/15 text-foreground"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <PlusIcon className="size-3.5" />
      </button>

      {open && position
        ? createPortal(
            /*
              落到 `document.body` 上，不要就地渲染。

              就地渲染时本层落在工具栏里，而工具栏一层是 `sticky z-20`，自己构成
              层叠上下文，写在里面的 `z-50` 出不去。页面上后出现的东西（编辑器右侧
              设置栏，`z-20`）因此能盖住菜单。

              同时还要避让该栏，见 `usePopoverPosition` 的 `avoid`：只解决层级的话，
              菜单会压到栏上面去，而作者要看着栏里的摘要改文章。
            */
            <div
              ref={menuRef}
              role="menu"
              style={popoverStyle(position)}
              className="fixed z-50 w-44 rounded-xl border border-border bg-popover p-1 shadow-lg max-h-[calc(100dvh-1rem)] overflow-y-auto"
            >
              {entries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="menuitem"
                  disabled={entry.disabled}
                  /*
                    点一个禁用的项时不应有任何结果，菜单的收放也包括在内。收起来会让
                    人以为「点到了、做了点什么」，而实际上毫无变化，还得重新打开才看
                    得清该项写的是什么。
                  */
                  // 同样在 onMouseDown 里做完，理由见文件头。
                  onMouseDown={(event) => {
                    event.preventDefault();

                    if (entry.disabled) return;

                    setOpen(false);
                    if (triggerRef.current) entry.onPick(triggerRef.current);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                    entry.disabled
                      ? "cursor-not-allowed text-muted-foreground/40"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <entry.icon className="size-3.5 shrink-0" aria-hidden />
                  <span className="flex-1">{entry.label}</span>
                  {entry.hint ? (
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground/60">
                      {entry.hint}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
