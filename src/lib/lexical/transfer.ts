import { $convertToMarkdownString, $generateNodesFromMarkdownString } from "@lexical/markdown";
import { $getRoot, type LexicalEditor } from "lexical";

import { EXPORT_TRANSFORMERS, IMPORT_TRANSFORMERS } from "./config";

/**
 * Markdown 文件的导入与导出。
 *
 * ⚠️ 这里**故意接收 `editor` 实例，而不是用 `useLexicalComposerContext`**。
 *
 * 这两个动作的按钮要放在编辑器**外面**（标题行上面那一栏），而那个位置的组件
 * 不在 `LexicalComposer` 里 —— 用 context 写的话，按钮只能长在编辑器内部，
 * 与它要待的位置矛盾。把 editor 当参数传，位置就不再是约束。
 *
 * ── 两个方向的保真度不一样 ──────────────────────────────────────────────
 * **导出是有损的。** Markdown 表达不了 Lexical 的全部节点：公式、剧透、图库
 * 这些在导出时会退化成文本写法甚至消失，再导入回来就不是原来的节点了。这不是
 * bug，是两种格式表达力的差距 —— 所以导出的提示写的是「导出为 Markdown」，
 * 不是「保存」。导出的文件适合带走与归档，不适合当作唯一存档。
 *
 * **导入只能认出 Markdown 里有的东西。** 扩展节点没有 Markdown 语法，粘贴与
 * 导入都造不出它们，只能由工具栏插入。
 */

/**
 * 读一个 `.md` 文件并**替换**当前正文。
 *
 * ⚠️ 整篇替换，不是插入 —— 与粘贴相反。用 `$generateNodesFromMarkdownString`
 * 生成节点后清空根再追加：`$convertFromMarkdownString` 对已有内容的行为依赖
 * 实现细节，而「导入一份文件」的语义只有一个，写明更好。
 */
export function importMarkdownFile(editor: LexicalEditor): void {
  const input = document.createElement("input");

  input.type = "file";
  input.accept = ".md,.markdown,.txt,text/markdown,text/plain";

  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;

    const text = await file.text();

    editor.update(
      () => {
        const root = $getRoot();
        const nodes = $generateNodesFromMarkdownString(
          text,
          IMPORT_TRANSFORMERS,
        );

        root.clear();
        root.append(...nodes);
      },
      { discrete: true },
    );
  };

  input.click();
}

/** 把当前正文投影成 Markdown 并下载。 */
export function exportMarkdownFile(editor: LexicalEditor, fileName: string): void {
  const markdown = editor
    .getEditorState()
    .read(() => $convertToMarkdownString(EXPORT_TRANSFORMERS));

  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = fileName;
  anchor.click();

  // 立刻回收，别把整份正文一直挂在内存里。
  URL.revokeObjectURL(url);
}
