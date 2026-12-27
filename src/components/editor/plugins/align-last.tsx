"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $getRoot, $getState } from "lexical";
import * as React from "react";

import {
  ALIGN_LAST_ATTR,
  ALIGN_LAST_VALUE,
  alignLastState,
} from "@/lib/lexical/align-last";

/**
 * 「两端分散」的最后一行。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个功能到底要什么
 * ══════════════════════════════════════════════════════════════════════════
 * 就像 Word 的「分散对齐」：一行四五个字时，那四五个字**均匀铺满一整行**，
 * 第一个贴左边、最后一个贴右边。
 *
 * 它由两条 CSS 声明合成，缺一不可：
 *
 *   · `text-align: justify`  —— 让**除最后一行之外**的行两端对齐
 *   · `text-align-last: justify` —— 让**最后一行**也两端对齐
 *
 * 只写前者的话，短段落的最后一行仍然是左对齐的 —— 而中文段落通常只有两三行，
 * 「最后一行」正好是最显眼的那一行，等于看起来完全没生效。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么需要一个插件，而不是直接设个样式
 * ══════════════════════════════════════════════════════════════════════════
 * `text-align` 有对应的 Lexical 对齐取值（`FORMAT_ELEMENT_COMMAND` 就能设），
 * 但 **`text-align-last` 没有** —— Lexical 的 `ElementFormatType` 只有
 * left / start / center / right / end / justify 这六个。
 *
 * 而「最后一行也要拉开」这条信息**没有**对应的对齐取值，只能单独存起来。
 * 它最终落在块的 NodeState 上 —— `lib/lexical/align-last.ts` 里解释了为什么
 * `__style` 与 `textStyle` 都不行（前者不进序列化，后者只在块没有文本子节点时
 * 才写），以及为什么不能继承一个带字段的段落子类。
 *
 * 但 NodeState 只是**数据**，它不会自己变成 DOM 上的样式 —— Lexical 只按 format
 * 位写 `text-align`，管不到额外的属性。所以这里补最后一段路：监听更新，把块上的
 * 状态同步成一个 DOM 属性，由 CSS 接住。
 *
 * ⚠️ 状态读的是 `$getState`，**不是** `node.getStyle()`。先前那版读的是 `__style`，
 * 而那个字段不进序列化 —— 作者设完分散对齐，刷新一下格式就没了，而页面上不会
 * 有任何报错。是探针把这条逼出来的。
 */

export function AlignLastPlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(() => {
    return editor.registerUpdateListener(({ editorState }) => {
      const root = editor.getRootElement();

      if (!root) return;

      /*
        ⚠️ 只读状态、写 DOM，**不在这个回调里改编辑器状态**。

        在更新监听里再开一次 update 会变成互相触发的环 —— 那个症状是页面卡死，
        而且看不出是谁在触发谁。
      */
      const wanted = editorState.read(() =>
        $getRoot()
          .getChildren()
          .map((node) => ({
            key: node.getKey(),
            justify: $getState(node, alignLastState) === ALIGN_LAST_VALUE,
          })),
      );

      for (const { key, justify } of wanted) {
        const element = editor.getElementByKey(key);

        if (!element) continue;

        if (justify) element.setAttribute(ALIGN_LAST_ATTR, ALIGN_LAST_VALUE);
        else element.removeAttribute(ALIGN_LAST_ATTR);
      }
    });
  }, [editor]);

  return null;
}
