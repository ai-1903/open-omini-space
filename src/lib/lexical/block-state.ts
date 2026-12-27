import { $dfs } from "@lexical/utils";
import { $getNodeByKey, type LexicalEditor, type LexicalNode } from "lexical";

import {
  BLOCK_TONES,
  isBlockTone,
  setToneOf,
  toneOf,
  type BlockTone,
} from "./nodes/rich-blocks";

/**
 * 提示区、横幅、标签的**语气**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里现在只剩语气一件事了
 * ══════════════════════════════════════════════════════════════════════════
 * 先前它还要管**正文** —— 因为那三个块是 `DecoratorNode`，正文是节点上的一个
 * 字符串字段，光标进不去，只能由外面的输入框写。
 *
 * 现在它们是 `ElementNode`：正文是真的子节点，作者直接在正文里打字、加粗、嵌
 * 公式、嵌别的块。所以「写正文」这件事**从这个世界里消失了** —— 不是被搬家，
 * 是真的不需要了。
 *
 * 于是这个模块只剩两件事：读一块的语气、改一块的语气。而块旁边那个省略号
 * 按钮也只做后面那一件。
 *
 * 📌 语气是节点上的**字段**（`__tone`），不是 NodeState。
 *
 * 「两端分散」那边必须用 `createState`，是因为它挂在**段落**上 —— 而段落是官方
 * 节点、不能继承、工厂又被 Lexical 内部到处调用。这三个块都是我们自己的类，
 * 加个字段就行，没必要绕那一圈。
 */

export { BLOCK_TONES, isBlockTone };
export type { BlockTone };

/** 「可调语气」的那三种。 */
export type BlockState = {
  type: "alert-quote" | "banner" | "tag";
  tone: BlockTone;
};

/**
 * 读一块的语气。
 *
 * ⚠️ 不是那三种节点时返回 `null` —— 调用方靠它区分「这一块不受这个面板管」与
 * 「这一块的语气是 note」。合成一种的话，省略号按钮会浮在所有块上。
 */
export function readBlockState(node: LexicalNode): BlockState | null {
  const tone = toneOf(node);

  if (tone === null) return null;

  return {
    type: node.getType() as BlockState["type"],
    tone,
  };
}

/**
 * 按条件找一块并读出它的语气。
 *
 * ⚠️ 只能在 `editor.read()` / `editor.update()` 里调用。
 *
 * 调用方通常只拿得到一个 nodeKey（工具栏记下的「我正在管哪一块」），而遍历整棵树
 * 是这里唯一能把它换成节点的办法 —— Lexical 没有按 key 取节点之外的公开查找入口，
 * 而那个入口只在编辑器上下文里有效。
 */
export function findBlockState(
  matches: (node: LexicalNode) => boolean,
): BlockState | null {
  for (const { node } of $dfs()) {
    if (!matches(node)) continue;

    return readBlockState(node);
  }

  return null;
}

/**
 * 换一块的语气。
 *
 * ⚠️ 走节点自己的 `setTone`（它内部是 `getWritable()`），不直接改字段。
 *
 * Lexical 里的节点默认是**冻结**的，直接写会静默无效 —— 不报错，只是改了也不
 * 生效。那是这一整套里最难看的一种失败：界面上看起来切换了，读回来还是旧的。
 *
 * ⚠️ 写入**按 nodeKey 定位**，不依赖编辑器选区。
 *
 * 这正是「写入」与「插入」的根本差别：插入要靠选区，所以必须先把焦点要回编辑器；
 * 而写入只要那个节点还在，光标在哪儿都无所谓。省略号面板里那个按钮因此不需要
 * 操心焦点。
 */
export function writeBlockState(
  editor: LexicalEditor,
  key: string,
  tone: BlockTone,
): void {
  editor.update(
    () => {
      const node = $getNodeByKey(key);

      if (node === null) return;

      // 不是那三种时它什么都不做 —— 判据在节点那一侧，这里不必再判一次。
      setToneOf(node, tone);
    },
    { discrete: true },
  );
}

/** 语气块默认的正文。空着的话块上会显示一个占位符，作者不知道该写什么。 */
export const DEFAULT_BLOCK_CONTENT = "";

/** 标签默认的文字。标签是个行内的短标记，空着就等于看不见。 */
export const DEFAULT_TAG_TEXT = "标签";
