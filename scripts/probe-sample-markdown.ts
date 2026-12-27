/**
 * 探针：全新安装那篇示例文章。
 *
 * 两件事。
 *
 *   一、**语法矩阵** —— Markdown → Lexical 这一支认哪些写法。认不出的不会报错，
 *   它只是变成一段普通文字（`- [x]` 留下方括号、`<details>` 留下一行 HTML 标签），
 *   而症状是「全新安装的站点上那篇示例缺了几块」，读的人会以为前台渲染坏了。
 *   `seed-article.ts` 的文件头把这张矩阵抄了一份，改这里要一起改。
 *
 *   二、**产物本身** —— 那篇示例存进库里的节点清单，以及它经 `project.ts` 转出来的
 *   纯文本与 Markdown。这一层才是渲染时会跑的：前面造得再对，投影层把不认识的节点
 *   拆掉一样是白搭（见 `config.ts` 里 `sanitizeSerializedJSON` 那段）。
 *
 * ⚠️ 判据不是「有没有抛错」。认不出的语法与认得出的语法都返回一份合法状态，
 * 差别只在节点清单里 —— 所以要看的是清单，不是退出码。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-sample-markdown.ts
 */
import { SAMPLE_ARTICLE_CONTENT } from "@/lib/db/seed-article";
import {
  contentMatchesFormat,
  lexicalToMarkdown,
  lexicalToPlainText,
} from "@/lib/lexical/project";
import { markdownToLexicalState } from "@/lib/lexical/from-markdown";

/*
  粗体 / 斜体 / 删除线 / 行内代码**不是节点类型，是 text 节点上的 `format` 位**。
  只看 `type` 的话它们一律显示成 `text`，于是探针会把「认出并加了格式」与
  「没认出、按原文留下」判成同一件事 —— 那正是「验证打在了错误的那一层上」。

  Lexical 的位：1 粗体 · 2 斜体 · 4 删除线 · 8 下划线 · 16 行内代码 · 32 上标 · 64 下标。
*/
const FORMAT_BITS = [
  [1, "粗体"],
  [2, "斜体"],
  [4, "删除线"],
  [8, "下划线"],
  [16, "行内代码"],
  [32, "上标"],
  [64, "下标"],
] as const;

function describeFormat(format: unknown): string {
  const value = typeof format === "number" ? format : 0;
  if (value === 0) return "";

  return `{${FORMAT_BITS.filter(([bit]) => (value & bit) !== 0)
    .map(([, name]) => name)
    .join("+")}}`;
}

/** 一份 Lexical 状态里的节点清单与文本清单。 */
function inspect(state: string): { types: string[]; texts: string[] } {
  const parsed = JSON.parse(state) as { root: unknown };
  const types: string[] = [];
  const texts: string[] = [];

  const walk = (node: Record<string, unknown>) => {
    if (typeof node.type === "string") types.push(node.type);
    if (typeof node.text === "string") {
      texts.push(`${JSON.stringify(node.text)}${describeFormat(node.format)}`);
    }

    const children = node.children;
    if (Array.isArray(children)) {
      for (const child of children) walk(child as Record<string, unknown>);
    }
  };

  walk(parsed.root as Record<string, unknown>);
  return { types, texts };
}

/* -------------------------------------------------------------------------- */
/* 一、语法矩阵                                                                */
/* -------------------------------------------------------------------------- */

