/**
 * 「更新时自动迁移」的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-migrate-slot.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它在一个**一次性的临时库**上真跑一遍迁移
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 不碰开发库、不碰正式库，也不碰版本卷：临时库跑完就 drop，临时版本目录跑完就删。
 *
 * 钉的三件：
 *
 *   1. **迁移真的跑了。** 「成功」不等于「做了事」—— drizzle 的迁移器遇到已经跑过
 *      的会跳过，所以要把记账条数拿出来看。
 *   2. **再跑一次是 0 条。** 幂等 —— 那是更新可以重试的前提。
 *   3. **没有迁移文件时不放行。** 那是打包漏了 `drizzle/` 的形状，而放行的后果正是
 *      启动断言要拦的那个（新代码 + 旧 schema）。
 */

import "dotenv/config";

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import postgres from "postgres";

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

const ROOT = path.resolve(import.meta.dirname, "..");

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

const SCRATCH_DB = `probe_migrate_${Date.now().toString(36)}`;

function baseUrl(): string {
  const url = process.env.DATABASE_URL;

  if (!url) throw new Error("没有 DATABASE_URL —— 这个探针要连一个库来建临时库。");

  return url;
}

/** 把 URL 指到另一个库名上。 */
function withDatabase(url: string, name: string): string {
  return url.replace(/\/[^/?]+(\?|$)/, `/${name}$1`);
}

