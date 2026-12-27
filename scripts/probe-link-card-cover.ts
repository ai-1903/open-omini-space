/**
 * 文章卡片插入时，封面有没有进到节点里。
 *
 *   npx tsx scripts/probe-link-card-cover.ts
 *
 * 站主报过：卡片插进去没有封面，而选择器内有。根因是 nodeOf 走
 * $parseSerializedNode，由上游类的 importJSON 重建节点，只认自身声明的字段。
 *
 * 本探针是必要的，因为第一版修法读起来完全正确、实际无效：向可变副本补写
 * __cover 看着能成，而 exportJSON 是该类自身的方法，补写的键在导出时照样丢失。
 * 只有真跑一遍导出，才知道字段有没有留下来。
 */

import { createHeadlessEditor } from "@lexical/headless";

import { CONTENT_NODES } from "../src/lib/lexical/config";
import { createLinkCard } from "../src/lib/lexical/create-nodes";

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

const editor = createHeadlessEditor({ nodes: CONTENT_NODES });

const COVER = "/uploads/site/bf9490887d8a51e5323b4d1ea2ebe076.png";

let dumped = "";
let thrown = "";

editor.update(
  () => {
    const node = createLinkCard({
      url: "/posts/hello-markdown",
      source: "article",
      id: "probe",
      title: "Hello, Markdown",
      description: "d",
      cover: COVER,
      views: 3,
      likes: null,
      comments: 7,
    });

    dumped = JSON.stringify(node.exportJSON());
  },
  { discrete: true },
);

try {
  console.log(`\n节点 JSON：${dumped.slice(0, 240)}\n`);
} catch (error) {
  thrown = String(error);
}

ok("节点造出来了", dumped !== "", thrown);
ok("上游自认的字段还在（url）", dumped.includes('"url"'));

/*
  封面走 image 字段，该字段即卡片能显示封面的原因。

  不写成「cover 字段在不在」，因为该字段永远不会在：link-card 的 JSON 形状由上游
  的类决定，exportJSON 仅写其认识的字段。此条断言因此钉的是承重的一环。
*/
ok(
  "封面进了 image 字段",
  dumped.includes('"image":"/uploads/site/bf9490887d8a51e5323b4d1ea2ebe076.png"'),
  dumped.slice(0, 200),
);

/*
  下面两条钉的是已知的损失，不是待修的缺陷。

  三项计数与 cover 一样是后加的字段，而节点容纳不下。卡片原本靠三项计数免掉三次
  回查，此事目前没有落地。写成断言是为了让下一个人一眼看到现状，而不是以为在运行。
*/
ok("views 进不去节点（已知）", !dumped.includes('"views"'));
ok("comments 进不去节点（已知）", !dumped.includes('"comments"'));

console.log(`\n${pass} 条通过，${fail} 条失败。`);
process.exitCode = fail === 0 ? 0 : 1;