const CASES: { name: string; markdown: string }[] = [
  { name: "粗体 **x**", markdown: "这是**加粗**的文字。" },
  { name: "斜体 *x*", markdown: "这是*斜体*的文字。" },
  { name: "删除线 ~~x~~", markdown: "这是~~划掉~~的文字。" },
  { name: "行内代码 `x`", markdown: "这是 `code` 的文字。" },
  { name: "任务清单 - [x]", markdown: "- [x] 已完成的\n- [ ] 未完成的" },
  { name: "折叠 <details>", markdown: "<details>\n<summary>摘要</summary>\n正文\n</details>" },
  { name: "HTML 的 <br>", markdown: "上一行<br>下一行" },
  { name: "行内公式 $x$", markdown: "式子是 $E = mc^2$ 。" },
  {
    name: "独立公式（前后空行 + 单行）",
    markdown: "独立成行：\n\n$$\\int_0^1 x^2 \\, dx = \\frac{1}{3}$$\n",
  },
  { name: "独立公式（写成三行）", markdown: "$$\na^2 + b^2 = c^2\n$$" },
  { name: "表格", markdown: "| A | B |\n| :--- | ---: |\n| 1 | 2 |" },
  { name: "分隔线", markdown: "上\n\n---\n\n下" },
  { name: "嵌套列表", markdown: "- 一\n  - 二\n    - 三" },
  { name: "有序列表", markdown: "1. 甲\n2. 乙" },
  { name: "引用", markdown: "> 一句话。" },
  { name: "代码块带语言", markdown: "```ts\nconst a = 1;\n```" },
  { name: "链接", markdown: "[文字](https://example.com)" },
  { name: "标题", markdown: "### 小标题" },
  { name: "emoji", markdown: "这里有个 🚀 火箭。" },
];

console.log("══ 一、Markdown → Lexical 认哪些写法 ══\n");

let failed = 0;

for (const testCase of CASES) {
  try {
    const { types, texts } = inspect(markdownToLexicalState(testCase.markdown));
    const unique = [...new Set(types)].filter((type) => type !== "root").sort();

    console.log(`✓ ${testCase.name}`);
    console.log(`    节点: ${unique.join(", ")}`);
    console.log(`    文本: ${texts.join(" ")}`);
  } catch (error) {
    failed += 1;
    console.log(`✗ ${testCase.name}  抛了：${(error as Error).message}`);
  }
}

/* -------------------------------------------------------------------------- */
/* 二、那篇示例文章本身                                                        */
/* -------------------------------------------------------------------------- */

console.log("\n══ 二、示例文章的产物 ══\n");

const { types } = inspect(SAMPLE_ARTICLE_CONTENT);
const counts = new Map<string, number>();

for (const type of types) {
  if (type === "root") continue;
  counts.set(type, (counts.get(type) ?? 0) + 1);
}

console.log("节点清单：");
for (const [type, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`    ${type} × ${count}`);
}

/*
  ⚠️ 这几个**必须**在清单里。它们是这一篇存在的理由 —— 只有编辑器排得出来。
  少一个就说明 `extras()` 造的那一块没活到投影层，而那一步不会报错。
*/
const REQUIRED = [
  "alert-quote",
  "banner",
  "tag",
  "spoiler",
  "download-card",
  "link-card",
  "chat",
  "katex-inline",
  "katex-block",
  "table",
  "horizontalrule",
  "code",
  "quote",
  "link",
  "list",
  "heading",
] as const;

const missing = REQUIRED.filter((type) => !counts.has(type));

console.log(
  missing.length === 0
    ? "\n✓ 应有的块一个不缺。"
    : `\n✗ 少了这几样：${missing.join(", ")}`,
);

/* ------------------------------ 投影层 ------------------------------ */

console.log(`\ncontentMatchesFormat(…, "lexical") = ${contentMatchesFormat(SAMPLE_ARTICLE_CONTENT, "lexical")}`);

const markdown = lexicalToMarkdown(SAMPLE_ARTICLE_CONTENT);
const plain = lexicalToPlainText(SAMPLE_ARTICLE_CONTENT);

console.log(`\n转 Markdown：${markdown.length} 字符。前 12 行——\n`);
console.log(markdown.split("\n").slice(0, 12).map((l) => `    ${l}`).join("\n"));

console.log(`\n转纯文本：${plain.length} 字符。前 200 字——\n`);
console.log(`    ${plain.slice(0, 200).replace(/\n/g, "\n    ")}`);

console.log(
  failed === 0 && missing.length === 0
    ? "\n══ 全绿 ══"
    : `\n══ 有 ${failed + missing.length} 项不过 ══`,
);
