/**
 * 前台正文挂的类，与 `CONTENT_EDITOR_THEME` 逐条对账。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么必须存在
 * ══════════════════════════════════════════════════════════════════════════
 * 正文的排版不在 CSS 里，在主题表里。树渲染那条路（`rich-content/core.tsx`）
 * 是手写的遍历器，**没有任何东西会替它挂主题类** —— 忘了挂，页面就是一堆裸标签。
 *
 * 而这件事**不报错、不红、构建照过**：`pnpm build` 成功，页面 200，内容一个字不少，
 * 只是全都没样式。0.20.6-rc.1 的「前台全乱」就是这么出去的。
 *
 * 所以这里守两条：
 *
 *   一、**没有裸的结构节点** —— 段落、标题、列表、表格格里但凡有一个不带类，就红。
 *   二、**类串与主题表逐字一致** —— 期望值从 `CONTENT_EDITOR_THEME` 现取，不手抄。
 *       手抄的话，将来改主题表这只会跟着一起错，等于没守。
 */
import { CONTENT_EDITOR_THEME as THEME } from "@/components/editor/editor-theme";
import { RichContentCore } from "@/components/rich-content/core";
import { SAMPLE_ARTICLE_CONTENT } from "@/lib/db/seed-article";

import { elementToHtml } from "./element-html";

const state = (JSON.parse(SAMPLE_ARTICLE_CONTENT) as { root: never }).root;
const html = /* core 是纯函数，直接调 —— 见 element-html.ts 的文件头。 */
  elementToHtml(RichContentCore({ state }));

/**
 * 属性值里的 `&` / `>` 是转义过的（`[&>p]:my-2` 出来是 `[&amp;&gt;p]:my-2`），
 * 而主题表里是原样。比对前先还原一次 —— 否则引用那一项永远是红的，
 * 而那是**探针的错，不是渲染的错**，比假阴性更浪费时间。
 */
const plain = html
  .replaceAll("&amp;", "&")
  .replaceAll("&gt;", ">")
  .replaceAll("&lt;", "<")
  .replaceAll("&quot;", '"')
  .replaceAll("&#x27;", "'");

/** 正文里出现过的每一个 class 属性，各自拆成词表。 */
const CLASS_ATTRS = [...plain.matchAll(/class="([^"]*)"/g)].map((match) => new Set(match[1].split(/\s+/)));

let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

/**
 * 主题表里的一段值，是不是**整段**落在正文的某个元素上。
 *
 * ⚠️ 按**词**比而不是逐字比：一个元素上常常叠着几段主题值
 * （列表项就是 `listitem` + `listitemChecked`），逐字比会把它们全判成红的。
 */
function hasClass(value: string | undefined): boolean {
  const want = typeof value === "string" && value !== "" ? value.split(/\s+/) : [];

  return want.length > 0 && CLASS_ATTRS.some((attr) => want.every((token) => attr.has(token)));
}

function expectClass(label: string, value: string | undefined) {
  check(label, hasClass(value), value ?? "(主题里没有)");
}

/* -------------------------------------------------------------------------- */
/* 一、没有裸的结构节点                                                        */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 判据是「这个元素在正文里承载排版」而不是「它是个标签」。
  所以只挑那几个会被主题表管到的语义元素，且必须带 `data-node-index`
  —— 那是遍历器自己盖的章，没有它说明这一段压根不是遍历器渲的，不归这里管。

  `tr` 不在其列：主题里 `tableRow` 就是空串，本来就不带类。
  `pre` 也不在：它只负责 `white-space: pre`，观感在里面的 `<code>` 上。
*/
const STRUCTURAL = /<(h[1-6]|p|ul|ol|li|blockquote|hr|table|td|th|code|a)\b([^>]*\bdata-node-index="[^"]*"[^>]*)>/g;

const bare: string[] = [];
let seen = 0;

for (const match of html.matchAll(STRUCTURAL)) {
  seen += 1;
  if (!/\bclass="/.test(match[2])) bare.push(match[0]);
}

check(`结构节点全部带类（共 ${seen} 个）`, bare.length === 0, bare.slice(0, 3).join("  "));
check("结构节点数量够多（不是空文档）", seen >= 20, `只有 ${seen} 个`);

/*
  标题按**级别**对账。

  ⚠️ 不能逐个断言 `h1` / `h3` —— 示例文章里没有这两级，那两条会永远红，
  而红的理由不是渲染错了。改成「正文里出现了哪几级，那几级就必须挂对类的」。
*/
const headingLevels = [...new Set([...html.matchAll(/<(h[1-6])\b/g)].map((match) => match[1]))];
const wrongHeadings = headingLevels.filter((tag) => !hasClass(THEME.heading?.[tag as "h1"]));

check(
  `标题按级别挂对类（${headingLevels.join(" / ") || "一级都没有"}）`,
  headingLevels.length > 0 && wrongHeadings.length === 0,
  wrongHeadings.join(" "),
);

/* -------------------------------------------------------------------------- */
/* 二、类串与主题表一致                                                        */
/* -------------------------------------------------------------------------- */

expectClass("段落", THEME.paragraph);
expectClass("引用", THEME.quote);
expectClass("无序列表", THEME.list?.ul);
expectClass("列表项", THEME.list?.listitem);
expectClass("任务清单（已勾选）", THEME.list?.listitemChecked);
expectClass("代码块", THEME.code);
expectClass("表格", THEME.table);
expectClass("表头格", THEME.tableCellHeader);
expectClass("分隔线", THEME.hr);

expectClass("粗体", THEME.text?.bold);
expectClass("斜体", THEME.text?.italic);
expectClass("删除线", THEME.text?.strikethrough);

/* 代码高亮：主题里只给了四种，示例文章里至少该命中一种。 */
const HIGHLIGHT = Object.values(THEME.codeHighlight ?? {});
check(
  "代码高亮（theme.codeHighlight）",
  HIGHLIGHT.some((value) => hasClass(value)),
  HIGHLIGHT.join(" / "),
);

/* -------------------------------------------------------------------------- */
/* 三、不该有的东西                                                            */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ Prism 的 `token xxx` 是**旧那套**。编辑器走 `registerCodeHighlighting`，
  挂的是 `theme.codeHighlight`；前台再挂 `token` 的话，`content.css` 里那几条
  `.token.*` 会给前台多出编辑器没有的颜色。
*/
check("没有 Prism 的 token 类", !CLASS_ATTRS.some((attr) => attr.has("token")));

console.log(`\nHTML ${html.length} 字，${bad} 项不过\n`);

if (bad > 0) {
  console.log(plain.slice(0, 1600));
  process.exitCode = 1;
}
