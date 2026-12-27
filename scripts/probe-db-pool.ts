/**
 * 连接池复用探针：**跑在 `NODE_ENV=production` 下，钉住 2026-09-11 那个「每查一次库
 * 就新建一个池」的正式环境 bug。**
 *
 *   NODE_ENV=production NODE_OPTIONS=--conditions=react-server \
 *     npx tsx scripts/probe-db-pool.ts
 *
 * ⚠️ **两个旗标都要给，缺一个都跑不起来。** 这里原先只写了 `NODE_ENV=production`
 * （雪梨 2026-09-11 照着跑时撞上的），而那样会抛
 * `This module cannot be imported from a Client Component module` —— 那句话说的事情
 * 与这里毫不相干，看不出是少了哪个旗标。
 *
 * `--conditions=react-server` 与其它服务层探针同一条理由：它 import `@/lib/db`，
 * 而那一条链上有 `server-only`（它的两个入口是 `react-server → 空模块` 与
 * `default → 抛错`）。`NODE_ENV=production` 则是这个探针**自己**要的，见下。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么必须有 `NODE_ENV=production`
 * ══════════════════════════════════════════════════════════════════════════
 * 那个 bug 在开发环境**永远复现不出来** —— 这正是它藏了那么久的原因。`client.ts` 里
 * 曾经把池只写进 `globalThis`，而那一句被 `if (NODE_ENV !== "production")` 包着：
 *
 *   开发   → 写进 globalThis，`init()` 读得到 → 复用 ✓
 *   正式   → 什么也不写，而 `init()` 只读 globalThis → **每次调用都新建一个池** ✗
 *
 * 而 `db` 是个 Proxy，`get` 陷阱每次属性访问都调 `init()` —— 于是每执行一次
 * `db.select(...)` 就多一个最多 10 条连接的池，且从不关闭。站主的症状是「登录后退出
 * 登录」触发 `revalidatePath("/", "layout")`，整个布局重渲染、几十次查库，
 * 直接撞穿 `max_connections`。
 *
 * **所以这个探针不带那个前缀就测不出任何东西。** 它默认就是开发环境，而开发环境是好的
 * —— 不加前缀跑一遍「全绿」反而是个假保证。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它怎么测
 * ══════════════════════════════════════════════════════════════════════════
 * 不数「池对象」（那要把它导出来，而导出一个只为测试而存在的内部件更糟），而是**数数据库
 * 那一侧真实开着的连接**：跑 N 次查询，看 `pg_stat_activity` 涨了多少。
 *
 * 复用正常时，它顶多涨到池的上限（`max: 10`）就封顶；一旦每个池只服务一次查询，
 * 涨的就接近 N。
 *
 * 连的是**.env 里那个库**（开发库）。它只读 `pg_stat_activity`，不写任何业务数据。
 */

import "dotenv/config";

import { sql } from "drizzle-orm";

import { closeDb, db } from "@/lib/db";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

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

/** 查询次数。远大于池上限，才分得出「复用」与「每次新建」。 */
const QUERIES = 60;

/** 池上限（`client.ts` 里 `max: 10`）再加一点余量给别的连接。 */
const EXPECTED_CEILING = 18;

async function connectionCount(): Promise<number> {
  const rows = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from pg_stat_activity where datname = current_database()`,
  );

  return Number(rows[0]?.n ?? 0);
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "production") {
    console.error(
      "\n⚠️ 必须以 `NODE_ENV=production` 运行 —— 这个 bug 只在正式环境出现，" +
        "在开发环境下跑出来的是假绿。\n",
    );
    process.exit(1);
  }

  console.log(`NODE_ENV=${process.env.NODE_ENV}`);
  console.log(`准备连发 ${QUERIES} 次查询。\n`);

  const before = await connectionCount();
  console.log(`起始连接数：${before}`);

  for (let index = 0; index < QUERIES; index += 1) {
    await db.execute(sql`select 1`);
  }

  const after = await connectionCount();
  const opened = after - before;

  console.log(`跑完之后：${after}（新开了 ${opened} 条）\n`);

  ok(
    `${QUERIES} 次查询没有开出 ${QUERIES} 条连接（那正是「每查一次新建一个池」的样子）`,
    opened < QUERIES / 2,
    `新开了 ${opened} 条 —— 接近 ${QUERIES} 就说明池没被复用`,
  );

  ok(
    `新开的连接数在上限内（≤ ${EXPECTED_CEILING}）`,
    opened <= EXPECTED_CEILING,
    `新开了 ${opened} 条，期望不超过 ${EXPECTED_CEILING}`,
  );

  /*
    再来一轮：**这一轮才是最有说服力的那一条**。

    第一轮即使有 bug，也可能因为「池是新建的、连接是惰性开的」而看起来还好。第二轮
    的查询如果复用同一个池，连接数应当**一条都不涨**；而每查一次新建一个池的话，它会
    接着涨。
  */
  for (let index = 0; index < QUERIES; index += 1) {
    await db.execute(sql`select 1`);
  }

  const afterSecond = await connectionCount();
  console.log(`\n又跑 ${QUERIES} 次之后：${afterSecond}`);

  ok(
    "第二轮查询没有再开新连接（池真的被复用了）",
    afterSecond <= after + 2,
    `从 ${after} 涨到 ${afterSecond}`,
  );

  const total = pass + fail;
  console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);
}

main()
  .then(async () => {
    await closeDb();
    process.exit(fail === 0 ? 0 : 1);
  })
  .catch(async (error) => {
    console.error("\n探针崩溃：", error);
    await closeDb().catch(() => {});
    process.exit(1);
  });
