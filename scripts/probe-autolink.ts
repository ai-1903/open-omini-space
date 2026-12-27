/**
 * 地址自动识别认哪些写法。
 *
 *   npx tsx scripts/probe-autolink.ts
 *
 * 站主报过「敲出来的地址不变链接」。匹配器读起来是对的，而读代码判断不了 Lexical
 * 的节点变换会不会真的把匹配换成链接 —— 要真跑一遍才知道。
 *
 * 探针走 `registerAutoLink` 本身，与编辑器里跑的是同一条注册路径，不是把匹配器单独
 * 拿出来测 —— 后者测不到变换有没有生效。
 *
 * 输入的是纯文本段落。粘贴一个地址走同一条路：Lexical 的节点变换按 `TextNode` 注册，
 * 粘贴同样会改动文本节点。
 */

import { createHeadlessEditor } from "@lexical/headless";
import { registerAutoLink } from "@lexical/link";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";

import { MATCHERS, SEPARATOR } from "../src/components/editor/plugins/auto-link";
import { CONTENT_NODES } from "../src/lib/lexical/config";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  OK   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}${detail ? `  <- ${detail}` : ""}`);
  }
}

/** 把一段文本放进段落，跑完变换之后返回编辑器状态的 JSON。 */
function linkify(text: string): string {
  const editor = createHeadlessEditor({
    namespace: "probe-autolink",
    nodes: [...CONTENT_NODES],
    onError: (error: Error) => {
      throw error;
    },
  });

  /* 分隔符取自插件本身，与编辑器里跑的是同一份 —— 探针不能自带一份。 */
  registerAutoLink(editor, {
    matchers: [...MATCHERS],
    changeHandlers: [],
    excludeParents: [],
    separatorRegex: SEPARATOR,
  });

  editor.update(
    () => {
      const paragraph = $createParagraphNode();

      paragraph.append($createTextNode(text));
      $getRoot().append(paragraph);
    },
    { discrete: true },
  );

  return JSON.stringify(editor.getEditorState().toJSON());
}

const hasLink = (json: string) => json.includes('"type":"autolink"');

console.log("地址识别");
ok("整行就是一个地址", hasLink(linkify("https://example.com")));
ok(
  "夹在句子中间也认",
  hasLink(linkify("见 https://example.com 正文继续")),
  "作者多数写法是这一种",
);
ok("www 开头补上协议", hasLink(linkify("www.example.com")));
ok("邮箱同样认", hasLink(linkify("me@example.com")));

console.log("句末标点");
ok(
  "句末句号不并进地址",
  linkify("见 https://example.com. 完").includes('"url":"https://example.com"'),
  "并进去之后地址打不开，而作者看不出区别",
);

console.log("已知边界");
ok(
  "裸域名不认（有意）",
  !hasLink(linkify("example.com")),
  "没有协议也没有 www，通篇都是该写法时误报会很多",
);
ok(
  "中文标点后的地址照认",
  hasLink(linkify("见 https://example.com，正文继续")),
);

console.log(`\n${pass} 通过，${fail} 失败`);

if (fail > 0) process.exitCode = 1;
