"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $getSelection, $isNodeSelection } from "lexical";
import * as React from "react";

/**
 * 把「当前被选中的整块」标出来。
 *
 * ── 为什么需要自己标 ────────────────────────────────────────────────────
 * 在表格下面连按退格时，第一次会把整张表格选成「节点选区」（见
 * `table-backspace.tsx`）。那个状态在编辑器里**完全看不见** —— 除非知道
 * 「按下一次退格之后它已经选中了」，否则作者只会觉得「第一次按没反应」，
 * 于是不停地按，然后整张表突然没了。
 *
 * Lexical 对 ElementNode 的节点选区**不在 DOM 上留任何标记**：那是 DecoratorNode
 * 才有的待遇（它们通过 `decorate(isSelected)` 拿到）。所以这里监听选区，自己把
 * 被选中的块标上 `data-block-active`，CSS 再按它画轮廓。
 *
 * ⚠️ 直接操作 DOM 是这类插件的常规做法（Lexical 自己的选区高亮也这么做）：
 * 轮廓是**渲染层的临时状态**，不该进节点数据 —— 它不进数据库，也不该让文章变脏。
 */
export function BlockHighlightPlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(() => {
    return editor.registerUpdateListener(({ editorState }) => {
      const keys = editorState.read(() => {
        const selection = $getSelection();

        if (!$isNodeSelection(selection)) return [];

        return Array.from(selection.getNodes()).map((node) => node.getKey());
      });

      const root = editor.getRootElement();

      if (!root) return;

      // 每次先全清，再标新的 —— 比记住上一次标了谁简单，也不会漏清。
      for (const element of root.querySelectorAll("[data-block-active]")) {
        element.removeAttribute("data-block-active");
      }

      for (const key of keys) {
        editor.getElementByKey(key)?.setAttribute("data-block-active", "true");
      }
    });
  }, [editor]);

  return null;
}
