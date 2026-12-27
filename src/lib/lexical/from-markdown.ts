import { createHeadlessEditor } from "@lexical/headless";
import { $generateNodesFromMarkdownString } from "@lexical/markdown";
import { $getRoot, type LexicalNode } from "lexical";

import { CONTENT_NODES, IMPORT_TRANSFORMERS } from "./config";

/**
 * Markdown → Lexical state。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它补的是「投影」缺的那半边
 * ══════════════════════════════════════════════════════════════════════════
 * `project.ts` 把存下来的 Lexical 状态投成 Markdown 与纯文本 —— 那是**输出**。
 * 这一支反过来，把一份 Markdown 变成可以存进库的 Lexical 状态。
 *
 * ⚠️ 它**不是**渲染路径的一部分，也不该被任何请求路径调用。目前唯一的调用方是
 * 开发种子（`db/seed.ts` 里那篇样例文章）：那篇东西的**源码**写成 Markdown 最好读
 * （它本来就是给站主当README看的），而它**存进去的必须是真的富文本** ——
 * 否则一个全新安装的站点会带着一篇「格式是 markdown 的旧文档」出厂，而那正是
 * 这一整轮在收掉的东西。
 *
 * ── 它和 `project.ts` 的往返是**有损**的 ─────────────────────────────────
 * `project.ts` 的文件头写着「反向不成立：Markdown 表达不了 Lexical 的全部节点」。
 * 所以这一支只负责「把一段 Markdown 忠实搬进来」，不承诺「搬出去再搬回来一样」——
 * 提示区、剧透、公式这些 Markdown 里没有语法的东西，在库里只能由编辑器插入。
 *
 * ── 为什么用 `$generateNodesFromMarkdownString` ──────────────────────────
 * 与编辑器里那条粘贴路径（`rich-text-editor.tsx` 的 `MarkdownPastePlugin`）
 * 用的是同一个函数、同一份 `IMPORT_TRANSFORMERS`。换成 `$convertFromMarkdownString`
 * 在空文档上结果一样，但两个入口用两个函数的话，「哪些 Markdown 语法认得出」这件事
 * 就会有两份实现 —— 而它们在**大部分输入上结果相同**，只在边角上分岔。
 */

/**
 * 把一份 Markdown 变成 `content` 那一列该存的东西（序列化后的字符串）。
 *
 * ⚠️ `onError` 直接抛。这一支只被种子用，而种子跑在部署流程里 —— 一份「默默地少了
 * 几段」的样例文章比一次显式的失败难查得多（它在页面上看起来完全正常）。
 *
 * ── `extend` 补的是 Markdown 那一半表达不了的东西 ───────────────────────
 * 样例文章里最该被看到的，恰恰是**编辑器比 Markdown 多出来的那几种块**（提示区、
 * 横幅、标签、剧透、下载卡片、链接卡片、对话）。它们没有 Markdown 语法，只能按节点
 * 造 —— 而造它们要在**活动的编辑器**里（`create-nodes.ts` 走 `$parseSerializedNode`，
 * 那要一个当前的编辑器实例）。
 *
 * 所以这个回调在 `editor.update()` **里面**执行，返回值追加在正文之后。放在外面调用
 * 会抛「没有活动的编辑器」，而那个错误的措辞指向的是一件与这里无关的事。
 *
 * ⚠️ 回调里造的节点要自己收进段落之类能承载它的容器 —— 顶层只接受块级节点，
 * 行内节点（标签、行内公式）直接 append 到根上会被 Lexical 拒。
 */
export function markdownToLexicalState(
  markdown: string,
  extend?: () => LexicalNode[],
): string {
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: (error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      const root = $getRoot();

      /*
        ⚠️ 先清空。headless editor 起来时根下有一个空段落，而
        `$generateNodesFromMarkdownString` 是**追加**语义 —— 不清的话正文前面会
        多出一个空段，而它在编辑器里看不出来（就是光标所在的那一行）。
      */
      root.clear();
      root.append(...$generateNodesFromMarkdownString(markdown, IMPORT_TRANSFORMERS));

      if (extend) root.append(...extend());
    },
    // 立刻提交：headless 里没有帧循环，不写这一句拿到的是**更新前**的状态。
    { discrete: true },
  );

  return JSON.stringify(editor.getEditorState().toJSON());
}
