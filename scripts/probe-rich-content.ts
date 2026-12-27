/** 走树渲染那条路，拿首装那篇示例全文，与投影逐块对账。 */

import { RichContentCore } from "@/components/rich-content/core";

import { elementToHtml } from "./element-html";
import { SAMPLE_ARTICLE_CONTENT } from "@/lib/db/seed-article";

const state = (JSON.parse(SAMPLE_ARTICLE_CONTENT) as { root: never }).root;
const html = /* core 是纯函数，直接调 —— 见 element-html.ts 的文件头。 */
elementToHtml(RichContentCore({ state }));

/** [块名, 读者应当看得见的那段文字] */
const CASES: Array<[string, string]> = [
  ["标题", "一、基础文本样式"],
  ["粗体", "加粗"],
  ["删除线", "删除线"],
  ["引用", "小贴士"],
  ["列表", "水果类"],
  ["代码块", "hello_world"],
  ["表格", "易读性"],
  ["表格表头", "<th"],
  ["公式", "katex"],
  ["提示区", "这是一条提示"],
  ["横幅", "这是一条横幅"],
  ["标签", "示例标签"],
  ["剧透", "这一段是剧透里的内容"],
  ["分隔线", "<hr"],
  ["可寻址锚点（评论引用要用）", "data-node-index"],
];

let bad = 0;
for (const [label, needle] of CASES) {
  const pass = html.includes(needle);
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}`);
}

/*
  ⚠️ **这个探针只管「内容在不在」，不管挂没挂类。**
  类那一层由 `probe-content-theme.ts` 守 —— 它从 `CONTENT_EDITOR_THEME` 现取期望值，
  与主题表对账。两条路分开的理由：这一条守的是「投影挑着丢」那类故障，
  那一条守的是「全都没样式」那类，它们坏起来是两回事。
*/
console.log(`\nHTML ${html.length} 字，${bad} 项不过\n`);
console.log(html.slice(0, 700));

if (bad > 0) process.exitCode = 1;
