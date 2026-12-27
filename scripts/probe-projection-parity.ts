/**
 * 投影差异报表：旧纯文本实现对统一投影的逐篇对照。
 *
 * 运行
 *
 *     pnpm exec tsx scripts/probe-projection-parity.ts
 *     pnpm exec tsx scripts/probe-projection-parity.ts --report
 *
 * 判据
 *
 * 旧实现在本文件里留一份冻结副本（`frozenCollectPlainText`），与
 * `plain-text.ts` 的薄壳、`projection.ts` 的 plain 渲染器逐篇逐字比较。差异篇数
 * 必须为 0；token 数与 60 / 120 / 160 三处截断位置同步输出，任一不为 0 即失败。
 *
 * 只读
 *
 * 本脚本不写文件、不联网、不改库。库内正文只用 `select` 读取；无
 * `DATABASE_URL` 或连不上库时退化为只运行夹具，并在输出里写明「库内正文未比对
 * （无库）」。夹具全部在内存里构造，不依赖库。
 *
 * --report 才打印逐篇明细，默认只打印汇总。
 */

import "dotenv/config";

import { createHeadlessEditor } from "@lexical/headless";
import { $convertFromMarkdownString } from "@lexical/markdown";
import { $dfs } from "@lexical/utils";
import { sanitizeSerializedJSON } from "@haklex/rich-headless";
import { and, eq, isNotNull } from "drizzle-orm";
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isElementNode,
  DecoratorNode,
  type LexicalNode,
  type SerializedLexicalNode,
} from "lexical";

import { truncateText } from "../src/lib/excerpt";
import { CONTENT_NODES, IMPORT_TRANSFORMERS } from "../src/lib/lexical/config";
import {
  createAlertQuote,
  createBanner,
  createDownloadCard,
  createFile,
  createGallery,
  createLinkCard,
  createSpoiler,
  createTag,
} from "../src/lib/lexical/create-nodes";
import { collectPlainText } from "../src/lib/lexical/plain-text";
import { projectionPlainText } from "../src/lib/lexical/projection";
import { articles, essays, essayTopics, liveTextParts, pages } from "../src/lib/db/schema";
import { db, closeDb } from "../src/lib/db/client";
import { deriveTitle } from "../src/lib/search/text";
import { tokenize } from "../src/lib/search/tokenize";

/* 冻结副本：旧实现                                                            */

/**
 * 旧实现（HEAD 5ddcf2a 的 `plain-text.ts`）的冻结副本。
 *
 * 判据、排除表与遍历顺序逐字照抄，用来证明统一投影未在别的维度上改变搜索口径。
 * 副本不随生产代码演进，因此对照才有意义。
 */
const FROZEN_SKIP_KEYS: ReadonlySet<string> = new Set([
  "src",
  "url",
  "href",
  "poster",
  "id",
  "key",
  "token",
  "thumbhash",
  "path",
  "alertType",
  "bannerType",
  "layout",
  "display",
  "mimeType",
  "ext",
  "role",
  "tone",
  "type",
  "version",
]);

function frozenHarvest(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    const trimmed = value.trim();

    if (trimmed !== "") out.push(trimmed);

    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) frozenHarvest(item, out);

    return;
  }

  if (value !== null && typeof value === "object") {
    for (const [name, item] of Object.entries(value)) {
      if (FROZEN_SKIP_KEYS.has(name)) continue;

      frozenHarvest(item, out);
    }
  }
}

function frozenTextOf(node: LexicalNode): string {
  if ($isElementNode(node)) return "";

  const own = node.getTextContent().trim();

  if (own !== "") return own;

  const parts: string[] = [];

  frozenHarvest(node.exportJSON(), parts);

  return parts.join(" ");
}

function frozenCollectPlainText(): string {
  const lines: string[] = [];
  let current: string[] = [];

  const flush = (): void => {
    const line = current.join(" ").trim();

    if (line !== "") lines.push(line);

    current = [];
  };

  for (const { node } of $dfs()) {
    if (node.getType() === "root") continue;

    const text = frozenTextOf(node);

    if (!node.isInline()) {
      flush();

      if (text !== "") current.push(text);

      continue;
    }

    if (text !== "") current.push(text);
  }

  flush();

  return lines.join("\n");
}

/* 夹具                                                                        */

type FixtureEditor = ReturnType<typeof createHeadlessEditor>;

/** 一份夹具：名字与构造函数。构造在断言执行时调用一次。 */
type Fixture = {
  name: string;
  build: () => FixtureEditor;
};

