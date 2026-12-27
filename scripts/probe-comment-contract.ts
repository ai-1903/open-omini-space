/**
 * 评论契约 · 「锁定时抹掉正文」那条规则的探针。
 *
 *   npx tsx scripts/probe-comment-contract.ts
 *
 * ⚠️ **不需要任何旗标，也不碰数据库** —— 它测的是纯函数
 * （`collections.ts` 的 `COMMENT` 与 `project.ts` 的 `project()`）。
 * 契约文件是零依赖的，所以这个探针跑得起来本身就是那条约束的一次验证。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它盯的是什么
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 这条规则从前**没有家**（`docs/data-contract.md` §9 记着这段历史）：
 * 评论一旦 `locked`，正文要抹成空串、`hidden` 置真，而**整行仍然返回** ——
 * 前台要在原位留一个「此评论已隐藏」的占位。
 *
 * 它落不进 `Visibility`（锁定对任何读者都一样）、落不进 `fields`（那里没有
 * 「当 X 时值变成 Y」的位置）、更不能写进 `adapters.ts`（取数层没有交付权）。
 * 所以契约多了一个位置：`CollectionDescriptor.redact`，由 `project()` 无条件执行。
 *
 * 这个探针要证明的正是那三个字：**无条件**。
 * 只要走 `project()`，无论调用方是谁、把行造成什么样，锁定就是锁定。
 */

import { COMMENT, COLLECTIONS } from "@/lib/data/collections";
import { keysOf, project } from "@/lib/data/project";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

function ok(label: string, condition: boolean, detail = "") {
  check(label, condition, detail);
}

/** 一行「随便什么形状」的输入。它刻意**多带**了几列 —— 取数层的职责就是这样。 */
function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "c1",
    articleId: "a1",
    parentId: null,
    rootId: "c1",
    depth: 0,
    status: "approved",
    userId: "u1",
    authorName: "某人",
    authorUrl: null,
    authorAvatarUrl: null,
    authorIsModerator: false,
    content: "正文在这里",
    hidden: false,
    images: [],
    createdAt: "2026-09-13T00:00:00.000Z",
    // ⚠️ 下面这些**不该出去** —— 它们是 `internal` 里点名的列。
    authorEmail: "nobody@example.invalid",
    moderatorNote: "内部备注",
    moderatedAt: "2026-09-13T00:00:00.000Z",
    moderatedBy: "u0",
    ...overrides,
  };
}

function main() {
  /* ====================================================================== */
  section("A. 锁定的评论 —— 正文抹掉、hidden 置真");

  {
    const locked = project(COMMENT, row({ status: "locked" }));

    ok("正文变成空串", locked.content === "", JSON.stringify(locked.content));
    ok("hidden 变成 true", locked.hidden === true);
    /*
      ⚠️ **整行仍然返回**，这一点和「正文为空」同等重要：整行藏掉的话，它下面的
      回复会凭空挂在别人的回复上，读者看到的是对话结构错乱，而不是「这里少了一条」。
      判据是「它自己还在，只是内容没了」。
    */
    ok("行本身还在（id 仍在）", locked.id === "c1");
    ok("作者署名仍在（占位要显示「谁发的」）", locked.authorName === "某人");
    ok("其它键没被连带清掉", locked.depth === 0 && locked.status === "locked");
  }

  /* ====================================================================== */
  section("B. 没锁定的评论 —— 一个字都不动");

  {
    const approved = project(COMMENT, row({ status: "approved" }));

    ok("正文原样", approved.content === "正文在这里");
    ok("hidden 是 false", approved.hidden === false);

    /*
      ⚠️ 这一条防的是「redact 写宽了」：一个 `return { content: "", hidden: true }`
      的无条件版本会让**所有**评论都变成空的，而那种 bug 在界面上看起来像
      「评论全丢了」。
    */
    ok("非锁定状态逐个都不受影响", ["pending", "approved", "whisper"].every((status) => {
      const out = project(COMMENT, row({ status }));
      return out.content === "正文在这里" && out.hidden === false;
    }));
  }

  /* ====================================================================== */
  section("C. 裁剪仍然只在 project() 一处");

  {
    const out = project(COMMENT, row()) as Record<string, unknown>;

    ok("内部列一概出不去（authorEmail）", !("authorEmail" in out));
    ok("内部列一概出不去（moderatorNote）", !("moderatorNote" in out));
    ok("内部列一概出不去（moderatedAt / moderatedBy）", !("moderatedAt" in out) && !("moderatedBy" in out));
    ok("多带的键一个都没漏出去", Object.keys(out).length === keysOf(COMMENT).length);

    /*
      ⚠️ `redact` 返回的是 `Partial<T>`，所以它**只能覆盖、不能增删键**。
      一条会加键的 redact 会让对外的形状随行的内容变化 —— 而形状是契约承诺的东西。
    */
    ok(
      "锁定与否，键集完全一样（redact 没有增删键）",
      JSON.stringify(Object.keys(project(COMMENT, row({ status: "locked" })))) ===
        JSON.stringify(Object.keys(project(COMMENT, row({ status: "approved" })))),
    );

    ok(
      "键的顺序按契约声明（输出可 diff）",
      JSON.stringify(Object.keys(out)) === JSON.stringify(keysOf(COMMENT)),
    );
  }

  /* ====================================================================== */
  section("D. project() 不改入参");

  {
    const source = row({ status: "locked" });
    project(COMMENT, source);

    ok("原始行的正文没被抹掉", source.content === "正文在这里");
    ok("原始行的 hidden 没被改", source.hidden === false);
  }

  /* ====================================================================== */
  section("E. 登记");

  {
    ok("COMMENT 在 COLLECTIONS 里", COLLECTIONS.some((entry) => entry.id === "comment"));
    ok("契约名就是接口（`comment`，不是表名 `comments`）", COMMENT.id === "comment");
    ok(
      "可读档位是 public（评论是公开内容）",
      COMMENT.readable === "public",
      COMMENT.readable,
    );
    ok(
      "internal 里点名了那四列",
      ["authorEmail", "moderatorNote", "moderatedAt", "moderatedBy"].every((key) =>
        COMMENT.internal.includes(key),
      ),
    );
  }

  /* ---------------------------------------------------------------------- */

  console.log(
    `\n结果：${passed + failures.length} 条断言 —— ${passed} 通过，${failures.length} 失败。`,
  );

  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) console.log(`  ✗ ${failure}`);
  }

  process.exit(failures.length === 0 ? 0 : 1);
}

main();
