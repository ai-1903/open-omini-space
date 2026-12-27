/**
 * 列表的 Tab 缩进：**连按一直往下，包括空列表的第一项。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它守的是哪条要求
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-19 明确：**列表空着的时候就要能直接 Tab 到二级、三级。**
 *
 * 这件事换过两版判据、两版都堵（见 `plugins/list-tab.tsx` 里那段），而且堵的方式
 * 都很安静 —— 按 Tab 没反应，看起来与「这个插件没装」一模一样。所以拿树形直接量。
 *
 * 下面量的是 `setIndent` 本身（与插件调的是同一个方法），三种列表各来一遍：
 * 无序、有序、待办。
 */
import { createHeadlessEditor } from "@lexical/headless";
import { $isListItemNode, $isListNode } from "@lexical/list";
import { $convertFromMarkdownString } from "@lexical/markdown";
import { $getRoot, $isElementNode, type LexicalNode } from "lexical";

import { CONTENT_NODES, IMPORT_TRANSFORMERS } from "@/lib/lexical/config";

let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

/** 一份干净的编辑器，正文是给定的 Markdown。 */
function editorOf(markdown: string) {
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  editor.update(() => $convertFromMarkdownString(markdown, IMPORT_TRANSFORMERS), { discrete: true });

  return editor;
}

/**
 * 找正文里**最深**的那个列表项。
 *
 * ⚠️ 取最深，不是 DFS 里第一个遇到的。缩进之后那一项会变成两层 `li`：外层是
 * `$handleIndent` 复制出来的壳、里面挂一张嵌套列表，原件被搬进那张列表里。
 * 按 DFS 取第一个会取到**外壳**，而外壳自己带着嵌套列表，`$handleIndent` 对它
 * 直接 return —— 于是表现为「再按没反应」，量出来的是假的堵。
 *
 * 编辑器里光标在原件内部，`$findMatchingParent` 取的是**最近的那个祖先**，
 * 也就是里面那个。探针要模拟的是那个。
 */
function deepestItem(editor: ReturnType<typeof editorOf>): LexicalNode | null {
  return editor.getEditorState().read(() => {
    let found: LexicalNode | null = null;
    let foundDepth = -1;

    const walk = (node: LexicalNode, depth: number) => {
      if ($isListItemNode(node) && depth > foundDepth) {
        found = node;
        foundDepth = depth;
      }

      if ($isElementNode(node)) for (const child of node.getChildren()) walk(child, depth + 1);
    };

    walk($getRoot(), 0);

    return found;
  }) as LexicalNode | null;
}

/** 与插件同一条动作：`setIndent(getIndent() + 1)`。 */
function indentOnce(editor: ReturnType<typeof editorOf>, item: LexicalNode) {
  editor.update(() => {
    if ($isListItemNode(item)) item.setIndent(item.getIndent() + 1);
  }, { discrete: true });
}

function depthOf(editor: ReturnType<typeof editorOf>) {
  return editor.getEditorState().read(() => {
    const item = deepestItem(editor);
    return $isListItemNode(item) ? item.getIndent() : -1;
  });
}

/** ⚠️ 整段必须在 `read()` 里跑 —— 节点方法出了那个回调就没有活动状态可用。 */
function shape(editor: ReturnType<typeof editorOf>): string {
  return editor.getEditorState().read(() => {
    const lines: string[] = [];

    const walk = (node: LexicalNode, depth: number) => {
      if ($isListNode(node)) lines.push(`${"  ".repeat(depth)}list(${node.getListType()})`);
      else if ($isListItemNode(node)) {
        lines.push(`${"  ".repeat(depth)}li "${node.getTextContent()}" indent=${node.getIndent()}`);
      }

      if ($isElementNode(node)) for (const child of node.getChildren()) walk(child, depth + 1);
    };

    walk($getRoot(), 0);

    return lines.join("\n");
  });
}

/* -------------------------------------------------------------------------- */
/* 一、空列表的第一项：连按五次                                                 */
/* -------------------------------------------------------------------------- */

console.log("\n空的无序列表，同一项连按五次 Tab：");

const empty = editorOf("- \n");
const emptyDepths: number[] = [];

for (let i = 0; i < 5; i += 1) {
  const item = deepestItem(empty);
  if (item !== null) indentOnce(empty, item);
  emptyDepths.push(depthOf(empty));
}

console.log("  " + emptyDepths.join(" -> "));
check(
  "空列表的第一项能一路往下（0 -> 5）",
  emptyDepths.join(",") === "1,2,3,4,5",
  emptyDepths.join(","),
);

console.log("\n空列表连按五次之后的树形：");
console.log(
  shape(empty)
    .split("\n")
    .map((line) => "  " + line)
    .join("\n"),
);

/* -------------------------------------------------------------------------- */
/* 二、三种列表各来一遍                                                        */
/* -------------------------------------------------------------------------- */

const KINDS: Array<[string, string]> = [
  ["无序列表", "- 甲\n- 乙\n- 丙\n"],
  ["有序列表", "1. 甲\n2. 乙\n3. 丙\n"],
  ["待办列表", "- [ ] 甲\n- [ ] 乙\n- [ ] 丙\n"],
];

for (const [label, markdown] of KINDS) {
  const editor = editorOf(markdown);
  const depths: number[] = [depthOf(editor)];

  /* 每次都重新取最深项 —— 缩进会换节点，抓住旧的那一个会一直在壳上打转。 */
  for (let i = 0; i < 5; i += 1) {
    const item = deepestItem(editor);
    if (item !== null) indentOnce(editor, item);
    depths.push(depthOf(editor));
  }

  check(
    `${label}：第一项连按五次逐级递增（0 -> 5）`,
    depths.join(",") === "0,1,2,3,4,5",
    depths.join(" -> "),
  );
}

/* -------------------------------------------------------------------------- */
/* 三、第一项（不是最深项）也要能进去                                          */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 这一条与上面那条不是一回事。上面量的是「最深的那一项能不能继续往下」，
  这里量的是**最外层的第一项** —— 它前面没有兄弟，两版被否掉的判据都是在这一条上
  翻的车，而它的症状是「Tab 按下去毫无反应」。
*/
console.log("");
for (const [label, markdown] of KINDS) {
  const editor = editorOf(markdown);
  const first = editor.getEditorState().read(() => {
    let found: LexicalNode | null = null;
    const walk = (node: LexicalNode) => {
      if (found === null && $isListItemNode(node)) found = node;
      if (found === null && $isElementNode(node)) for (const c of node.getChildren()) walk(c);
    };
    walk($getRoot());
    return found;
  }) as LexicalNode | null;

  const before = editor.getEditorState().read(() => ($isListItemNode(first) ? first.getIndent() : -1));
  if (first !== null) indentOnce(editor, first);
  const after = editor.getEditorState().read(() => ($isListItemNode(first) ? first.getIndent() : -1));

  check(`${label}：第一项能缩进一级`, before === 0 && after === 1, `${before} -> ${after}`);
}

console.log(`\n${bad} 项不过\n`);

if (bad > 0) process.exitCode = 1;