/** 用一段 Markdown 造文档。 */
function markdownEditor(markdown: string): FixtureEditor {
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: (error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      $convertFromMarkdownString(markdown, IMPORT_TRANSFORMERS);
    },
    { discrete: true },
  );

  return editor;
}

/** 用一段 Markdown 打底，再往文档里补节点。 */
function markdownPlus(
  markdown: string,
  add: () => void,
): FixtureEditor {
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: (error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      if (markdown !== "") $convertFromMarkdownString(markdown, IMPORT_TRANSFORMERS);

      add();
    },
    { discrete: true },
  );

  return editor;
}

/** 顶层块末尾追加一个节点。 */
function appendToRoot(node: LexicalNode): void {
  $getRoot().append(node);
}

/** 第一个段落末尾追加一个行内节点。 */
function appendToFirstParagraph(node: LexicalNode): void {
  const first = $getRoot().getFirstChild();

  if (first === null || !$isElementNode(first)) return;

  first.append(node);
}

/** 夹具里用的未知装饰节点：未登记在 `CONTENT_NODES`，走「未知」分支。 */
class FixtureUnknownNode extends DecoratorNode<null> {
  static getType(): string {
    return "fixture-unknown";
  }

  static clone(node: FixtureUnknownNode): FixtureUnknownNode {
    return new FixtureUnknownNode(node.__key);
  }

  createDOM(): HTMLElement {
    throw new Error("fixture-unknown 只在无头编辑器里使用");
  }

  updateDOM(): false {
    return false;
  }

  decorate(): null {
    return null;
  }

  isInline(): true {
    return true;
  }

  getTextContent(): string {
    return "未知内容";
  }

  exportJSON(): SerializedLexicalNode {
    return { type: "fixture-unknown", version: 1 };
  }

  static importJSON(): FixtureUnknownNode {
    return new FixtureUnknownNode();
  }
}

const DOWNLOAD_CARD = {
  title: "课程设计源码",
  url: "https://pan.example.com/s/abc",
  description: "包含四个内核模块与 Makefile",
  netdisk: "baidu",
  key: "abcd",
  passcode: "1234",
  size: "1.2 GB",
  author: "某同学",
  icon: "https://example.com/icon.png",
};

