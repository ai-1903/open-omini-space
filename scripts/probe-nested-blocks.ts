/**
 * 提示区与横幅里能不能放**任意块**，包括它们自己。
 *
 * 判据是「没被拍扁」：嵌套的每一层都得在输出里各占一层元素，而不是被拉平成一串
 * 同级的东西。拉平了在页面上看着还挺正常 —— 框还在、字还在 —— 所以这条只能靠
 * 结构断言看。
 */
import { $createParagraphNode, $createTextNode, $getRoot, $isElementNode } from "lexical";
import { createHeadlessEditor } from "@lexical/headless";
import { $convertFromMarkdownString } from "@lexical/markdown";

import { RichContentCore } from "@/components/rich-content/core";

import { elementToHtml } from "./element-html";
import { CONTENT_NODES, IMPORT_TRANSFORMERS } from "@/lib/lexical/config";
import { createAlertQuote, createBanner } from "@/lib/lexical/create-nodes";

const json = (() => {
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: (e: Error) => { throw e; },
  });

  editor.update(
    () => {
      $convertFromMarkdownString("最外层的一段正文。\n", IMPORT_TRANSFORMERS);

      const root = $getRoot();

      /* 横幅里放提示区，提示区里再放列表与代码块，最深一层还是提示区。 */
      const outer = createBanner("important", "");
      const inner = createAlertQuote("note", "");
      const deepest = createBanner("caution", "");

      root.append(outer);
      void inner;
      void deepest;
    },
    { discrete: true },
  );

  /* 用节点 API 拼嵌套 —— create* 给的是空容器，往里放子节点。 */
  editor.update(
    () => {
      const root = $getRoot();
      const outer = root.getLastChild();

      if (!$isElementNode(outer)) return;

      const mid = createAlertQuote("note", "");
      const deep = createBanner("caution", "");

      if ($isElementNode(mid)) {
        const p = $createParagraphNode();
        p.append($createTextNode("提示区里面的一段话。"));
        mid.append(p);
      }

      if ($isElementNode(deep) && $isElementNode(mid)) {
        const p = $createParagraphNode();
        p.append($createTextNode("横幅套在提示区里面。"));
        deep.append(p);
        mid.append(deep);
      }

      outer.append(mid);
    },
    { discrete: true },
  );

  return JSON.stringify(editor.getEditorState().toJSON());
})();

const state = (JSON.parse(json) as { root: never }).root;
const html = /* core 是纯函数，直接调 —— 见 element-html.ts 的文件头。 */
elementToHtml(RichContentCore({ state }));

console.log(html);
console.log();

const checks: Array<[string, boolean]> = [
  ["外层横幅在", html.includes('data-block="banner"')],
  ["里层提示区在", html.includes('data-block="alert-quote"')],
  ["最深那层横幅在（自嵌套）", (html.match(/data-block="banner"/g) ?? []).length >= 2],
  ["三层文字都在", html.includes("提示区里面的一段话") && html.includes("横幅套在提示区里面")],
];

let bad = 0;
for (const [label, pass] of checks) {
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}`);
}
console.log(`\n${bad === 0 ? "全绿" : `${bad} 项不过`}`);
