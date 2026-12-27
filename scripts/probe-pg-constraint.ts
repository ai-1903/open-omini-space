/**
 * Postgres 约束名识别的探针。
 *
 *   npx tsx scripts/probe-pg-constraint.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它防的是「一段看起来处理过了的死代码」
 * ══════════════════════════════════════════════════════════════════════════
 * `violatedConstraint` 原先只认唯一约束违反（23505）。于是所有「写进去的外键
 * 指向一行已经被删掉的记录」（23503）的分支都成了死代码 —— 调用方那儿明明写着
 * 一段处理它的代码，读的人不会再去看，而实际会 rethrow 成 500。
 *
 * 已经受影响的：`services/essays.ts` 里三处 `essays_topic_id_essay_topics_id_fk`，
 * 以及 `services/articles.ts` 里那句 `?.includes("category_id")`。
 *
 * 所以这里两类各钉一条。判据是「约束名取得到」，不是「函数不抛」。
 */

import {
  PG_FOREIGN_KEY_VIOLATION,
  PG_UNIQUE_VIOLATION,
  violatedConstraint,
} from "../src/lib/errors";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

console.log("\n── 两类违反都要认得出约束名");

ok(
  "唯一约束违反（23505）",
  violatedConstraint({
    code: PG_UNIQUE_VIOLATION,
    constraint_name: "essay_topics_slug_unique",
  }) === "essay_topics_slug_unique",
);

ok(
  "外键违反（23503）—— 这一条在修复之前是红的",
  violatedConstraint({
    code: PG_FOREIGN_KEY_VIOLATION,
    constraint_name: "essays_topic_id_essay_topics_id_fk",
  }) === "essays_topic_id_essay_topics_id_fk",
  String(
    violatedConstraint({
      code: PG_FOREIGN_KEY_VIOLATION,
      constraint_name: "essays_topic_id_essay_topics_id_fk",
    }),
  ),
);

console.log("\n── 取不到 constraint_name 时退回解析 message（两条路径都要能走）");

ok(
  "唯一约束：从 message 里解析",
  violatedConstraint({
    code: PG_UNIQUE_VIOLATION,
    message: 'duplicate key value violates unique constraint "essays_slug_unique"',
  }) === "essays_slug_unique",
);

ok(
  "外键：从 message 里解析",
  violatedConstraint({
    code: PG_FOREIGN_KEY_VIOLATION,
    message:
      'insert or update on table "essays" violates foreign key constraint "essays_topic_id_essay_topics_id_fk"',
  }) === "essays_topic_id_essay_topics_id_fk",
);

console.log("\n── 别的错误码不许被当成约束违反");

ok(
  "语法错误（42601）返回 null",
  violatedConstraint({ code: "42601", message: "syntax error" }) === null,
);
ok("不是 pg 错误时返回 null", violatedConstraint(new Error("普通错误")) === null);
ok("null 输入返回 null", violatedConstraint(null) === null);

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