const FIXTURES: Fixture[] = [
  { name: "空文档", build: () => markdownEditor("") },
  { name: "单段中文", build: () => markdownEditor("一段正文\n") },
  { name: "两个段落", build: () => markdownEditor("第一段\n\n第二段\n") },
  {
    name: "行内格式混排",
    build: () => markdownEditor("甲**粗**乙*斜*丙~~删~~丁`码`戊\n"),
  },
  {
    name: "链接",
    build: () => markdownEditor("前[示例](https://example.com)后\n"),
  },
  {
    name: "行内公式",
    build: () => markdownEditor("甲$E=mc^2$乙\n"),
  },
  {
    name: "居中公式",
    build: () => markdownEditor("$$E = mc^2$$\n"),
  },
  {
    name: "标签",
    build: () =>
      markdownPlus("前后文\n", () => {
        appendToFirstParagraph(createTag("标签甲"));
      }),
  },
  {
    name: "提示区在正文之后",
    build: () =>
      markdownPlus("正文开头\n", () => {
        appendToRoot(createAlertQuote("note", "提示区正文"));
      }),
  },
  {
    name: "横幅",
    build: () =>
      markdownPlus("", () => {
        appendToRoot(createBanner("note", "横幅正文"));
      }),
  },
  {
    name: "链接卡片",
    build: () =>
      markdownPlus("", () => {
        appendToRoot(
          createLinkCard({
            url: "https://example.com/some/post",
            title: "被引用的标题",
            description: "一段摘要说明",
          }),
        );
      }),
  },
  {
    name: "图库",
    build: () =>
      markdownPlus("", () => {
        appendToRoot(createGallery([{ url: "/a.jpg", alt: "海边日落" }], "grid"));
      }),
  },
  {
    name: "剧透",
    build: () =>
      markdownPlus("", () => {
        const spoiler = createSpoiler();

        if ($isElementNode(spoiler)) spoiler.append($createTextNode("被盖住的内容"));

        appendToRoot(spoiler);
      }),
  },
  {
    name: "附件",
    build: () =>
      markdownPlus("", () => {
        appendToRoot(createFile({ src: "/files/a.zip", name: "课程设计源码.zip" }));
      }),
  },
  {
    name: "下载卡片",
    build: () =>
      markdownPlus("", () => {
        appendToRoot(createDownloadCard(DOWNLOAD_CARD));
      }),
  },
  {
    name: "图片",
    build: () => markdownEditor("![图片说明](https://example.com/a.png)\n"),
  },
  {
    name: "水平线",
    build: () => markdownEditor("甲\n\n---\n\n乙\n"),
  },
  {
    name: "代码块",
    build: () => markdownEditor("```ts\n    indented first line\n\n  second\n```\n"),
  },
  {
    name: "表格",
    build: () =>
      markdownEditor("| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |\n"),
  },
  {
    name: "无序列表",
    build: () => markdownEditor("- 甲\n- 乙\n"),
  },
  {
    name: "有序列表",
    build: () => markdownEditor("1. 甲\n2. 乙\n"),
  },
  {
    name: "待办列表",
    build: () => markdownEditor("- [x] 完成\n- [ ] 未完成\n"),
  },
  {
    name: "嵌套列表",
    build: () => markdownEditor("- 甲\n  - 甲一\n  - 甲二\n- 乙\n"),
  },
  {
    name: "行内换行",
    build: () =>
      markdownPlus("", () => {
        const paragraph = $createParagraphNode();

        paragraph.append($createTextNode("甲"));
        paragraph.append($createLineBreakNode());
        paragraph.append($createTextNode("乙"));
        appendToRoot(paragraph);
      }),
  },
  {
    name: "emoji",
    build: () => markdownEditor("甲\u{1f600}乙\n"),
  },
  {
    name: "行内边界空白",
    build: () =>
      markdownPlus("", () => {
        const paragraph = $createParagraphNode();

        paragraph.append($createTextNode("甲 ").toggleFormat("bold"));
        paragraph.append($createTextNode(" 乙"));
        appendToRoot(paragraph);
      }),
  },
  {
    name: "空白文本节点",
    build: () =>
      markdownPlus("", () => {
        const paragraph = $createParagraphNode();

        paragraph.append($createTextNode("   "));
        appendToRoot(paragraph);
      }),
  },
  {
    name: "未知节点",
    build: () => {
      const editor = createHeadlessEditor({
        nodes: [...CONTENT_NODES, FixtureUnknownNode],
        onError: (error) => {
          throw error;
        },
      });

      editor.update(
        () => {
          $convertFromMarkdownString("甲\n", IMPORT_TRANSFORMERS);
          appendToFirstParagraph(new FixtureUnknownNode());
        },
        { discrete: true },
      );

      return editor;
    },
  },
  {
    name: "混合长文",
    build: () =>
      markdownEditor(
        [
          "开头一段**加粗**与[链接](https://example.com)。",
          "",
          "![配图](https://example.com/b.png)",
          "",
          "- 列表甲",
          "- 列表乙",
          "",
          "```ts",
          "  const a = 1;",
          "```",
          "",
          "| 列甲 | 列乙 |",
          "| --- | --- |",
          "| 值甲 | 值乙 |",
          "",
          "结尾一段。",
          "",
        ].join("\n"),
      ),
  },
];

/* 比较                                                                        */

/** 一篇正文的对照读数。 */
type Reading = {
  source: string;
  label: string;
  oldText: string;
  newText: string;
  shellText: string;
};

/** 逐篇读数与汇总量。 */
type Tally = {
  articles: number;
  /** 差异篇数：旧实现与 plain 渲染器逐字不同的篇数。 */
  differences: number;
  /** 外壳差异篇数：`collectPlainText()` 与 plain 渲染器不同的篇数。 */
  shellDifferences: number;
  /** token 数量差之和。 */
  tokenDelta: number;
  /** token 数量差的最大值。 */
  tokenDeltaMax: number;
  /** token 数量不同的篇数。 */
  tokenArticles: number;
  /** 三处截断的位移：不同的篇数与最大首个不同码位。 */
  truncations: Record<
    "60" | "120" | "160",
    { shifted: number; maxShift: number }
  >;
};

function emptyTally(): Tally {
  return {
    articles: 0,
    differences: 0,
    shellDifferences: 0,
    tokenDelta: 0,
    tokenDeltaMax: 0,
    tokenArticles: 0,
    truncations: {
      "60": { shifted: 0, maxShift: 0 },
      "120": { shifted: 0, maxShift: 0 },
      "160": { shifted: 0, maxShift: 0 },
    },
  };
}

/** 两个字符串首个不同码位；逐字相同时为 -1。 */
function firstDifferenceIndex(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  const shared = Math.min(a.length, b.length);

  for (let index = 0; index < shared; index += 1) {
    if (a[index] !== b[index]) return index;
  }

  return a.length === b.length ? -1 : shared;
}

