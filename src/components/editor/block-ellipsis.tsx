"use client";

import { EllipsisIcon } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 块右上角那个省略号按钮，以及它展开的菜单。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它不住在 `BlockStateToolbar` 里
 * ══════════════════════════════════════════════════════════════════════════
 * 那个组件给「提示区 / 横幅 / 标签」画省略号，而它的判据是**这个节点有没有语气**
 * （`readBlockState()` 靠 `toneOf()`）。相册与对话没有语气 —— 它们要的不是调一种
 * 语气，而是「换一批图」「改一段对话」，是完全不同的一件事。
 *
 * 把那条判据泛化成「这个节点有没有面板」也能走通，但那要动一套**正在工作**的共享
 * 机制（三个块的面板、索引重建、悬停判定都在那一条路上）。泛化它换来的只是省下
 * 这个文件 —— 而它的代价是那边多一层间接。
 *
 * 📌 于是分成两个组件，但**「悬停显形的省略号 + 菜单」这套外观与交互只有这一份**，
 * 相册与对话共用它。真正被避免的重复是这一份，而不是「谁挂载它」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 点它不能让编辑器失焦
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `BlockStateToolbar`、`NodeToolbar` 同一条：可点的按钮都在 `onMouseDown` 里
 * 阻止默认行为，**并且把动作也写在那里**，不拆成 onMouseDown + onClick —— 那是两个
 * 事件，中间任何一环没接上按钮就是死的，而现象恰好是「点了没反应」。
 *
 * 所以这里也不使用项目的 `DropdownMenu`：它打开时会把焦点搬进菜单，那是它的正确
 * 行为，只是与这里的需要相反。
 */

export type BlockMenuItem = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** 选了之后做什么。 */
  onSelect: () => void;
};

/**
 * 挂在块的右上角。
 *
 * ⚠️ **调用方那一层要有 `group relative`**，否则它不知道该相对谁定位、也不会在
 * 悬停时显形。这是这个组件唯一没法自己搞定的事 —— 它的定位基准是「一块」，
 * 而「哪一块」只有调用方知道。
 *
 * ⚠️ 只在编辑器里渲染（调用方用 `editor.isEditable()` 判）。前台摆一个点不动的
 * 按钮，是在许一个空诺。
 */
export function BlockEllipsis({
  items,
  label,
}: {
  items: readonly BlockMenuItem[];
  /** 无障碍标签要说清「这是哪一块的」—— 一页上会有好几个。 */
  label: string;
}) {
  const [open, setOpen] = React.useState(false);
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const buttonRef = React.useRef<HTMLButtonElement | null>(null);

  /* 点外面、按 Esc 收起。 */
  React.useEffect(() => {
    if (!open) return;

    const onDown = (event: MouseEvent) => {
      const target = event.target;

      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target)) return;
      if (buttonRef.current?.contains(target)) return;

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
    <span
      /*
        ⚠️ 按钮自己**不吃**指针事件之外的东西，也不参与正文的排版。

        `absolute` + 右上角：它浮在块上，不占位。不这样的话，一块横向相册的右上角
        会凭空多出一个按钮宽度的空隙，而那一段在窄屏上就是「最后一张图被挤掉一半」。
      */
      className={cn(
        "absolute top-1.5 right-1.5 z-10 transition-opacity",
        // 悬停显形 —— 与左边的块把手同一套。鼠标不在这一块上时它不该占视觉。
        open ? "opacity-100" : "opacity-0 group-hover:opacity-100",
      )}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        onMouseDown={(event) => {
          event.preventDefault();
          setOpen((previous) => !previous);
        }}
        className="grid size-7 place-items-center rounded-md border border-border bg-background/90 text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:text-foreground"
      >
        <EllipsisIcon className="size-3.5" aria-hidden />
      </button>

      {open ? (
        <div
          ref={panelRef}
          className="absolute top-full right-0 z-20 mt-1 min-w-36 overflow-hidden rounded-lg border border-border bg-popover p-1 shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onMouseDown={(event) => {
                event.preventDefault();
                setOpen(false);
                item.onSelect();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <item.icon className="size-3.5 shrink-0" aria-hidden />
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
