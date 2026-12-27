/**
 * 链接节点的卡片开关：编辑器写入、存下、读回。
 *
 *   npx tsx scripts/probe-link-card-field.ts
 *
 * 不联网、不碰数据库、不写任何文件，只执行纯函数与一个无头编辑器。
 *
 * 该链路有三处会静默出错：
 *
 *   一、写入遗漏。`applyLink` 造完链接却未写开关，作者关闭的卡片上线后又会回来。
 *   二、序列化丢失。开关放在节点的 NodeState 上（JSON 的 `$` 键），而 `LinkNode.exportJSON`
 *      来自上游，`$` 是否随之输出要看基类如何拼装。读代码判断不了，须真存一遍再解析回来。
 *   三、改地址时改动开关。改已有链接的地址，开关应保持原样：链接是否渲染成卡片是作者当初
 *      的选择，不属于改地址要决定的事。
 *
 * 另有两项兼容判据：缺字段读成开启（旧文档），以及开关不被消毒层丢弃（正文进渲染之前要过
 * `sanitizeSerializedJSON`）。
 */

import { sanitizeSerializedJSON } from "@haklex/rich-headless";
import { createHeadlessEditor } from "@lexical/headless";
import {
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $getState,
  $isElementNode,
  $isTextNode,
  $setSelection,
  type LexicalEditor,
} from "lexical";