/** 一段文字的截断结果；长度不足时原样返回。 */
function cutText(text: string, limit: number): string {
  return truncateText(text, limit, "");
}

/** 60 处走搜索兜底标题的裁法，与生产调用点一致。 */
function cutTitle(text: string): string {
  return deriveTitle(text);
}

/** 登记一篇读数。 */
function record(tally: Tally, reading: Reading): void {
  tally.articles += 1;

  if (reading.oldText !== reading.newText) tally.differences += 1;

  if (reading.shellText !== reading.newText) tally.shellDifferences += 1;

  const oldTokens = tokenize(reading.oldText);
  const newTokens = tokenize(reading.newText);
  const delta = Math.abs(oldTokens.length - newTokens.length);

  tally.tokenDelta += delta;
  tally.tokenDeltaMax = Math.max(tally.tokenDeltaMax, delta);

  if (delta !== 0) tally.tokenArticles += 1;

  const cuts: Array<["60" | "120" | "160", string, string]> = [
    ["60", cutTitle(reading.oldText), cutTitle(reading.newText)],
    ["120", cutText(reading.oldText, 120), cutText(reading.newText, 120)],
    ["160", cutText(reading.oldText, 160), cutText(reading.newText, 160)],
  ];

  for (const [key, oldCut, newCut] of cuts) {
    if (oldCut === newCut) continue;

    const shift = firstDifferenceIndex(oldCut, newCut);

    tally.truncations[key].shifted += 1;
    tally.truncations[key].maxShift = Math.max(
      tally.truncations[key].maxShift,
      shift,
    );
  }
}

/** 读数里给 --report 用的对照行。 */
function detailLine(reading: Reading): string {
  const oldTokens = tokenize(reading.oldText).length;
  const newTokens = tokenize(reading.newText).length;
  const shift = firstDifferenceIndex(reading.oldText, reading.newText);
  const tokenPart = `${oldTokens}/${newTokens}`;
  const lengthPart = `${Array.from(reading.oldText).length}/${Array.from(reading.newText).length}`;
  const shiftPart = shift === -1 ? "0" : String(shift);

  return `${reading.source} ${reading.label} 长度 ${lengthPart} token ${tokenPart} 位移 ${shiftPart}`;
}

/** 比较一份夹具或库内正文。 */
function compare(
  tally: Tally,
  readings: Reading[],
  source: string,
  label: string,
  editor: FixtureEditor,
): void {
  const reading: Reading = editor.getEditorState().read(() => ({
    source,
    label,
    oldText: frozenCollectPlainText(),
    newText: projectionPlainText(),
    shellText: collectPlainText(),
  }));

  record(tally, reading);
  readings.push(reading);
}

/* 库内正文                                                                    */

/** 库内一篇正文。 */
type CorpusRow = {
  source: string;
  label: string;
  content: string;
};

/** 解析一份库内 lexical 正文。失败时返回 null，由调用方记成无法解析。 */
function parseStoredBody(json: string): FixtureEditor | null {
  try {
    const sanitized = sanitizeSerializedJSON(json, { nodes: CONTENT_NODES });
    const editor = createHeadlessEditor({
      nodes: CONTENT_NODES,
      onError: (error) => {
        throw error;
      },
    });

    editor.setEditorState(editor.parseEditorState(sanitized));

    return editor;
  } catch {
    return null;
  }
}

/** 等待若干毫秒。只用于库连接的超时兜底。 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 读库内 lexical 正文。
 *
 * 只发 `select`。无 `DATABASE_URL`、连不上库或读失败时返回 null，由调用方写成
 * 「库内正文未比对（无库）」并继续运行夹具。
 */
