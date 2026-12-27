/**
 * 孤行地址在前台变成链接卡片：变换、节点、位置。
 *
 *   npx tsx scripts/probe-auto-link-card.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这条链路需要一个探针
 * ══════════════════════════════════════════════════════════════════════════
 * 「孤行地址变卡片」这件事在这个项目里**失败过两次**，而两次的症状一模一样：
 *
 *   卡片不出现。控制台干净。别的功能都正常。
 *
 * 第一次是扫 DOM 之后把卡片追加到正文末尾（位置错了，而且会被 Lexical 清掉），
 * 第二次是改成 portal 插进 Lexical 管的子树里（换了个插法，没有换层，同样被清掉）。
 * 两次都不是读代码能看出来的 —— 静态地看，那两版都「逻辑通顺」。
 *
 * 所以这里用无头编辑器真跑一遍那个变换，把「段落有没有被换掉」「换出来的节点对
 * 不对」「位置还在不在原处」逐条钉住。
 *
 * 📌 探针不渲染 React（那要一个浏览器）。它验的是**变换与节点**这一段 ——
 * 也就是失败的两次都出问题的那一段。渲染件那一侧由类型与构建保证。
 */

import { createHeadlessEditor } from "@lexical/headless";
import { $getRoot, type LexicalNode } from "lexical";

import { registerAutoLinkCard } from "../src/components/editor/plugins/auto-link-card";
import { CONTENT_NODES } from "../src/lib/lexical/config";
import { $isAutoLinkCardNode } from "../src/lib/lexical/nodes/auto-link-card";
import { hastTextOf, linkCardUrlFor, standaloneUrl } from "../src/lib/link-card";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
    return;
  }

  fail += 1;
  console.log(`  ✗ ${label}${detail === "" ? "" : `  ← ${detail}`}`);
}

