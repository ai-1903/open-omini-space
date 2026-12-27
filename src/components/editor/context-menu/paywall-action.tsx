"use client";

import { $getNodeByKey, $getRoot } from "lexical";
import { LockIcon } from "lucide-react";
import * as React from "react";

import { useEditorMenuItems, type MenuItem } from "./provider";

/**
 * 仅挂载于文章编辑器：在 Lexical 右键上下文菜单中注册「从此段开始收费」。
 *
 * 选中任意顶层块（含普通段落、标题、代码块、引用、自定义块等）并点击后，
 * 计算该顶层块的 0-based 序号（等价于前面的免费预览段数），通知右侧工具栏
 * 同步滑块与输入框，包含当前选中块在内一并纳入收费范围。
 */
export function ArticlePaywallContextMenuPlugin({
  onStartPayAtBlock,
}: {
  onStartPayAtBlock: (blockIndex: number) => void;
}) {
  const callbackRef = React.useRef(onStartPayAtBlock);
  React.useEffect(() => {
    callbackRef.current = onStartPayAtBlock;
  }, [onStartPayAtBlock]);

  const items = React.useMemo<readonly MenuItem[]>(
    () => [
      {
        id: "article-pay-from-here",
        group: 45,
        order: 0,
        label: "从此段开始收费",
        icon: LockIcon,
        visible: (context) => context.editable && context.nodes.length > 0,
        run: ({ context }) => {
          let topIndex: number | null = null;
          context.editor.getEditorState().read(() => {
            const root = $getRoot();
            for (const entry of context.nodes) {
              const node = $getNodeByKey(entry.key);
              if (!node) continue;
              let cursor = node;
              while (cursor && cursor.getParent() !== root) {
                const parent = cursor.getParent();
                if (!parent) break;
                cursor = parent;
              }
              if (cursor && cursor.getParent() === root) {
                topIndex = cursor.getIndexWithinParent();
                break;
              }
            }
          });
          if (topIndex !== null) {
            callbackRef.current(topIndex);
          }
        },
      },
    ],
    [],
  );

  useEditorMenuItems(items);
  return null;
}
