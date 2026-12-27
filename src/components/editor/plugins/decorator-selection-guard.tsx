"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $getSelection,
  $isNodeSelection,
  CLICK_COMMAND,
  COMMAND_PRIORITY_BEFORE_EDITOR,
} from "lexical";
import * as React from "react";

/**
 * 点中已经选中的图片或相册时，保住 mousedown 阶段设好的整块选中。
 *
 * 触发路径（已用真实浏览器复现，非推测）：
 *
 *   1. mousedown：decorator-selection.ts 把该块设成 NodeSelection，
 *      NodeToolbar 的更新监听据此浮出右侧按钮，此刻可见。
 *   2. click：@lexical/rich-text 的 registerRichText 在 COMMAND_PRIORITY_EDITOR
 *      注册了 CLICK_COMMAND；对 NodeSelection 的处理是 selection.clear()
 *      后返回 true。
 *
 *   同一个点击的第二步因此清空 NodeSelection；提交时空 NodeSelection 被归一成
 *   null，工具条随即判定无目标而消失。界面上表现为选中后闪现一帧。
 *
 * 为何拦截而不是再补一次选中：
 *
 * 官方清空的用意是「点击别处时取消整块选中」。因此不能一律拦截，仅拦
 * 「点击落在当前已选中块的范围内」的情形。判据用 DOM 包含
 * （host.contains(target)），不从 DOM 反查节点：装饰节点的宿主被标记成
 * setDOMUnmanaged，Lexical 不为其写 key，反查得不到。
 *
 * 注册在 COMMAND_PRIORITY_BEFORE_EDITOR（编辑器优先队列的最前面）：必须在
 * 官方监听之前拿到本次点击，返回 true 之后官方监听不再执行。
 *
 * 只认 image 与 gallery：目前仅有 image 与 gallery 两个装饰块在按下时自选（见
 * node-renderers/image.tsx 与 gallery.tsx）。范围放大到全部装饰节点会让
 * 点击聊天卡片一类的操作也意外保持整块选中。
 */
export function DecoratorSelectionGuardPlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(() => {
    return editor.registerCommand(
      CLICK_COMMAND,
      (event) => {
        const selection = $getSelection();

        if (!$isNodeSelection(selection)) return false;

        const nodes = selection.getNodes();

        if (nodes.length !== 1) return false;

        const node = nodes[0];
        const type = node.getType();

        if (type !== "image" && type !== "gallery") return false;

        const target = event.target;

        if (!(target instanceof Node)) return false;

        const host = editor.getElementByKey(node.getKey());

        /*
          点击别处则返回 false，把本次点击交给官方监听去清空。
          判据必须是 DOM 包含：装饰节点的宿主不受 Lexical 管理。
        */
        if (host === null || !host.contains(target)) return false;

        return true;
      },
      COMMAND_PRIORITY_BEFORE_EDITOR,
    );
  }, [editor]);

  return null;
}
