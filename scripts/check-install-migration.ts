/**
 * 校验内置媒体分类在代码与迁移两处取值一致。
 *
 *   pnpm check:install
 *
 * 六个内置媒体分类写在两个地方：src/lib/settings/content.ts 的 MEDIA_COLLECTIONS，
 * 以及 drizzle/0061_backfill_builtin_media_collections.sql。
 *
 * 分写两处的理由：安装完成的站点无 Node、无源码、无 pnpm，种子脚本执行不到，六行只能
 * 由迁移写入；而迁移是纯 SQL，读不到 MEDIA_COLLECTIONS 的取值。
 *
 * 需要本脚本的理由：两处各写一份而不设判据，迟早分叉。分叉的症状不显眼 —— 界面上的
 * 分类名与代码中的取值不同，不会有任何报错，也无任何位置提示两侧已经不一致。
 *
 * 比对范围是 slug、label、description、sortOrder、isSystem、allowUpload 六项。
 * slug 会写进数据库并被代码引用，改名等于破坏已有数据；label 只用于界面。两者都在
 * 范围内，因为迁移写的是完整一行。
 *
 * 脚本带一段自检（下方的 SELF_TESTS）。理由与 check-identity-boundary.ts 相同：一个
 * 写坏的正则会让脚本永远通过，而永远通过与真的没问题在输出上一样 —— 一条在最需要的
 * 时刻不出声的检查，比无检查更坏。
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { MEDIA_COLLECTIONS } from "../src/lib/settings/content";

const MIGRATION_PATH = fileURLToPath(
  new URL(
    "../drizzle/0061_backfill_builtin_media_collections.sql",
    import.meta.url,
  ),
);

type MigrationRow = {
  slug: string;
  label: string;
  description: string;
  sortOrder: number;
  isSystem: boolean;
  allowUpload: boolean;
};

/**
 * 去掉 SQL 的 `--` 行注释。
 *
 * 必须先去掉再解析：注释里出现过的示例元组会被当成真行读出来，实测踩过 —— 自检的第
 * 三条用例正是为此而写（初版解析器在读注释时失败，自检当场报出）。
 *
 * 代价是字符串字面量里的 `--` 会被误切。本项目的迁移里未出现该类写法，而误切的后果
 * 是少读一行，会由行数比对报出来，不会静默通过。
 */
function stripSqlComments(sql: string): string {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

/**
 * 从迁移 SQL 里取出 VALUES 的每一行。
 *
 * 只认 INSERT 语句里的六列元组，列序写死为 slug, label, description, sort_order,
 * is_system, allow_upload。
 *
 * 刻意不引入 SQL 解析器：迁移由本项目手写，形状固定，为一个六行的 INSERT 引入依赖
 * 不成比例。代价是列序改变时脚本会读偏，所以比对的是完整一行而不是单个字段 —— 列序
 * 一旦改变，六项全部报不一致，不会静默读偏。
 */
function parseMigrationRows(sql: string): MigrationRow[] {
  const body = stripSqlComments(sql);
  const valuesAt = body.search(/\bVALUES\b/i);
  if (valuesAt < 0) return [];

  const rowPattern =
    /\(\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'\s*,\s*(\d+)\s*,\s*(true|false)\s*,\s*(true|false)\s*\)/g;

  const rows: MigrationRow[] = [];
  const tail = body.slice(valuesAt);
  let matched: RegExpExecArray | null;

  while ((matched = rowPattern.exec(tail)) !== null) {
    rows.push({
      slug: matched[1],
      label: matched[2],
      description: matched[3],
      sortOrder: Number(matched[4]),
      isSystem: matched[5] === "true",
      allowUpload: matched[6] === "true",
    });
  }

  return rows;
}

const SELF_TESTS: ReadonlyArray<{
  sql: string;
  expected: number;
  why: string;
}> = [
  {
    sql: 'INSERT INTO "media_collections" ("slug") VALUES (\'system\', \'x\', \'y\', 0, true, false);',
    expected: 1,
    why: "标准一行应当被读出一条",
  },
  {
    sql: "VALUES ('a', 'b', 'c', 1, true, false), ('d', 'e', 'f', 2, false, true);",
    expected: 2,
    why: "多行应当全部读出",
  },
  {
    sql: "-- 注释里的示例 VALUES ('ghost', 'x', 'y', 0, true, false) 不应被读出",
    expected: 0,
    why: "注释中的元组不是真行（初版解析器在此失败）",
  },
  {
    sql: "VALUES ('a', 'b', 'c', 1, true);",
    expected: 0,
    why: "列数不足的元组不应读出，防止列序改变后被读偏",
  },
];

for (const test of SELF_TESTS) {
  const got = parseMigrationRows(test.sql).length;
  if (got !== test.expected) {
    console.error("✗ 解析自检失败，脚本现在会给出错误的判定：");
    console.error(`    输入：${test.sql}`);
    console.error(`    期望：${test.expected} 行（${test.why}）`);
    console.error(`    实际：${got} 行`);
    console.error("  修好解析后重新执行。\n");
    process.exit(1);
  }
}

const rows = parseMigrationRows(readFileSync(MIGRATION_PATH, "utf8"));

if (rows.length === 0) {
  console.error("\n✗ 未从迁移中读出任何一行。");
  console.error(`  ${MIGRATION_PATH}`);
  console.error("  迁移被改过形状，或者解析规则该更新了。\n");
  process.exit(1);
}

const problems: string[] = [];

if (rows.length !== MEDIA_COLLECTIONS.length) {
  problems.push(
    `行数不一致：迁移 ${rows.length} 行，MEDIA_COLLECTIONS ${MEDIA_COLLECTIONS.length} 项`,
  );
}

// 按 slug 对齐，而不是按位置。位置对齐在插入一行之后会把后续全部报成不一致，
// 而真正的原因只是顺序变了。
const bySlug = new Map(rows.map((row) => [row.slug, row]));

for (const wanted of MEDIA_COLLECTIONS) {
  const found = bySlug.get(wanted.slug);

  if (!found) {
    problems.push(`迁移缺少 slug=${wanted.slug} 一行`);
    continue;
  }

  const fields: ReadonlyArray<[string, unknown, unknown]> = [
    ["label", found.label, wanted.label],
    ["description", found.description, wanted.description],
    ["sortOrder", found.sortOrder, wanted.sortOrder],
    ["isSystem", found.isSystem, wanted.isSystem],
    ["allowUpload", found.allowUpload, wanted.allowUpload],
  ];

  for (const [name, got, want] of fields) {
    if (got !== want) {
      problems.push(
        `${wanted.slug} 的 ${name} 不一致：迁移为 ${JSON.stringify(got)}，代码为 ${JSON.stringify(want)}`,
      );
    }
  }

  bySlug.delete(wanted.slug);
}

for (const extra of bySlug.keys()) {
  problems.push(`迁移多出 slug=${extra} 一行，MEDIA_COLLECTIONS 中无对应项`);
}

if (problems.length === 0) {
  console.log(
    `✓ 内置媒体分类两处一致（${rows.length} 行，自检 ${SELF_TESTS.length} 条通过）`,
  );
  process.exit(0);
}

console.error(`\n✗ 内置媒体分类在代码与迁移两处不一致，共 ${problems.length} 处：\n`);
for (const problem of problems) {
  console.error(`  ${problem}`);
}
console.error("");
console.error("  以 MEDIA_COLLECTIONS 为准修改迁移。");
console.error("  迁移已下发过的站点不会自动跟随，改取值需要新增一个迁移。\n");

process.exit(1);
