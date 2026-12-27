"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $createNodeSelection,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_CRITICAL,
  KEY_BACKSPACE_COMMAND,
  $setSelection,
} from "lexical";
import * as React from "react";

/**
 * 让表格能被「在它下面按退格」删掉。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么官方做不到这件事
 * ══════════════════════════════════════════════════════════════════════════
 * Lexical 里「退格先选中上一个块、再按一次删掉」那条路，判据是：
 *
 *     $isDecoratorNode(focus.origin) && focus.origin.isKeyboardSelectable()
 *
 * 也就是说它**只认 DecoratorNode**（图片、装饰块那些）。表格是 `ElementNode`，
 * 于是第一次退格什么都不发生，第二次也不会 —— 表格看起来「删不掉」。
 *
 * 这不是我们改动带进来的：官方表格本来就这样。（`@lexical/table` 自己也注册了
 * 退格处理，但它的判据是「选区在表格**里面**」，光标在表格**后面**时它直接返回
 * false，不会吃掉这次按键。）
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里补的是什么
 * ══════════════════════════════════════════════════════════════════════════
 * 只补一个非常窄的情形：**光标停在一个空段落的开头，而它前面正好是一张表格**。
 * 此时把选区换成「整张表格」的节点选区 —— 与官方对图片的处理同形。再按一次
 * 退格时，Lexical 自己会删掉选中的节点，那一步不需要我们管。
 *
 * ⚠️ 判据必须窄。放宽到「前面是任何块级节点」的话，在标题、引用、列表下面按
 * 退格都会变成「选中它」而不是正常删除文字 —— 那会把编辑器最基本的按键改坏。
 *
 * ⚠️ 优先级是 CRITICAL：`@lexical/table` 用的是 HIGH，同级还要抢注册顺序，
 * 那是个不该依赖的东西。
 */
export function TableBackspacePlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(
    () =>
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        (event) => {
          const selection = $getSelection();

          if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
            return false;
          }

          /*
            光标所在的顶层块。`anchor.offset === 0` 是「在块的最开头」——
            少了这一条，光标停在段落中间时会把它前面那张表格删掉，
            而作者只是想删一个字。
          */
          const anchorNode = selection.anchor.getNode();
          const block = anchorNode.getTopLevelElement();

          if (!block || selection.anchor.offset !== 0) return false;

          // 只对空段落生效：段落里有字的话，退格该删的是那个字。
          if (block.getTextContent() !== "") return false;

          const previous = block.getPreviousSibling();

          if (!previous || previous.getType() !== "table") return false;

          const nodeSelection = $createNodeSelection();
          nodeSelection.add(previous.getKey());
          $setSelection(nodeSelection);

          event?.preventDefault();

          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    [editor],
  );

  return null;
}