async function loadCorpus(): Promise<CorpusRow[] | null> {
  if ((process.env.DATABASE_URL ?? "").trim() === "") return null;

  try {
    const reachable = await Promise.race([
      db
        .select({ value: articles.id })
        .from(articles)
        .limit(1)
        .then(() => true)
        .catch(() => false),
      delay(2500).then(() => false),
    ]);

    if (!reachable) {
      void closeDb();

      return null;
    }

    const rows: CorpusRow[] = [];

    const articleRows = await db
      .select({ content: articles.content })
      .from(articles)
      .where(eq(articles.contentFormat, "lexical"));

    articleRows.forEach((row, index) => {
      rows.push({ source: "文章", label: `articles#${index + 1}`, content: row.content });
    });

    const essayRows = await db
      .select({ content: essays.content })
      .from(essays)
      .where(eq(essays.contentFormat, "lexical"));

    essayRows.forEach((row, index) => {
      rows.push({ source: "随笔", label: `essays#${index + 1}`, content: row.content });
    });

    const pageRows = await db
      .select({ content: pages.content })
      .from(pages)
      .where(eq(pages.contentFormat, "lexical"));

    pageRows.forEach((row, index) => {
      rows.push({ source: "页面", label: `pages#${index + 1}`, content: row.content });
    });

    const liveTextRows = await db
      .select({ content: liveTextParts.content })
      .from(liveTextParts)
      .where(eq(liveTextParts.contentFormat, "lexical"));

    liveTextRows.forEach((row, index) => {
      rows.push({
        source: "一言",
        label: `live_text_parts#${index + 1}`,
        content: row.content,
      });
    });

    const topicRows = await db
      .select({ introduce: essayTopics.introduce })
      .from(essayTopics)
      .where(
        and(
          isNotNull(essayTopics.introduce),
          eq(essayTopics.introduceFormat, "lexical"),
        ),
      );

    topicRows.forEach((row, index) => {
      if (row.introduce === null) return;

      rows.push({
        source: "专题",
        label: `essay_topics#${index + 1}`,
        content: row.introduce,
      });
    });

    return rows;
  } catch {
    void closeDb();

    return null;
  }
}

/* 输出                                                                        */

function printSummary(
  tally: Tally,
  fixtureCount: number,
  corpusState: string,
  report: boolean,
  readings: Reading[],
): void {
  const truncationPart = (["60", "120", "160"] as const)
    .map((key) => {
      const item = tally.truncations[key];

      return `${key}=${item.maxShift}（${item.shifted} 篇）`;
    })
    .join(" ");

  console.log("");
  console.log("投影差异化报表");
  console.log(`夹具：${fixtureCount} 篇`);
  console.log(`库内：${corpusState}`);
  console.log(`差异篇数：${tally.differences}（必须 0）`);
  console.log(`外壳差异篇数：${tally.shellDifferences}`);
  console.log(
    `token 差：${tally.tokenDelta}（和）${tally.tokenDeltaMax}（最大）${tally.tokenArticles} 篇`,
  );
  console.log(`截断位移：${truncationPart}`);
  console.log(
    `结论：${tally.differences === 0 && tally.shellDifferences === 0 ? "等价，差异 0" : "不等价"}`,
  );

  if (!report) {
    console.log("（逐篇明细用 --report 打印）");

    return;
  }

  console.log("");
  console.log("逐篇明细");

  for (const reading of readings) {
    console.log(`  ${detailLine(reading)}`);

    const shift = firstDifferenceIndex(reading.oldText, reading.newText);

    if (shift !== -1) {
      const oldPoints = Array.from(reading.oldText).slice(shift, shift + 12).join("");
      const newPoints = Array.from(reading.newText).slice(shift, shift + 12).join("");

      console.log(`      旧：${JSON.stringify(oldPoints)}`);
      console.log(`      新：${JSON.stringify(newPoints)}`);
    }
  }
}

/* 主流程                                                                      */

const REPORT = process.argv.includes("--report");
const UNKNOWN_FLAGS = process.argv
  .slice(2)
  .filter((argument) => argument !== "--report");

async function main(): Promise<number> {
  if (UNKNOWN_FLAGS.length !== 0) {
    console.log(`不认识的参数：${UNKNOWN_FLAGS.join(" ")}`);
    console.log("用法：pnpm exec tsx scripts/probe-projection-parity.ts [--report]");

    return 2;
  }

  const tally = emptyTally();
  const readings: Reading[] = [];

  for (const fixture of FIXTURES) {
    compare(tally, readings, "夹具", fixture.name, fixture.build());
  }

  const corpus = await loadCorpus();
  let corpusState = "库内正文未比对（无库）";
  let unparsable = 0;

  if (corpus !== null) {
    const sources = new Map<string, number>();

    for (const row of corpus) {
      sources.set(row.source, (sources.get(row.source) ?? 0) + 1);

      const editor = parseStoredBody(row.content);

      if (editor === null) {
        unparsable += 1;
        continue;
      }

      compare(tally, readings, "库内", `${row.source} ${row.label}`, editor);
    }

    const sourcePart = [...sources.entries()]
      .map(([name, count]) => `${name} ${count}`)
      .join("，");

    corpusState =
      corpus.length === 0
        ? "0 篇（库内无 lexical 正文）"
        : `${corpus.length} 篇（${sourcePart}；无法解析 ${unparsable}）`;
  }

  printSummary(tally, FIXTURES.length, corpusState, REPORT, readings);

  return tally.differences === 0 && tally.shellDifferences === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
