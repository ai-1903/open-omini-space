/**
 * 文字颜色与荧光笔能不能活到前台，以及荧光笔那五档在不在 CSS 里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这两件事要一起守
 * ══════════════════════════════════════════════════════════════════════════
 * 「能活到前台」这一条是**换渲染路之后才成立**的：投影成 Markdown 那条路会把行内
 * 样式整个丢掉（实测过），所以颜色功能此前做不了。
 *
 * 而「变量在不在」是另一半，且它**坏起来完全没有声音**：2026-09-19 之前，浅色模式下
 * 的十二个 `--hl-*` 写在了另一个 `:root { }` 里，而那个正好嵌在已有的 `:root` 内部。
 * CSS 嵌套把它展平成 `:root :root`，那个选择器匹配不到任何元素（`html` 不是自己的
 * 后代）—— 于是浅色下荧光笔完全不显示，不报错、不警告、构建照过。
 *
 * ⚠️ 判据只能是「**令牌出现在正确的块里**」，不能是「文件里有没有这个词」——
 * 后者在 `:root :root` 那种写法下照样成立，正是这个 bug 溜过去的原因。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createHeadlessEditor } from "@lexical/headless";
import { $convertFromMarkdownString } from "@lexical/markdown";
import { $patchStyleText } from "@lexical/selection";
import {
  $createRangeSelection,
  $getRoot,
  $isElementNode,
  $isTextNode,
  $setSelection,
} from "lexical";

import { RichContentCore } from "@/components/rich-content/core";
import { CONTENT_NODES, IMPORT_TRANSFORMERS } from "@/lib/lexical/config";

import { elementToHtml } from "./element-html";

let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

/* -------------------------------------------------------------------------- */
/* 一、五档底色必须定义在浅色与深色两个块里                                     */
/* -------------------------------------------------------------------------- */

/** 荧光笔的五档。名字要与 `globals.css` 里的一致。 */
const HIGHLIGHT_TOKENS = ["--hl-wheat", "--hl-sky", "--hl-lilac", "--hl-mint", "--hl-coral"];

const cssPath = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "app", "globals.css");
const rawCss = readFileSync(cssPath, "utf8");

/**
 * 某个选择器块里**直属**的声明（不含嵌在它内部的子规则里的那些）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么必须是「直属」，而不是「这个块的花括号之间」
 * ══════════════════════════════════════════════════════════════════════════
 * 先前那个 bug 的形状是：
 *
 *     :root {
 *         ...
 *         :root {                     ← 又开了一个
 *             --hl-red: …;
 *         }
 *         ...
 *     }
 *
 * 而 CSS 嵌套会把它展平成 `:root :root`，那个选择器**匹配不到任何元素**
 * （`html` 不是自己的后代）。于是浅色下荧光笔完全不显示。
 *
 * 如果判据写成「`:root` 的花括号之间的那段文本里有没有 `--hl-red`」，上面那种写法
 * **照样通过** —— 变量就在那段文本里。所以判据必须是「它是 :root 的直属声明」。
 * 下面那个自检就是钉住这一点的。
 */
function directBodyOf(source: string, selector: string): string | null {
  const at = source.search(new RegExp(`${selector.replace(".", "\\.")}\\s*\\{`));

  if (at < 0) return null;

  const open = source.indexOf("{", at);
  let depth = 0;
  let body = "";

  for (let i = open; i < source.length; i += 1) {
    const char = source[i];

    if (char === "{") {
      depth += 1;
      continue;
    }

    if (char === "}") {
      depth -= 1;
      if (depth === 0) return body;
      continue;
    }

    /* depth 为 1 才是这个块的直属内容；更深说明落进了子规则。 */
    if (depth === 1) body += char;
  }

  return null;
}

/*
  ⚠️ **先证明这个判据会失败。** 一个抓不出已知 bug 的探针等于没写 ——
  这一条拿上面那个真实形状喂进去，必须报「不在直属层」。
*/
const NESTED_FIXTURE = ":root{\n  color: red;\n  :root{\n    --hl-wheat: x;\n  }\n}\n";
check(
  "自检：嵌套 :root 里的令牌不算数",
  !(directBodyOf(NESTED_FIXTURE, ":root") ?? "").includes("--hl-wheat"),
);

const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");
const light = directBodyOf(css, ":root");
const dark = directBodyOf(css, ".dark");

check("globals.css 里有顶层的 :root", light !== null);
check("globals.css 里有顶层的 .dark", dark !== null);

for (const token of HIGHLIGHT_TOKENS) {
  check(`浅色定义了 ${token}`, (light ?? "").includes(`${token}:`));
  check(`深色定义了 ${token}`, (dark ?? "").includes(`${token}:`));
}

/*
  ⚠️ 再守一条：浅色那五个的透明度是 24%，深色是 48%。
  这两个数是站主定的，而它们就写在 `color-mix(… NN%, transparent)` 里 ——
  复制一行改名字时很容易忘了改。
*/
check("浅色是 24%", (light ?? "").includes("24%, transparent"));
check("深色是 48%", (dark ?? "").includes("48%, transparent"));

/* -------------------------------------------------------------------------- */
/* 二、上色之后能不能活到前台                                                   */
/* -------------------------------------------------------------------------- */

const editor = createHeadlessEditor({
  nodes: CONTENT_NODES,
  onError: (error: Error) => {
    throw error;
  },
});

editor.update(
  () => {
    $convertFromMarkdownString("这一段里有两个词要上色。\n", IMPORT_TRANSFORMERS);

    const paragraph = $getRoot().getFirstChild();
    const first = $isElementNode(paragraph) ? paragraph.getFirstChild() : null;
    if (first === null || !$isTextNode(first)) return;

    /* 前四个字上文字颜色。 */
    const a = $createRangeSelection();
    a.anchor.set(first.getKey(), 0, "text");
    a.focus.set(first.getKey(), 4, "text");
    $setSelection(a);
    $patchStyleText(a, { color: "var(--palette-red)" });
  },
  { discrete: true },
);

/*
  ⚠️ 荧光笔**另起一次 update**。

  `$patchStyleText` 会把文本节点切开（前四个字、其余），所以第一次调用之后原来那个
  key 指向的节点已经变了，拿着旧 key 与旧偏移量再选一次会抛
  （症状是 `$caretRangeFromSelection` 栈顶，看不出与上一次调用有关）。
*/
editor.update(
  () => {
    const paragraph = $getRoot().getFirstChild();
    if (!$isElementNode(paragraph)) return;

    const last = paragraph.getLastChild();
    if (last === null || !$isTextNode(last) || last.getTextContent().length < 2) return;

    const b = $createRangeSelection();
    b.anchor.set(last.getKey(), 0, "text");
    b.focus.set(last.getKey(), 2, "text");
    $setSelection(b);
    $patchStyleText(b, { "background-color": "var(--hl-wheat)" });
  },
  { discrete: true },
);

const state = (JSON.parse(JSON.stringify(editor.getEditorState().toJSON())) as { root: never }).root;
const html = /* core 是纯函数，直接调 —— 见 element-html.ts 的文件头。 */
  elementToHtml(RichContentCore({ state }));

check("文字颜色活到前台", html.includes("var(--palette-red)"));
check("荧光笔底色活到前台", html.includes("var(--hl-wheat)"));
check("正文其余部分还在", html.includes("这一段里"));

console.log(`\n${bad === 0 ? "全绿" : `${bad} 项不过`}\n`);

if (bad > 0) {
  console.log(html);
  process.exitCode = 1;
}
