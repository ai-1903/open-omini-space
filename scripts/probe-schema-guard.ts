/**
 * schema 守卫的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-schema-guard.ts
 *
 * **要连开发库**（共享资源）。只在临时目录里写一份做出来的清单，不碰库里的数据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉的是哪几件
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 这一层存在的理由是一次真实故障（2026-09-18，正式栈换上新代码而库里少了四条迁移，
 * 应用照样起来、报告自己健康，然后把每个请求变成 500）。所以探针要钉的正是那个
 * 形状：**库落后时必须拦住**。
 *
 * 三件会悄悄错的：
 *
 *   1. **判据写成相等。** 开发库的记账表里有几条历史遗留行，条数比清单多 ——
 *      相等会把它判成落后，于是**每一个开发容器都起不来**。所以是 >=，不是 ==。
 *   2. **读不到清单时放行。** 那是打包漏了目录的形状，而放行等于退回故障前的状态。
 *   3. **逃生口不该悄悄生效。** 它存在是为了「万一打包漏了，还有办法进容器」，
 *      不是日常开关。
 */

import "dotenv/config";

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { assertSchemaCurrent, inspectSchema, schemaFailureMessage } from "../src/lib/db/schema-guard";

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

/** 做一份清单，声称有 `entries` 条迁移。内容无关紧要 —— 数的是条目数。 */
function fakeFolder(entries: number): string {
  const dir = mkdtempSync(path.join(tmpdir(), "probe-guard-"));

  mkdirSync(path.join(dir, "meta"), { recursive: true });
  writeFileSync(
    path.join(dir, "meta", "_journal.json"),
    JSON.stringify({
      version: "7",
      dialect: "postgresql",
      entries: Array.from({ length: entries }, (_, i) => ({
        idx: i,
        when: i,
        tag: `probe_${i}`,
        breakpoints: true,
      })),
    }),
  );

  return dir;
}

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

async function main() {
  const realFolder = path.join(ROOT, "drizzle");
  const bundled = JSON.parse(
    readFileSync(path.join(realFolder, "meta", "_journal.json"), "utf8"),
  ).entries.length as number;

  console.log(`  仓库里有 ${bundled} 条迁移。`);

  /* ---- 一、真实那一份 ---------------------------------------------------- */

  section("一、真实那一份（对得上）");

  const real = await inspectSchema();

  check("读得出状态", real.status === "current", `实际 ${real.status}`);
  check("清单找到了", real.status === "current" && real.folder === realFolder);
  check(
    "库里的条数不少于清单",
    real.status === "current" && real.applied >= real.bundled,
    real.status === "current" ? `applied=${real.applied} bundled=${real.bundled}` : "",
  );

  /*
    ⚠️ 这一条是给开发库的：它的记账比清单**多**。
    判据写成相等的话，这一条会红 —— 而那意味着每个人的开发容器都起不来。
  */
  check(
    "库里多出来的陈旧记账不算落后",
    real.status === "current",
    real.status === "current" ? "" : "把判据写成相等就会这样",
  );

  /* ---- 二、库落后（清单比库里多） ---------------------------------------- */

  section("二、库落后");

  const ahead = fakeFolder(real.status === "current" ? real.applied + 3 : 999);
  process.env.MIGRATIONS_DIR = ahead;

  const behind = await inspectSchema();

  check("判成落后", behind.status === "behind", `实际 ${behind.status}`);
  check("报出了差多少", behind.status === "behind" && behind.bundled > behind.applied);

  /*
    ⚠️ 这里测的是**那句话**，不是「进程退没退」。

    `assertSchemaCurrent()` 会 `process.exit(1)` —— 在探针里调它等于自杀，跑不到
    后面。所以拦不拦得住这一件事，靠的是**真跑一次容器**：对着一个落后的库起生产
    镜像，看它是不是退出。那一条的实测记录写在 `schema-guard.ts` 的注释里。

    这条分界线是有意划的：能在进程内验的在这里验，需要看进程生死的在容器里验。
  */
  const behindMessage = schemaFailureMessage(behind);

  check("给出了要拦的理由", behindMessage !== null);
  check("理由里说清了差几条", behindMessage?.includes("差 3 条") === true);
  check("理由里给了迁移文件的路径", behindMessage?.includes(ahead) === true);
  check("对得上时不说话", schemaFailureMessage(real) === null);

  /* ---- 三、逃生口 -------------------------------------------------------- */

  /*
    ⚠️ **「读不到清单」那一支这里测不到，不要假装测了。**

    那要「三个候选位置都没有迁移文件」，而这个探针就是从仓库根跑的 ——
    `cwd/drizzle` 一定在，于是 `migrationsFolder()` 总能找到一份，永远走不到
    `unreadable`。写一条永远绿的断言在那儿，比没有更糟：它会让人以为那一支验过了。

    真要验它，得在一个没有 `drizzle/` 的工作目录下起进程 —— 那是容器里的形状，
    而这个探针跑在宿主的仓库里。
  */

  section("三、逃生口");

  process.env.SKIP_SCHEMA_GUARD = "1";

  /*
    这一支能在进程内测，因为逃生口走的是**提前返回**，不结束进程 ——
    而它正是那个「提前返回」要验的东西。
  */
  let escaped = true;
  try {
    await assertSchemaCurrent();
  } catch {
    escaped = false;
  }

  check("设了逃生口就不拦（提前返回，不结束进程）", escaped);

  delete process.env.SKIP_SCHEMA_GUARD;

  rmSync(ahead, { recursive: true, force: true });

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