/** 一份只有段落与文字的文档。 */
function docWith(blocks: readonly string[]): string {
  return JSON.stringify({
    root: {
      children: blocks.map((text) => ({
        children: [
          { detail: 0, format: 0, mode: "normal", style: "", text, type: "text", version: 1 },
        ],
        direction: null,
        format: "",
        indent: 0,
        textFormat: 0,
        textStyle: "",
        type: "paragraph",
        version: 1,
      })),
      direction: null,
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  });
}

const editor = createHeadlessEditor({
  namespace: "probe-auto-link-card",
  nodes: CONTENT_NODES,
  onError: (error: Error) => {
    throw error;
  },
});

registerAutoLinkCard(editor);

const shapeOf = (node: LexicalNode) =>
  $isAutoLinkCardNode(node) ? `auto-link-card(${node.getTextContent()})` : node.getType();

/* -------------------------------------------------------------------------- */
/* 判据本身                                                                    */
/* -------------------------------------------------------------------------- */
{
  ok("孤零零一个地址：认出来", standaloneUrl("https://example.com") === "https://example.com");
  ok("地址带尖括号（Markdown 的写法）：认出来", standaloneUrl("<https://example.com>") === "https://example.com");
  ok("行尾句号剥掉", standaloneUrl("https://example.com/a.") === "https://example.com/a");
  ok("句子里含地址：不认", standaloneUrl("见 https://example.com 那里") === null);
  ok("两个地址：不认", standaloneUrl("https://a.com https://b.com") === null);
  /*
    ⚠️ `standaloneUrl` **只管形状**，不管能不能抓。

    内网地址对它来说就是一个形状合法的地址 —— 拦它们是 `isFetchableTarget()`
    的活，而那一条在**变换**里（下面有一组专门钉它）。先前这条断言把两件事混在
    一起期待，于是它红的时候看起来像判据坏了，而实际是断言写错了。
  */
  ok("内网地址在形状上仍然是一个地址（拦它的是另一条）", standaloneUrl("http://127.0.0.1/x") === "http://127.0.0.1/x");
  ok("空串：不认", standaloneUrl("") === null);
}

/* -------------------------------------------------------------------------- */
/* Markdown 那一侧：hast 节点摊成文字                                           */
/* -------------------------------------------------------------------------- */
{
  /*
    react-markdown 给的是 hast 节点树，而「整段是不是只有一个地址」要先把文字摊
    出来。两种形状都要认：

      <p>https://x</p>                  → children 里是一个 text
      <p><a href="…">https://x</a></p>  → children 里是一个 element

    摊不出来就会漏掉第二种，而 Markdown 里作者写地址时**两种都会出现**（写了
    尖括号/自动链接的会变成 a，纯文本的不会）。
  */
  const text = (value: string) => ({ type: "text", value });
  const element = (children: readonly unknown[]) => ({
    type: "element",
    tagName: "a",
    children,
  });

  ok(
    "纯文本的段落：摊得出文字",
    hastTextOf({ children: [text("https://example.com")] }) === "https://example.com",
  );
  ok(
    "自动链接（a 包着）的段落：一样摊得出",
    hastTextOf({ children: [element([text("https://example.com")])] }) === "https://example.com",
  );
  ok(
    "软换行：换行符留在文字里，于是整段**不是**一个地址（与 Lexical 那边同一个结论）",
    linkCardUrlFor(hastTextOf({ children: [text("一些文字\nhttps://example.com")] })) === null,
  );
  ok(
    "认得出一个自成一行的地址",
    linkCardUrlFor(hastTextOf({ children: [text("https://example.com")] })) === "https://example.com",
  );
  ok("没有 children 时不崩", hastTextOf({}) === "" && hastTextOf(undefined) === "");
  ok(
    "非地址的段落不会变成卡片",
    linkCardUrlFor(hastTextOf({ children: [text("普通的一句话")] })) === null,
  );
}

/* -------------------------------------------------------------------------- */
/* 变换：换掉、换对、位置不变                                                   */
/* -------------------------------------------------------------------------- */
{
  editor.setEditorState(
    editor.parseEditorState(
      docWith([
        "前面那一段话。",
        "https://example.com/some/page",
        "后面那一段话。",
      ]),
    ),
  );

  const shape = editor.getEditorState().read(() =>
    $getRoot().getChildren().map(shapeOf),
  );

  ok(
    "孤行地址那一段变成了卡片",
    shape[1] === "auto-link-card(https://example.com/some/page)",
    shape.join(" | "),
  );
  ok("前后两段原文没动", shape[0] === "paragraph" && shape[2] === "paragraph", shape.join(" | "));
  ok(
    "⚠️ 位置就在原处 —— 不是被挪到正文末尾",
    shape.length === 3 && shape[0] === "paragraph",
    shape.join(" | "),
  );
  ok(
    "根上一共还是三个孩子（没有在旁边多出什么）",
    shape.length === 3,
    String(shape.length),
  );
}

/* -------------------------------------------------------------------------- */
/* 不该换的不要换                                                              */
/* -------------------------------------------------------------------------- */
{
  editor.setEditorState(
    editor.parseEditorState(
      docWith([
        "见 https://example.com 那里",
        "https://a.com https://b.com",
        "http://192.168.1.1/admin",
        "普通的一句话。",
      ]),
    ),
  );

  const shape = editor.getEditorState().read(() =>
    $getRoot().getChildren().map(shapeOf),
  );

  ok(
    "含地址的句子、两个地址、内网地址、普通句子 —— 四种都不换",
    shape.every((kind) => kind === "paragraph"),
    shape.join(" | "),
  );
}

/* -------------------------------------------------------------------------- */
/* 换完之后不再被换第二次（防环）                                               */
/* -------------------------------------------------------------------------- */
{
  editor.setEditorState(
    editor.parseEditorState(docWith(["https://example.com"])),
  );

  const first = editor.getEditorState().read(() =>
    $getRoot().getChildren().map(shapeOf),
  );

  // 再推一次状态，让变换有机会再跑一遍
  editor.setEditorState(
    editor.parseEditorState(
      JSON.stringify(editor.getEditorState().toJSON()),
    ),
  );

  const second = editor.getEditorState().read(() =>
    $getRoot().getChildren().map(shapeOf),
  );

  ok("换出来的节点不会再被换一次", second[0] === first[0], second.join(" | "));
}

/* -------------------------------------------------------------------------- */
/* 段落里还有别的东西时不动                                                     */
/* -------------------------------------------------------------------------- */
{
  const editor2 = createHeadlessEditor({
    namespace: "probe-auto-link-card-mixed",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  registerAutoLinkCard(editor2);

  /*
    ⚠️ 关键：这两行要在**同一个段落**里，中间是软换行。

    写成 `docWith([..., ...])` 会得到**两个**段落 —— 那测的是「第一段是不是孤行
    地址」，而答案是「是」，于是它合理地变成了卡片。先前那条断言就是这么写错的：
    它测的东西与它说的不是一回事。
  */
  editor2.setEditorState(
    editor2.parseEditorState(
      docWith(["https://example.com\n后面还跟着一句话"]),
    ),
  );
  const shape = editor2.getEditorState().read(() =>
    $getRoot().getChildren().map(shapeOf),
  );

  ok(
    "同一段里地址后面还跟着句子时不变（Markdown 的软换行就是这个形状）",
    shape.every((kind) => kind === "paragraph"),
    shape.join(" | "),
  );
}

console.log("");

if (fail > 0) {
  console.log(`失败 ${fail}，通过 ${pass}`);
  process.exit(1);
}

console.log(`全部通过（${pass} 条）`);
