"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $dfs } from "@lexical/utils";
import { EllipsisIcon } from "lucide-react";
import * as React from "react";

import { TONES } from "@/components/editor/node-renderers/tones";
import {
  BLOCK_TONES,
  findBlockState,
  readBlockState,
  writeBlockState,
  type BlockTone,
} from "@/lib/lexical/block-state";
import { cn } from "@/lib/utils";

/**
 * 提示区、横幅、标签旁边那个省略号按钮，以及它展开的面板。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么另起一个组件，而不是并进 `NodeToolbar`
 * ══════════════════════════════════════════════════════════════════════════
 * `NodeToolbar` 的触发条件是「**光标在这一块里面**」。表格与代码块能这么判，是因为
 * 它们的内容是子节点，光标真能进去。
 *
 * 而这三个块不行：它们是 `DecoratorNode`，正文存在节点自己的字段上，**光标永远
 * 进不去**。`$findMatchingParent` 从光标所在的文本节点往上走，永远走不到它们 ——
 * 那个面板对它们一次都不会浮出来。
 *
 * 所以触发条件换成**悬停**，与左边的块把手同一套（那个也是悬停在块上才出现），
 * 两者一个在左、一个在右。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  「实时预览」在这里是什么意思
 * ══════════════════════════════════════════════════════════════════════════
 * 面板里每敲一个字都直接写进节点，而节点就长在**光标旁边**。作者一边打字，旁边
 * 那一块就一边变 —— 不需要另做一块预览区，**块自己就是预览区**。
 *
 * 这也是这个组件存在的全部理由：先前那条路是「先弹表单、填完再插」，作者在按下
 * 插入之前看不到这一块长什么样。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 与 `NodeToolbar` 一样：点它不能让编辑器失焦
 * ══════════════════════════════════════════════════════════════════════════
 * 可点的按钮都在 `onMouseDown` 里阻止默认行为，**并且把动作也写在那里**，不拆成
 * onMouseDown + onClick —— 那是两个事件，中间任何一环没接上按钮就是死的，而现象
 * 恰好是「点了没反应」。
 *
 * 输入框是唯一的例外：它必须能拿到焦点，否则打不了字。它抢走编辑器焦点这件事由
 * 「写入是按 nodeKey 定位的、不依赖选区」兜住了 —— 这是写入与插入的**根本差别**，
 * 插入要靠选区，所以插入必须先把焦点要回来（见 `editor-toolbar.tsx`）。
 */

const TONE_CHOICES = BLOCK_TONES.map((tone) => ({
  tone,
  label: TONES[tone].label,
  icon: TONES[tone].icon,
  className: TONES[tone].className,
}));

