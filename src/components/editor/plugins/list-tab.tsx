"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $isListItemNode } from "@lexical/list";
import {
  $findMatchingParent,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  KEY_TAB_COMMAND,
  type ElementNode,
  type LexicalNode,
} from "lexical";
import * as React from "react";

/**
 * 列表里的 Tab 缩进。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么得自己写一个
 * ══════════════════════════════════════════════════════════════════════════
 * `@lexical/list` 的 `registerList` **不注册 Tab**。它注册的是插入、删除、
 * 回车、上下方向键那几条（实测：`grep editor.registerCommand` 在
 * `LexicalList.dev.mjs` 里数得出来），而 `indent` / `outdent` 那两个内部函数
 * （`$handleIndent` / `$handleOutdent`）**没有导出**，也没有人把它们接到按键上。
 *
 * 而 `@lexical/react` 的 `TabIndentationPlugin` 解决的是另一件事（整块内容的缩进），
 * 而且它自己的文档写着不推荐装：
 *
 *   Generally, we don't recommend using this plugin as it could negatively affect
 *   accessibility for keyboard users, causing focus to become trapped within the editor.
 *
 * 所以自己写。但它与那个插件的**分界**要说清楚，两者拦的范围不一样：
 *
 *   列表项里   按 Tab 缩进**这一项**（走 `ListItemNode.setIndent`，嵌套链由它内部建）
 *   正文块里   按 Tab 缩进**整个块** —— 段落、标题、引用、代码块，这就是 Word 那样的
 *              自由缩进，站主明确要的
 *   以上都不是 放行，Tab 回到浏览器默认的焦点移动
 *
 * ⚠️ **仍然不整个接管 Tab。** 那个插件被上游标为不推荐，理由是键盘用户会被困在
 * 编辑器里出不去。这里只在「光标确实落在正文的某个块里」时才吃按键，其余情况
 * （焦点在工具栏、在按钮上）一律放行。
 *
 * ── 缩进怎么发生 ──────────────────────────────────────────────────────────
 * 走 `ListItemNode.setIndent()`。它内部会调 `$handleIndent` / `$handleOutdent`，
 * 那两个负责把列表项搬进搬出嵌套的 `ListNode` —— 也就是说，**嵌套链是它建的**，
 * 这里不用自己拼。
 *
 * ── ⚠️ 两种情况下不拦 ────────────────────────────────────────────────────
 * 拦了却什么都不做，比不拦更糟：用户按 Tab 想去下一个控件，结果焦点被吃掉、
 * 列表也没动。
 *
 *   一、**第一个列表项按 Tab**。`$handleIndent` 不检查前面有没有兄弟节点，
 *   把一个没有东西可以挂靠的项缩进去会造出一层凭空来的嵌套。所以这里有前置判据：
 *   前面得有一个列表项兄弟。
 *
 *   二、**没有缩进的项按 Shift+Tab**。同上，出不去就不要吃这个按键。
 */
/**
 * 光标所在的那个**顶层块**。
 *
 * 从行内节点往上找，直到父亲是根为止 —— 缩进的是整块（段落、标题、引用），
 * 不是里面某个子节点。`setIndent` 落在块上才有效果。
 */
function topLevelBlockOf(start: LexicalNode): ElementNode | null {
  let node: LexicalNode | null = start;

  while (node !== null) {
    const parent: ElementNode | null = node.getParent();

    if (parent === null || parent.getType() === "root") {
      return $isElementNode(node) ? node : null;
    }

    node = parent;
  }

  return null;
}

export function ListTabPlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(() => {
    return editor.registerCommand(
      KEY_TAB_COMMAND,
      (event) => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return false;

        /*
          光标落在一个行内节点上（文本、公式、标签），要从它往上找列表项。
          直接 `selection.anchor.getNode()` 拿到的多半是那个 text 节点 —— 拿它去判
          `$isListItemNode` 永远是 false，而症状是「Tab 毫无反应」，与没装这个插件
          长得一模一样。
        */
        const item = $findMatchingParent(selection.anchor.getNode(), $isListItemNode);

        /*
          ── 不在列表里：缩进**整个块** ──────────────────────────────────────
          正文段落、标题、引用、代码块都能 Tab 缩进，这是 Word 那样的自由缩进。
          没有这一支的话，Tab 会按浏览器默认行为把焦点移出编辑器 —— 作者想缩一段话
          却发现光标跳走了。
        */
        if (item === null) {
          const block = topLevelBlockOf(selection.anchor.getNode());

          if (block === null) return false;

          const indent = block.getIndent();

          /* 已经缩到头还按 Shift+Tab，就别吃这个按键 —— 拦了却什么都不做比不拦更糟。 */
          if (event.shiftKey && indent === 0) return false;

          event.preventDefault();
          block.setIndent(event.shiftKey ? indent - 1 : indent + 1);
          return true;
        }

        if (event.shiftKey) {
          if (item.getIndent() === 0) return false;

          event.preventDefault();
          item.setIndent(item.getIndent() - 1);
          return true;
        }

        /*
          ══════════════════════════════════════════════════════════════════════
          ⚠️ **不设前置判据。** Tab 一律缩进，包括列表里最前面那一项
          ══════════════════════════════════════════════════════════════════════
          这里换过两版判据，两版都是错的，记下来免得再写第三版：

            第一版  「前面必须有一个列表项兄弟」
                    → 缩进之后那一项成了新一层的**唯一**子项，`getPreviousSibling()`
                      变 null，第二次 Tab 就被自己拦住。**只能到二级。**

            第二版  「前面有兄弟，或者自己已经在缩进里」
                    → 上面那个堵住了，但**最外层的第一项仍然进不去** ——
                      而站主要的是「列表空着就能一路按到二级三级」。

          堵的动机是「没有东西可以挂靠，缩进去会造出一层凭空来的嵌套」。那个顾虑
          不成立：`$handleIndent`（`@lexical/list/src/formatList.ts`）自己处理了没有
          兄弟的情形 —— 它 `$copyNode` 出一个外壳 `li`、外壳里挂一张同类型的
          `ListNode`、原件搬进去，再 append 到父列表末尾。那层「凭空」的壳是**它的
          设计**，不是意外，而且后续每一次 Tab 都在这个结构上继续成立。

          所以判据归零：**能缩就缩。** 出不去的那一侧（`indent === 0` 按 Shift+Tab）
          照旧放行，那条是真的没得缩。
        */
        event.preventDefault();
        item.setIndent(item.getIndent() + 1);
        return true;
      },
      COMMAND_PRIORITY_LOW,
    );
  }, [editor]);

  return null;
}