async function main() {
  /** 仓库里那份清单声称有几条迁移。用来核对「迁移到位了」这件事。 */
  const bundled = (
    JSON.parse(
      readFileSync(path.join(ROOT, "drizzle", "meta", "_journal.json"), "utf8"),
    ) as { entries: unknown[] }
  ).entries.length;

  const admin = postgres(withDatabase(baseUrl(), "postgres"), { max: 1 });

  await admin.unsafe(`drop database if exists ${SCRATCH_DB}`);
  await admin.unsafe(`create database ${SCRATCH_DB}`);

  /*
    ⚠️ **必须在第一次碰 `db` 之前设好。**

    `lib/db/client.ts` 的 `db` 是一个懒初始化的 Proxy —— 第一次取属性时才建连接、
    才读 `DATABASE_URL`。所以这一行放在这里有效；放在一次查询之后就无效了，
    而那种失效是静默的：迁移会跑在**开发库**上。
  */
  process.env.DATABASE_URL = withDatabase(baseUrl(), SCRATCH_DB);

  const releases = mkdtempSync(path.join(tmpdir(), "probe-migrate-"));

  process.env.RELEASES_DIR = releases;

  // 造一个槽，把仓库里那份迁移文件放进去 —— 形状与真实槽一致。
  mkdirSync(path.join(releases, "b"), { recursive: true });
  cpSync(path.join(ROOT, "drizzle"), path.join(releases, "b", "drizzle"), {
    recursive: true,
  });

  const { migrateSlot } = await import("../src/lib/update/migrate");

  /* ---- 一、在没有迁移文件的槽上 ------------------------------------------ */

  section("一、槽里没有迁移文件");

  mkdirSync(path.join(releases, "a"), { recursive: true });

  const missing = await migrateSlot("a");

  check("不放行", !missing.ok);
  check(
    "说清了是缺迁移文件",
    !missing.ok && missing.reason.includes("没有迁移文件"),
    !missing.ok ? missing.reason.slice(0, 60) : "",
  );

  /* ---- 二、真跑一次 ------------------------------------------------------ */

  section("二、真跑一次");

  const first = await migrateSlot("b");

  check("成功", first.ok, first.ok ? "" : first.reason);
  check("跑掉了不止 0 条", first.ok && first.applied > 0, first.ok ? `${first.applied} 条` : "");

  // admin 连的是 postgres 库，数不了临时库 —— 另开一条连到临时库上数。
  const scratch = postgres(process.env.DATABASE_URL!, { max: 1 });

  const counted = await scratch<{ count: number }[]>`
    select count(*)::int as count from drizzle.__drizzle_migrations
  `;

  check(
    "记账条数与跑掉的条数相等",
    counted[0]?.count === (first.ok ? first.applied : -1),
    `库里 ${counted[0]?.count}`,
  );

  check(
    "表真的建出来了",
    (await scratch<{ n: number }[]>`
      select count(*)::int as n from information_schema.tables where table_name = 'users'
    `)[0]?.n === 1,
  );

  /* ---- 三、再跑一次是幂等的 ---------------------------------------------- */

  section("三、再跑一次");

  const second = await migrateSlot("b");

  check("成功", second.ok, second.ok ? "" : second.reason);
  check("一条也没跑（幂等）", second.ok && second.applied === 0, second.ok ? `${second.applied} 条` : "");

  /* ---- 四、接线：commitStaged 确实会调迁移 ------------------------------- */

  /*
    ⚠️ **这一节是给那条缝补的。**

    `commitStaged` 现在有一个可注入的迁移步骤（`CommitDeps`），而
    `probe-release-apply.ts` 注入的是一个桩 —— 那条探针验 A/B 机械、故意不连库。
    这就有个洞：「翻指针那一段真的会去迁移吗」没有任何一条断言盯着。

    这一节把它钉上：**不注入**，让默认值（真的 `migrateSlot`）跑一遍，用一个
    全新的空库，看它是不是真的把库迁移掉、然后把指针翻过去。
  */

  section("四、接线：commitStaged 默认会去迁移");

  const {
    closeDb,
  } = await import("../src/lib/db");

  // 换一个干净库 —— 上一个已经被前一节迁移完了，看不出「这一次到底跑没跑」。
  await scratch.end();
  await closeDb();

  const wiringDb = `${SCRATCH_DB}_w`;

  await admin.unsafe(`drop database if exists ${wiringDb}`);
  await admin.unsafe(`create database ${wiringDb}`);

  process.env.DATABASE_URL = withDatabase(baseUrl(), wiringDb);

  // 造一套能提交的 A/B 部署：槽 a 在跑、槽 b 铺好了新版本。
  writeFileSync(path.join(releases, "current"), "a\n");
  writeFileSync(path.join(releases, "a", "server.js"), "console.log('a');\n");
  mkdirSync(path.join(releases, "meta"), { recursive: true });

  // 槽 a 是「正在跑的那一版」，槽 b 是「已经铺好、只等翻指针」的那一版。
  writeFileSync(
    path.join(releases, "meta", "a.json"),
    JSON.stringify({ version: "0.0.1", build: 7000, installedAt: "2026-01-01T00:00:00.000Z", source: "" }),
  );
  writeFileSync(path.join(releases, "b", "server.js"), "console.log('b');\n");
  writeFileSync(
    path.join(releases, "meta", "b.json"),
    JSON.stringify({ version: "9.9.9-probe", build: 7001, installedAt: "2026-01-02T00:00:00.000Z", source: "" }),
  );
  writeFileSync(
    path.join(releases, "staged.json"),
    JSON.stringify({ build: 7001, version: "9.9.9-probe", at: "2026-01-01T00:00:00.000Z" }),
  );

  const { commitStaged } = await import("../src/lib/update/release");

  const committed = await commitStaged(7001);

  check("提交成功", committed.ok, committed.ok ? "" : committed.reason);
  check(
    "报出这一次真的跑了迁移",
    committed.ok && committed.migrated > 0,
    committed.ok ? `${committed.migrated} 条` : "",
  );
  check("指针翻到了 b", readFileSync(path.join(releases, "current"), "utf8").trim() === "b");

  const wired = postgres(process.env.DATABASE_URL!, { max: 1 });
  const wiredCount = await wired<{ count: number }[]>`
    select count(*)::int as count from drizzle.__drizzle_migrations
  `;

  check(
    "全新的库被迁移到位了",
    wiredCount[0]?.count === bundled,
    `库里 ${wiredCount[0]?.count}，清单 ${bundled}`,
  );

  await wired.end();

  /*
    ⚠️ **先关连接，再删库。** 反过来的话 `drop database` 会以
    `being accessed by other users` 失败 —— 那是清理阶段的报错，看起来像探针坏了，
    实际是它自己没放手。
  */
  await closeDb();

  await admin.unsafe(`drop database if exists ${wiringDb}`);

  await admin.end();

  rmSync(releases, { recursive: true, force: true });

  const cleanup = postgres(withDatabase(baseUrl(), "postgres"), { max: 1 });
  await cleanup.unsafe(`drop database if exists ${SCRATCH_DB}`);
  await cleanup.end();

  console.log(`\n通过 ${passed} · 失败 ${failures.length}`);

  if (failures.length > 0) {
    console.log("\n失败的断言：");
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }

  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
