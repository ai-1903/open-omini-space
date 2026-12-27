"use client";

import { $isListNode } from "@lexical/list";

import {
  ALIGN_LAST_VALUE,
  alignLastState,
} from "@/lib/lexical/align-last";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $getSelectionStyleValueForProperty } from "@lexical/selection";
import {
  $getSelection,
  $getState,
  $isRangeSelection,
  type ElementFormatType,
  type LexicalNode,
  type TextFormatType,
} from "lexical";
import * as React from "react";

/**
 * 顶层块的列表类型。
 *
 * ⚠️ `@lexical/list` **没有** `$getListType` 这样的自由函数 —— 类型长在 `ListNode`
 * 自己身上。而「光标所在列表」既可能是 `listitem`（更常见），也可能是 `list` 本身
 * （整块被选中时），两种都要认。
 */
function listTypeOf(node: LexicalNode | null): string | null {
  if (!node) return null;
  if ($isListNode(node)) return node.getListType();

  const parent = node.getParent();

  return parent && $isListNode(parent) ? parent.getListType() : null;
}

/** 工具栏上会出现的行内格式。用到的两个地方共用同一份定义。 */
export const INLINE_FORMATS: Array<{
  format: TextFormatType;
  label: string;
}> = [
  { format: "bold", label: "加粗" },
  { format: "italic", label: "倾斜" },
  { format: "underline", label: "下划线" },
  { format: "strikethrough", label: "删除线" },
  { format: "code", label: "行内代码" },
];

export type SelectionFormat = {
  /** 当前选区上生效的行内格式。 */
  formats: TextFormatType[];
  /** 光标所在顶层块的类型（`heading` / `quote` / `list` / `paragraph` …）。 */
  blockType: string;
  /** 顶层块的标签名，标题要用它区分 h1/h2/h3（`blockType` 只说是 `heading`）。 */
  blockTag: string | null;
  /**
   * 顶层块的对齐方式。
   *
   * ⚠️ Lexical 的取值只有 `left` / `start` / `center` / `right` / `end` /
   * `justify` —— **没有「两端分散」**。那一个靠额外的 `text-align-last`
   * 样式叠加在 `justify` 上实现，见工具栏里那段说明。
   */
  elementFormat: ElementFormatType;
  /** 列表类型（`bullet` / `number` / `check`），不是列表时为 `null`。 */
  listType: string | null;
  /** 选区当前的字族。没设过是空串。 */
  fontFamily: string;
  /** 选区当前的字号。没设过是空串。 */
  fontSize: string;
  /**
   * 有没有那条附加的 `text-align-last: justify`。
   *
   * 「两端分散」在 Lexical 里没有对应的取值，它是 `justify` 加上这条声明。
   * 所以要把两个对齐状态分开高亮，就必须单独读它。
   */
  distributedStyle: boolean;
};

const EMPTY: SelectionFormat = {
  formats: [],
  blockType: "paragraph",
  blockTag: null,
  elementFormat: "",
  listType: null,
  fontFamily: "",
  fontSize: "",
  distributedStyle: false,
};

/**
 * 当前选区上的格式状态 —— 顶部工具栏靠它高亮，浮动工具条靠它决定按钮的选中态。
 *
 * ⚠️ **折叠的选区也要读**（光标停着、没选任何字）。顶部工具栏是一直显示着的，
 * 只在选中文字时才更新的话，光标移到一个标题里、工具栏却仍然亮着「加粗」 ——
 * 那是在说一个已经过时的事实。
 *
 * 读不到（比如整块被选中这类非 RangeSelection）时**保持上一次的值**，而不是
 * 清空：清空会让所有按钮闪一下。
 */
export function useSelectionFormat(): SelectionFormat {
  const [editor] = useLexicalComposerContext();
  const [state, setState] = React.useState<SelectionFormat>(EMPTY);

  React.useEffect(() => {
    return editor.registerUpdateListener(({ editorState }) => {
      const next = editorState.read((): SelectionFormat | null => {
        const selection = $getSelection();

        if (!$isRangeSelection(selection)) return null;

        const anchor = selection.anchor.getNode();
        const topLevel = anchor.getTopLevelElement();
        const blockTag =
          topLevel && "getTag" in topLevel
            ? (topLevel as { getTag: () => string }).getTag()
            : null;

        return {
          formats: INLINE_FORMATS.filter((item) =>
            selection.hasFormat(item.format),
          ).map((item) => item.format),
          blockType: topLevel?.getType() ?? "paragraph",
          blockTag,
          elementFormat:
            (topLevel as { getFormatType?: () => ElementFormatType } | null)
              ?.getFormatType?.() ?? "",
          listType: listTypeOf(topLevel),
          fontFamily: $getSelectionStyleValueForProperty(
            selection,
            "font-family",
            "",
          ),
          fontSize: $getSelectionStyleValueForProperty(selection, "font-size", ""),
          /*
            ⚠️ 从块的 **NodeState** 读。

            这个信息既不在文本样式里（`$getSelectionStyleValueForProperty` 读的是
            span 的 style，而 `text-align-last` 是块的属性），也不在 `__style` 里
            （那个字段不会进序列化）。它在块的节点状态上 —— 理由见
            `lib/lexical/align-last.ts` 的文件头。
          */
          distributedStyle: topLevel
            ? $getState(topLevel, alignLastState) === ALIGN_LAST_VALUE
            : false,
        };
      });

      if (next) setState(next);
    });
  }, [editor]);

  return state;
}

/**
 * 当前选区是否选中了文字。
 *
 * 与 `useSelectionFormat` 分开：两者问的不是同一个问题。格式在折叠选区上也有意义
 * （光标停在一段加粗文字里，加粗按钮仍应亮着），故格式钩子在折叠时照常返回值。
 * 本钩子问的是「有无作用对象」，只有作用于选中文字的动作才需要。
 *
 * 折叠与非折叠都得分得开，只看「是不是 RangeSelection」不够。
 */
export function useHasTextSelection(): boolean {
  const [editor] = useLexicalComposerContext();
  const [hasText, setHasText] = React.useState(false);

  React.useEffect(() => {
    return editor.registerUpdateListener(({ editorState }) => {
      setHasText(
        editorState.read(() => {
          const selection = $getSelection();

          return $isRangeSelection(selection) && !selection.isCollapsed();
        }),
      );
    });
  }, [editor]);

  return hasText;
}
