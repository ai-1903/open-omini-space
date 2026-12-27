import "server-only";

import { existsSync } from "node:fs";
import path from "node:path";

import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";

import { db } from "@/lib/db";
import { RELEASES_DIR } from "@/lib/update/paths";

/**
 * 把库升到**另一个槽**那一版代码要的样子。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么在翻指针之前做，而且用的是**另一个槽**的迁移文件
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 「立即更新」那一套是：把新版本铺进另一个槽 -> 改 `current` 那一个字节 ->
 * 进程退出 -> 容器重启跑新版本。
 *
 * 迁移必须夹在**铺好之后、翻指针之前**：
 *
 *   - 早了没有意义：这时候还不知道新版本要不要迁移。
 *   - 晚了就是 2026-09-18 那次故障 —— 新代码起来了，而库里没有它要的列，
 *     每一个请求变成 500，而应用报告自己健康。
 *
 * ⚠️ **不需要执行新版本的代码，只要它那份迁移文件。** 迁移文件跟着槽走
 * （Dockerfile 的 release 阶段把它们拷进产物树，发布包又是那棵树），所以
 * `/app-releases/<槽>/drizzle` 就是「那一版认得的结构」。当前进程跑的是旧代码，
 * 而它读得到新槽的目录 —— 这正是要的顺序。
 *
 * ── 迁移失败就不翻指针 ────────────────────────────────────────────────────
 *
 * 这个函数返回失败时，调用方**不翻指针**，站点停在当前这一版继续服务。
 * 那比「装上去然后起不来」好：后者要靠回滚才回得来，而回滚本身也要时间。
 *
 * ── 关于并发 ──────────────────────────────────────────────────────────────
 *
 * 没有加 advisory lock，这是**有意的**，理由具体：
 *
 *   本项目是**单容器**部署，而这条路已经被外层那把文件锁串起来了
 *   （`release.ts` 的 `acquireLock()`，整段更新期间都持着）。再叠一层数据库锁
 *   不会多挡住任何一种真实情况。
 *
 * ⚠️ **将来若出现多副本，这一条必须重做。** 到那时的做法是 `pg_advisory_lock`
 * 加在**专用连接**上（`pg_advisory_lock` 是会话级的，经连接池发出去会落到不同的
 * 连接上，锁上和解锁不是同一个会话 —— 那样写等于没加）。
 */

export type MigrateResult =
  | { ok: true; applied: number }
  | { ok: false; reason: string };

/**
 * 记账表里现在有几条。**表不存在时回 0，不报错。**
 *
 * ⚠️ **必须分成两次查询，不能写成一句 `case when to_regclass(...) is null ...`。**
 *
 * 那写法看着对，实际拦不住：PostgreSQL 在**解析**阶段就把整个查询里的名字解析完，
 * 而 `case` 是运行期才求值的 —— 子查询里那个 `drizzle.__drizzle_migrations`
 * 照样在解析时报 `42P01`，于是空库反而升不上去，而它正是**最该跑起来**的场景。
 *
 * 实测（2026-09-18）：那样写的时候，这个函数在一个全新的库上抛
 * `relation "drizzle.__drizzle_migrations" does not exist`，被上层当成
 * 「连不上数据库」，报出来的话与真实情况（「这是个空库，该迁移」）差得很远。
 */
async function appliedCount(): Promise<number> {
  const probe = (await db.execute(
    sql`select to_regclass('drizzle.__drizzle_migrations') as reg`,
  )) as unknown as { reg: string | null }[];

  if (probe[0]?.reg == null) {
    return 0;
  }

  const rows = (await db.execute(
    sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
  )) as unknown as { count: number }[];

  return rows[0]?.count ?? 0;
}

/**
 * 把库升到 `slot` 那一版要的样子。
 *
 * `slot` 是**要被启用的那一槽**（`deployment.inactive`），不是当前跑的那一槽。
 */
export async function migrateSlot(slot: string): Promise<MigrateResult> {
  const folder = path.join(RELEASES_DIR, slot, "drizzle");

  /*
    ⚠️ 找不到迁移文件就**不翻指针**，而不是「当作没有迁移」放过去。

    没有文件只有两种可能：这一版打包漏了 `drizzle/`，或者槽是坏的。两种都不该
    把站点升上去 —— 而放行的后果正是启动断言要拦的那个形状（新代码 + 旧 schema）。
    这一条与 `lib/db/schema-guard.ts` 的口径一致：**判断不了就不放行。**
  */
  if (!existsSync(path.join(folder, "meta", "_journal.json"))) {
    return {
      ok: false,
      reason: `此版本没有迁移文件。不切换版本。`,
    };
  }

  let before: number;

  try {
    before = await appliedCount();
  } catch (error) {
    return {
      ok: false,
      reason: `连不上数据库，无法迁移：${(error as Error).message}`,
    };
  }

  try {
    await migrate(db, { migrationsFolder: folder });
  } catch (error) {
    /*
      把库自己的话带出来。迁移失败的原因多半在 SQL 里（列重复、类型不对、
      违反了既有数据上的约束），而那句话是定位它最快的入口 —— 换成一句
      「迁移失败」等于让人再去翻一遍日志。
    */
    return {
      ok: false,
      reason: `迁移没有跑完：${(error as Error).message}`,
    };
  }

  /*
    ⚠️ 迁移器**不会**因为「跑过了」而报错，它只跳过。所以「成功」不等于「做了事」——
    把差几条报出来，界面才说得清这一次到底发生了什么。
  */
  let after: number;

  try {
    after = await appliedCount();
  } catch {
    // 迁移本身已经成功了，这一次计数失败不该把结论翻过来。
    after = before;
  }

  return { ok: true, applied: Math.max(0, after - before) };
}