export function BlockStateToolbar() {
  const [editor] = useLexicalComposerContext();

  /*
    ⚠️ 用它把「鼠标底下的元素」翻成「哪一块」。

    Lexical 只给了 `getElementByKey`（key 到元素），反过来那一趟没有公开 API。
    所以每次编辑器更新时重建一张**反向表**。它存在 ref 里而不是 state：这张表只
    用来回答「鼠标现在在哪一块上」，它本身不参与渲染。
  */
  const elementToKey = React.useRef(new Map<HTMLElement, string>());

  const [hoverKey, setHoverKey] = React.useState<string | null>(null);
  /** 点开省略号的那一块。与 `hoverKey` 分开：鼠标移开之后面板要留着。 */
  const [openedKey, setOpenedKey] = React.useState<string | null>(null);

  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const buttonRef = React.useRef<HTMLButtonElement | null>(null);

  /** 节点变了要重渲染 —— 语气片的选中态、标签文字都由它驱动。 */
  const [, bump] = React.useReducer((n: number) => n + 1, 0);

  const rebuildIndex = React.useCallback(() => {
    const next = new Map<HTMLElement, string>();

    editor.getEditorState().read(() => {
      for (const { node } of $dfs()) {
        if (!readBlockState(node)) continue;

        const element = editor.getElementByKey(node.getKey());

        if (element) next.set(element, node.getKey());
      }
    });

    elementToKey.current = next;
  }, [editor]);

  React.useEffect(() => {
    rebuildIndex();

    return editor.registerUpdateListener(() => {
      rebuildIndex();
      bump();
    });
  }, [editor, rebuildIndex]);

  /** 从鼠标底下的元素往上找，看它属于哪一块。 */
  const keyUnder = React.useCallback((node: Node): string | null => {
    let element = node instanceof HTMLElement ? node : node.parentElement;

    while (element) {
      const key = elementToKey.current.get(element);

      if (key) return key;

      element = element.parentElement;
    }

    return null;
  }, []);

  /*
    ⚠️ 用 `mouseover` 而不是 `mousemove`。

    后者鼠标每移动一像素就触发一次，而这个处理函数要做一次向上遍历。前者只在跨越
    元素边界时触发，语义正好是我们要的（「鼠标进了另一块」）。
  */
  React.useEffect(() => {
    const root = editor.getRootElement();

    if (!root) return;

    const onOver = (event: MouseEvent) => {
      const target = event.target;

      if (!(target instanceof Node)) return;

      // 鼠标落在自己的按钮或面板上 —— 那不算「离开了那一块」。
      if (
        panelRef.current?.contains(target) ||
        buttonRef.current?.contains(target)
      ) {
        return;
      }

      setHoverKey(keyUnder(target));
    };

    root.addEventListener("mouseover", onOver);

    return () => root.removeEventListener("mouseover", onOver);
  }, [editor, keyUnder]);

  /* 点外面、按 Esc 收起面板。 */
  React.useEffect(() => {
    if (openedKey === null) return;

    const onDown = (event: MouseEvent) => {
      const target = event.target;

      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target)) return;
      if (buttonRef.current?.contains(target)) return;

      setOpenedKey(null);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenedKey(null);
    };

    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openedKey]);

  /*
    ⚠️ 面板开着时按钮跟着**那一块**走，鼠标移到别处也不换 —— 否则作者手一抖，
    面板就跳到了另一块上面，而面板里的内容还是原来那一块的。
  */
  const shownKey = openedKey ?? hoverKey;

  if (shownKey === null) return null;

  const target = editor.getElementByKey(shownKey);

  if (!target) return null;

  const state = editor.getEditorState().read(() =>
    findBlockState((node) => node.getKey() === shownKey),
  );

  if (!state) return null;

  const rect = target.getBoundingClientRect();
  const open = openedKey === shownKey;

  const write = (tone: BlockTone) => writeBlockState(editor, shownKey, tone);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        title="区块设置"
        aria-label="区块设置"
        aria-expanded={open}
        // 整件事都在 onMouseDown 里做完，见文件头。
        onMouseDown={(event) => {
          event.preventDefault();

          if (open) {
            setOpenedKey(null);
            return;
          }

          setOpenedKey(shownKey);
        }}
        /*
          ⚠️ 按钮放在块的**右上角里面**，不是外面。

          横幅与提示区都是整栏宽的，摆到 `rect.right` 之外就出界了 —— 而 `fixed`
          定位的东西出界之后没有滚动条能到达。
        */
        style={{ position: "fixed", left: rect.right - 30, top: rect.top + 6 }}
        className={cn(
          "z-40 flex size-6 items-center justify-center rounded-md border border-border bg-popover shadow-sm transition-colors",
          open
            ? "text-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <EllipsisIcon className="size-3.5" aria-hidden />
      </button>

      {open ? (
        <div
          ref={panelRef}
          style={{
            position: "fixed",
            left: Math.max(8, Math.min(rect.right - 288, window.innerWidth - 296)),
            top: rect.top + 38,
          }}
          className="z-50 w-72 rounded-xl border border-border bg-popover p-3 shadow-lg"
        >
          {/*
            ⚠️ 这个面板**只管语气**，不再提供任何文本输入。

            这三个块的正文现在是真正的子节点 —— 作者在正文里直接打字、加粗、嵌
            公式、嵌别的块。原先那个「内容」输入框是 `DecoratorNode` 时代的产物：
            那时正文存在节点字段上、光标进不去，只能从外面写进去。

            留着它反而有害：两个地方都能改同一段文字，而其中一个（面板里那个）
            改完会**整段替换**掉作者在正文里加的格式。
          */}
          <span className="mb-1 block text-xs text-muted-foreground">语气</span>

          <div className="flex flex-wrap gap-1">
            {TONE_CHOICES.map(({ tone, label, icon: Icon, className }) => {
              const active = state.tone === tone;

              return (
                <button
                  key={tone}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    write(tone);
                  }}
                  className={cn(
                    "flex items-center gap-1 rounded-md border px-1.5 py-1 text-[11px] transition-colors",
                    active ? className : "border-border text-muted-foreground",
                  )}
                >
                  <Icon className="size-3" aria-hidden />
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </>
  );
}