import { CONTENT_NODES } from "../src/lib/lexical/config";
import { applyLink } from "../src/lib/lexical/links";
import {
  LINK_CARD_KEY,
  linkCardEnabledOf,
  linkCardState,
} from "../src/lib/lexical/node-shapes";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  OK   ${label}`);
    return;
  }

  fail += 1;
  console.log(`  FAIL ${label}${detail === "" ? "" : `  <- ${detail}`}`);
}

function newEditor(): LexicalEditor {
  return createHeadlessEditor({
    namespace: "probe-link-card-field",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });
}

/** 把一段字放进文档，并把选区落在全段上（`applyLink` 要看选区）。 */
function seed(editor: LexicalEditor, text: string): void {
  editor.update(
    () => {
      const paragraph = $createParagraphNode();
      const node = $createTextNode(text);

      paragraph.append(node);
      $getRoot().append(paragraph);

      const selection = $createRangeSelection();
      selection.anchor.set(node.getKey(), 0, "text");
      selection.focus.set(node.getKey(), text.length, "text");
      $setSelection(selection);
    },
    { discrete: true },
  );
}

/** 文档里的链接节点（序列化后的形状）。 */
function linkOf(editor: LexicalEditor): Record<string, unknown> | null {
  const json = editor.getEditorState().toJSON() as unknown as {
    root: { children: Array<Record<string, unknown>> };
  };

  for (const block of json.root.children) {
    const children = block.children;
    if (!Array.isArray(children)) continue;

    for (const child of children as Array<Record<string, unknown>>) {
      if (child.type === "link" || child.type === "autolink") return child;
    }
  }

  return null;
}

/*
  一、编辑器写入开关。

  开启是默认值，而默认值不落盘（Lexical 的 NodeState 只序列化与默认值不同的项），因此
  「写入成功」不体现在 JSON 里，体现在读回之后仍为开启 —— 该步正是「存一次、读回来」
  会静默丢掉字段的地方。
*/
{
  const editor = newEditor();

  seed(editor, "一段字");
  applyLink(editor, { url: "https://example.com/on", text: "" });

  const link = linkOf(editor);

  ok("造出了链接", link !== null, JSON.stringify(link));
  ok(
    `缺省（表单未给开关）写成开启，落在 ${LINK_CARD_KEY} 上`,
    link !== null && linkCardEnabledOf(link) === true,
    JSON.stringify(link?.$),
  );

  const back = editor.parseEditorState(
    JSON.stringify(editor.getEditorState().toJSON()),
  );

  back.read(() => {
    const block = $getRoot().getChildren()[0];
    const node = block && $isElementNode(block) ? block.getChildren()[0] : null;

    ok(
      "缺省写下的开关存回来仍是开启",
      node !== null && node !== undefined && $getState(node, linkCardState) === true,
    );
  });
}

{
  const editor = newEditor();

  seed(editor, "一段字");
  applyLink(editor, { url: "https://example.com/off", text: "", card: false });

  const link = linkOf(editor);

  ok(
    "表单明确关闭时写成关闭",
    link !== null && linkCardEnabledOf(link) === false,
    JSON.stringify(link?.$),
  );
  ok(
    "关闭会写进序列化结果（非默认值）",
    link !== null &&
      typeof link.$ === "object" &&
      link.$ !== null &&
      (link.$ as Record<string, unknown>)[LINK_CARD_KEY] === false,
    JSON.stringify(link?.$),
  );
}

/* 二、存下来、读回来。 */
{
  const editor = newEditor();

  seed(editor, "一段字");
  applyLink(editor, { url: "https://example.com/off", text: "", card: false });

  const json = JSON.stringify(editor.getEditorState().toJSON());
  const back = editor.parseEditorState(json);

  back.read(() => {
    const paragraph = $getRoot().getChildren()[0];
    const link = paragraph && $isElementNode(paragraph) ? paragraph.getChildren()[0] : null;

    ok(
      "重新解析之后还是关闭",
      link !== null && link !== undefined && $getState(link, linkCardState) === false,
    );
    ok(
      "重新解析之后的文本未变",
      link !== null && link !== undefined && link.getTextContent() === "一段字",
    );
  });
}

/* 三、改地址不动开关。 */
{
  const editor = newEditor();

  seed(editor, "一段字");
  applyLink(editor, { url: "https://example.com/off", text: "", card: false });

  /* 选区落在链接里，模拟「光标在链接内修改该条」。 */
  editor.update(
    () => {
      const paragraph = $getRoot().getChildren()[0];
      const children = paragraph && $isElementNode(paragraph) ? paragraph.getChildren() : [];
      const text = children.find((child) => $isTextNode(child));

      if (text === undefined) return;

      const selection = $createRangeSelection();
      selection.anchor.set(text.getKey(), 0, "text");
      selection.focus.set(text.getKey(), 1, "text");
      $setSelection(selection);
    },
    { discrete: true },
  );

  applyLink(editor, { url: "https://example.com/renamed", text: "" });

  const link = linkOf(editor);

  ok(
    "地址改了",
    link !== null && link.url === "https://example.com/renamed",
    JSON.stringify(link?.url),
  );
  ok(
    "开关保持原样（改地址不改变开关）",
    link !== null && linkCardEnabledOf(link) === false,
    JSON.stringify(link?.$),
  );
}

/* 四、兼容与消毒。 */
{
  ok("缺字段读成开启（旧文档）", linkCardEnabledOf({}) === true);
  ok("`$` 为坏值时按开启处理", linkCardEnabledOf({ $: 42 }) === true);

  const document = JSON.stringify({
    root: {
      children: [
        {
          children: [
            {
              $: { card: false },
              children: [
                {
                  detail: 0,
                  format: 0,
                  mode: "normal",
                  style: "",
                  text: "x",
                  type: "text",
                  version: 1,
                },
              ],
              direction: null,
              format: "",
              indent: 0,
              type: "link",
              url: "https://example.com/x",
              version: 1,
            },
          ],
          direction: null,
          format: "",
          indent: 0,
          textFormat: 0,
          textStyle: "",
          type: "paragraph",
          version: 1,
        },
      ],
      direction: null,
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  });

  const sanitized = sanitizeSerializedJSON(document, { nodes: CONTENT_NODES });
  const link = (
    JSON.parse(sanitized) as {
      root: { children: Array<{ children: Array<Record<string, unknown>> }> };
    }
  ).root.children[0].children[0];

  ok("消毒之后开关还在", linkCardEnabledOf(link) === false, JSON.stringify(link.$));
}

console.log("");
console.log(`${pass} 通过，${fail} 失败`);

if (fail > 0) process.exitCode = 1;
