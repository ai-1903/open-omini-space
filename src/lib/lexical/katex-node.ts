import { $insertNodeToNearestRoot } from "@lexical/utils";
import {
  $createParagraphNode,
  $getNodeByKey,
  $getRoot,
  $insertNodes,
  $parseSerializedNode,
  type LexicalEditor,
} from "lexical";

/**
 * 公式节点的读写。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它们来自上游，没有访问器
 * ══════════════════════════════════════════════════════════════════════════
 * `katex-inline` 与 `katex-block` 都是 `@haklex/rich-headless` 里
 * `headlessDecorator()` 批量造出来的节点，只有字段、没有 getter/setter。
 *
 * 两个选择：`node.replace(importJSON(...))` 重建一个，或者就地改字段。这里选后者，
 * 理由是**重建会换掉 nodeKey** —— 而正在编辑的那个输入框是靠 key 认「我在改哪一条」
 * 的。每敲一个字换一次 key 的话，输入框会在第一个按键之后就失去目标。
 *
 * ⚠️ 字段名 `__equation` 是**实测**出来的（headless 编辑器里造一个节点、
 * `Object.keys` 打出来），不是照约定推的 —— 下载卡片那边的 `__contentState` 就是
 * 一个推不出来的例子。
 */

/** 两个公式节点的类型名。 */
export const KATEX_TYPES = ["katex-inline", "katex-block"] as const;

export type KatexType = (typeof KATEX_TYPES)[number];

export function isKatexType(type: string): type is KatexType {
  return type === "katex-inline" || type === "katex-block";
}

/**
 * 换一个节点的公式源码。
 *
 * ⚠️ 走 `getWritable()` 而不是直接赋值 —— Lexical 里的节点默认是**冻结**的，
 * 直接写会静默无效：不报错，只是改了也不生效。
 *
 * ⚠️ 写入按 nodeKey 定位，不依赖编辑器选区。这正是「写入」与「插入」的根本差别：
 * 插入要靠选区，所以必须先 `editor.focus()` 把焦点要回去；而写入只要那个节点还在，
 * 光标在哪儿都无所谓 —— 正在编辑的那个输入框抢走了焦点也不影响。
 */
export function setEquation(
  editor: LexicalEditor,
  key: string,
  equation: string,
): void {
  editor.update(
    () => {
      const node = $getNodeByKey(key);

      if (node === null || !isKatexType(node.getType())) return;

      (node.getWritable() as unknown as { __equation: string }).__equation =
        equation;
    },
    { discrete: true },
  );
}

/**
 * 删掉一个公式节点。
 *
 * 作者把公式清空之后，该条公式就不该再留在正文里 —— 一个无内容的公式块既
 * 看不见又占着一行，下一次点进去才会发现其仍在。因此「空」在提交时按删除处理。
 *
 * 删完如果整篇空了，要补一个空段落。
 *
 * Lexical 的 root 不允许为空（`setEditorState` 会抛 "the editor state's root
 * node never becomes empty"）。删掉正文里唯一一个块级公式是完全正常的操作，
 * 不兜住的话下一次 `onChange` 就会炸在编辑器里。判据与 `blocks.ts` 的
 * `removeBlock` 相同，但此处不能直接调用：该函数是「删块」的入口，而行内公式
 * 并不是块。
 */
export function removeKatexNode(editor: LexicalEditor, key: string): void {
  editor.update(
    () => {
      const node = $getNodeByKey(key);

      if (node === null || !isKatexType(node.getType())) return;

      node.remove();

      if ($getRoot().getChildrenSize() === 0) {
        $getRoot().append($createParagraphNode());
      }
    },
    { discrete: true },
  );
}

/**
 * 插一条空公式，并返回它的 nodeKey。
 *
 * ⚠️ 这里是**插进去就完事**，不弹任何表单。
 *
 * 公式是**边写边看**的东西：作者想知道的是「这条式子渲染出来对不对」，而那件事
 * 只有在编辑器里当场看才知道。先弹一个框让他盲填一段 LaTeX、确定之后才看到结果，
 * 等于把「写」与「看」分成两步 —— 而他本来只需要一步。
 *
 * 所以工具栏那两个入口的行为是：插一条**空的**，光标直接进编辑态，旁边浮着实时
 * 预览。作者一边敲一边看，与代码块是同一套手感。
 *
 * @returns 新节点的 key；`null` 表示没插成。
 */
export function insertKatexNode(
  editor: LexicalEditor,
  displayMode: boolean,
): string | null {
  let key: string | null = null;

  editor.update(
    () => {
      const node = $parseSerializedNode({
        type: displayMode ? "katex-block" : "katex-inline",
        version: 1,
        equation: "",
      } as never);

      /*
        ⚠️ 行内与块级走两条插入路径。

        `$insertNodes` 是「插在选区处」，对行内是对的；块级那个这么插等于把公式
        塞进段落里，会被丢掉。这条与 `blocks.ts` 里那个 `insertNode` 是同一条判据。
      */
      if (node.isInline()) $insertNodes([node]);
      else $insertNodeToNearestRoot(node);

      key = node.getKey();
    },
    { discrete: true },
  );

  return key;
}
