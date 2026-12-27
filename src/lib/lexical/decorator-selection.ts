import {
  $createNodeSelection,
  $getNodeByKey,
  $setSelection,
  type LexicalEditor,
} from "lexical";
import type * as React from "react";

/**
 * 「点一下某个装饰节点，就把其选成节点选区」。
 *
 * 
 * 为什么需要该步
 * 
 * 图片、相册该等块是 `DecoratorNode`，此类节点的内容完完整画在 React 里，光标进不去。
 * 于是「点击其」在 Lexical 里默认什么选中态都不产生：浏览器把光标放到块的旁边，
 * 编辑器拿到的是一个空落落的 RangeSelection —— 不是「该块被选中了」。
 *
 * Lexical 只在键盘方向键走到块边界时才会自动造 NodeSelection（见
 * `LexicalSelection.ts` 里 `isKeyboardSelectable()` 该段）。鼠标点击未该条待遇，
 * 官方 playground 的图片组件也是自身承载的点击（`useLexicalNodeSelection` + 自身的
 * 点击处理）。此处用同一套思路，但不引入该 hook —— 该 hook 要在渲染期订阅
 * 编辑器更新监听，而前台正文用的是只读编辑器桩（`rich-content/index.tsx` 里只有
 * `isEditable` 一个方法），会把前台渲染打崩。该文件只在按下鼠标该刻动手，
 * 前台根本不会调用其。
 *
 * 
 * 必须 `preventDefault()`，理由与浮层按钮同一条
 * 
 * 松开鼠标后浏览器还会做两件默认的事：把焦点移进可编辑区、把 DOM 光标放到块的
 * 旁边。后者会触发一次 `selectionchange`，Lexical 会据此重算选区 —— 于是刚设好
 * 的 NodeSelection 当场被换成 RangeSelection，工具条还没画出来就判定「未目标」。
 *
 * 所以按下时就阻止默认行为，让 DOM 选区一动不动；然后手动把焦点还给编辑器
 * （`editor.focus()` 会按当前编辑器状态重画 DOM 选区，NodeSelection 原样保留），
 * 于是方向键、退格该等键仍然作用在该块上。
 *
 * 动作写在 `onMouseDown` 里、不拆成 onMouseDown + onClick —— 与 `node-toolbar.tsx`
 * 文件头该条同源：中间任何一环没接上，现象都是「点了没反应」。
 */

/**
 * 把某个装饰节点设成节点选区。
 *
 * 只在可编辑编辑器里动手：前台该份只读桩只有 `isEditable`，其余方法一概未，
 * 调用会当场抛「is not a function」。
 */
export function selectDecoratorNode(
  editor: LexicalEditor,
  nodeKey: string,
): void {
  if (!editor.isEditable()) return;

  editor.update(
    () => {
      const node = $getNodeByKey(nodeKey);

 // 撤销、内容重载都可能让该块已经不在了 —— 什么都不做即可。
      if (node === null) return;

      const selection = $createNodeSelection();
      selection.add(node.getKey());
      $setSelection(selection);
    },
    { discrete: true },
  );

 /*
     放在 `editor.update()` 之后：`focus()` 会按编辑器当前选区重画 DOM 选区，
    在选区还是旧的该刻叫其，等于先把光标抢回来、再被改掉。

     焦点只是尽力而为：选区已经在上面的 update 里落好了。headless 编辑器把
    `focus()` 实现成直接抛错（其连 `getRootElement()` 都不支持），而此段逻辑在
    「未焦点可给」时照样成立 —— 所以此处只包住 focus 该句，不让环境限制
    连累选中本身。
 */
  try {
    editor.focus();
  } catch {
 // 未根元素（headless / 尚未挂载）时未焦点可给，跳过即可。
  }
}

/**
 * 给渲染件用的 `onMouseDown`。
 *
 * 事件对象只按结构收 `preventDefault` / `stopPropagation` 两个方法，不 import
 * React 的运行时类型 —— 该文件与前台正文同处一条依赖链，多一个真实的 React
 * import 会把纯渲染件该侧也拖进一份运行时依赖（类型是编译期的事，`import type`
 * 不进包）。
 */
export function selectDecoratorOnMouseDown(
  editor: LexicalEditor,
  nodeKey: string,
): (event: Pick<React.MouseEvent<HTMLElement>, "preventDefault" | "stopPropagation">) => void {
  return (event) => {
    event.preventDefault();
 // 不让本次按下被外层（编辑器根元素上的监听）再解释一遍。
    event.stopPropagation();

    selectDecoratorNode(editor, nodeKey);
  };
}
