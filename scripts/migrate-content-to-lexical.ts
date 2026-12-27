/**
 * 把存量的 Markdown 正文转成 Lexical state。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/migrate-content-to-lexical.ts
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/migrate-content-to-lexical.ts --dry
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要转，而不是让下游兼容两种格式
 * ══════════════════════════════════════════════════════════════════════════
 * 不转的话，「这段正文是什么格式」这件事就要在每个消费方那里各判断一次 ——
 * 渲染层一次、编辑器一次、导出一次。任何一处漏判，症状都是「整篇变成一串
 * JSON」或者「编辑器打开是空的」，而这两者看起来都像数据坏了。
 *
 * 转完之后库里只剩一种格式，那个问题就不存在了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它做什么
 * ══════════════════════════════════════════════════════════════════════════
 * 扫四张表里 `*_format = 'markdown'` 的行，把它转成 Lexical state 并把标记
 * 改成 `lexical`。**幂等** —— 转过的不再是 `markdown`，重跑什么都不做。
 *
 * ⚠️ 转换是**有损**的：Markdown 里表达不了的节点（公式、剧透……）不会被凭空
 * 造出来 —— 它们本来就不在源文里。反过来，源文里写着的 `![图](地址)` 这类
 * 会被正确识别成图片节点，因为导入侧的转换器补齐了。
 *
 * ⚠️ 这是**开发库**（5433），多个协作者共用。脚本只碰上面那四张表的正文列。
 */

// ⚠️ 必须在任何读 `process.env` 的模块之前。
import "dotenv/config";

import { createHeadlessEditor } from "@lexical/headless";
import { $convertFromMarkdownString } from "@lexical/markdown";
import { eq, ne, and, isNotNull } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import { articles, essays, essayTopics, liveTextParts } from "../src/lib/db/schema";
import { CONTENT_NODES, IMPORT_TRANSFORMERS } from "../src/lib/lexical/config";

const DRY = process.argv.includes("--dry");

const editor = createHeadlessEditor({
  nodes: CONTENT_NODES,
  onError: (error) => {
    throw error;
  },
});

/** Markdown -> Lexical state JSON。转换失败时抛，由调用方记账。 */
function convert(markdown: string): string {
  editor.update(
    () => {
      $convertFromMarkdownString(markdown, IMPORT_TRANSFORMERS);
    },
    { discrete: true },
  );

  return JSON.stringify(editor.getEditorState().toJSON());
}

type Report = { table: string; total: number; converted: number; failed: string[] };

const reports: Report[] = [];

async function migrate(opts: {
  table: string;
  /** 读所有待转换行的 id 与正文。 */
  rows: () => Promise<Array<{ id: string; content: string | null }>>;
  /** 写回一行。 */
  write: (id: string, content: string) => Promise<unknown>;
}) {
  const rows = await opts.rows();

  const report: Report = {
    table: opts.table,
    total: rows.length,
    converted: 0,
    failed: [],
  };

  for (const row of rows) {
    // `introduce` 可空；空正文没有转换的意义，直接标成 lexical 即可。
    if (row.content === null || row.content === "") {
      report.converted += 1;
      continue;
    }

    try {
      const json = convert(row.content);

      if (!DRY) await opts.write(row.id, json);

      report.converted += 1;
    } catch (error) {
      report.failed.push(`${row.id}: ${String(error).slice(0, 60)}`);
    }
  }

  reports.push(report);
}

async function main() {
  console.log(DRY ? "演练模式：不会写库\n" : "开始转换\n");

  await migrate({
    table: "articles",
    rows: () =>
      db
        .select({ id: articles.id, content: articles.content })
        .from(articles)
        .where(eq(articles.contentFormat, "markdown")),
    write: (id, content) =>
      db
        .update(articles)
        .set({ content, contentFormat: "lexical" })
        .where(eq(articles.id, id)),
  });

  await migrate({
    table: "essays",
    rows: () =>
      db
        .select({ id: essays.id, content: essays.content })
        .from(essays)
        .where(eq(essays.contentFormat, "markdown")),
    write: (id, content) =>
      db
        .update(essays)
        .set({ content, contentFormat: "lexical" })
        .where(eq(essays.id, id)),
  });

  await migrate({
    table: "essay_topics",
    rows: () =>
      db
        .select({ id: essayTopics.id, content: essayTopics.introduce })
        .from(essayTopics)
        .where(eq(essayTopics.introduceFormat, "markdown")),
    write: (id, content) =>
      db
        .update(essayTopics)
        .set({ introduce: content, introduceFormat: "lexical" })
        .where(eq(essayTopics.id, id)),
  });

  // 只转 markdown 段；chat 段的 content 是空串，且它本来就不是正文。
  await migrate({
    table: "live_text_parts",
    rows: () =>
      db
        .select({ id: liveTextParts.id, content: liveTextParts.content })
        .from(liveTextParts)
        .where(
          and(
            eq(liveTextParts.contentFormat, "markdown"),
            eq(liveTextParts.kind, "markdown"),
            ne(liveTextParts.content, ""),
            isNotNull(liveTextParts.content),
          ),
        ),
    write: (id, content) =>
      db
        .update(liveTextParts)
        .set({ content, contentFormat: "lexical" })
        .where(eq(liveTextParts.id, id)),
  });

  console.log("表".padEnd(18) + "待转".padEnd(8) + "成功".padEnd(8) + "失败");

  let failed = 0;

  for (const report of reports) {
    console.log(
      report.table.padEnd(16) +
        String(report.total).padEnd(8) +
        String(report.converted).padEnd(8) +
        String(report.failed.length),
    );

    failed += report.failed.length;

    for (const detail of report.failed) {
      console.log(`    ✗ ${detail}`);
    }
  }

  await closeDb();

  process.exit(failed === 0 ? 0 : 1);
}

// ⚠️ 不能用顶层 await —— 本仓的脚本以 CJS 跑（项目 package.json 没有
// `type: module`），esbuild 会直接报「Top-level await is currently not
// supported with the cjs output format」。
main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
