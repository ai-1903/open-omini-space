import "server-only";

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { RELEASES_DIR } from "@/lib/update/paths";

/**
 * 库里的 schema 与这一份代码对不对得上。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一层为什么存在
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 2026-09-18 的一次真实故障：正式栈换上了新代码，而库里少了四条迁移。
 * 应用**照样起来了** —— 它对着一个过期的 schema 报告自己健康，然后把每一个请求
 * 变成 500：登录查不到列、后台打不开、更新进度条永远停在 70%（它在等后端回来，
 * 而后端一直在报错）。
 *
 * 判据不是「忘了跑迁移」，是**应用既不迁移、也不校验**。前者迟早会被流程解决，
 * 后者才是让故障看不出形状的那一半。
 *
 * ── 这个断言把失败的样子换掉了 ────────────────────────────────────────────
 *
 * 加上它之后，同一个故障会表现为**起不来**，而不是**起来但坏掉**：
 *
 *   现在        服务 500 若干分钟，进度条卡住，要人来看
 *   断言之后    进程退出 1 -> 容器起不来 -> 已有的回滚机制接手，退回上一版
 *
 * 后一条路项目里本来就有（`docs/update.md` 那条「起来就倒」的回滚判据），
 * 缺的只是让它有机会触发。
 *
 * ── 它只读，不写 ──────────────────────────────────────────────────────────
 *
 * ⚠️ **应用永远不改 schema。** 迁移是另一件事，由发布流程里一个独立的一次性步骤
 * 做。这里只回答一个问题：**现在这一份代码，能不能对上眼前这个库**。
 * 两件事混在一起的话，应用会在启动时悄悄改库，而那种改动没有日志、没有回滚点。
 */

/**
 * 迁移文件在哪儿。
 *
 * 两处**都要找**，因为开发与生产的目录结构不同：
 *
 *   - 生产：跑的是槽里的那一份（`/app-releases/<a|b>`），迁移文件跟着槽走 ——
 *     这一点是要紧的：更新到新版本时，包里带的是**那一版**的迁移文件。
 *   - 开发：仓库根。`next dev` 不经过槽那一套。
 *
 * 📌 顺序是先槽后 cwd。反过来在容器里会先撞上 `/app/drizzle`（不存在），
 * 白跑一次 stat。
 */
function migrationsFolder(): string | null {
  const slot = readCurrentSlot();

  const candidates = [
    /*
      `MIGRATIONS_DIR` 排在前面，有两个用处：探针可以指向一份**故意做少了几条**的
      清单来验「落后」那一支，运维也可以在一台结构特殊的机器上指过去。
      与 `RELEASES_DIR` 同一个取法（见 `lib/update/paths.ts`）。
    */
    process.env.MIGRATIONS_DIR ?? null,
    path.join(RELEASES_DIR, slot, "drizzle"),
    path.join(process.cwd(), "drizzle"),
  ];

  for (const candidate of candidates) {
    if (candidate !== null && existsSync(path.join(candidate, "meta", "_journal.json"))) {
      return candidate;
    }
  }

  return null;
}

/** `current` 那个文件里写着 `a` 或 `b`。读不到就当 a —— 与入口脚本同一个默认。 */
function readCurrentSlot(): string {
  try {
    return readFileSync(path.join(RELEASES_DIR, "current"), "utf8").trim() || "a";
  } catch {
    return "a";
  }
}

/** 一条迁移的版本标识。`when` 就是 drizzle journal 里的 `folderMillis`。 */
type BundledMigration = { tag: string; when: number };

/**
 * 本份代码带哪些迁移，以及各自版本标识。
 *
 * 数的是 `meta/_journal.json` 的条目而不是目录里的 `.sql` 个数 —— journal 才是
 * drizzle 认可的清单，多放一个手工 `.sql` 不该让判据跟着变。
 *
 * 读不出或格式不对时抛错，由调用方按「无法核对」处理：把坏清单当成空清单会让
 * 所有缺项静默通过。
 */
function bundledMigrations(folder: string): BundledMigration[] {
  const raw = readFileSync(path.join(folder, "meta", "_journal.json"), "utf8");
  const parsed = JSON.parse(raw) as { entries?: unknown };

  if (!Array.isArray(parsed.entries)) {
    throw new Error("meta/_journal.json 缺少 entries 数组");
  }

  return parsed.entries.map((entry, index) => {
    const record = entry as { tag?: unknown; when?: unknown } | null;

    if (
      record === null
      || typeof record !== "object"
      || typeof record.tag !== "string"
      || typeof record.when !== "number"
    ) {
      throw new Error(`meta/_journal.json 第 ${index} 条缺少字符串 tag 或数字 when`);
    }

    return { tag: record.tag, when: record.when };
  });
}

/**
 * 库里记着已执行哪些迁移。
 *
 * 表不存在时返回 `null`，不返回空集：前者是「连记账表都不存在」，后者是「一条未执行」，
 * 两种状态要分开表达。
 *
 * 判据取 `created_at`（drizzle 写入的 `folderMillis`），不取 SQL 文件摘要：
 * 仓库重建过、迁移文件被重新生成之后，同一版迁移的摘要会变而迁移身份不变。开发库
 * 就有两条历史记账的摘要与当前文件不同，用摘要判缺项会把结构完全正确的库判成落后。
 *
 * 必须分成两次查询，不能写成一句 `case when to_regclass(...) is null ...`。
 * PostgreSQL 在解析阶段就把语句里的名字解析完，而 `case` 是运行期才求值的 ——
 * 子查询里的 `drizzle.__drizzle_migrations` 照样在解析时报 42P01。抛出去会被上层
 * 兜底当成「连不上数据库」，于是报出来的是「核对失败」，而真实情况是「库里无记账」。
 */
async function appliedMigrations(): Promise<{ count: number; whens: Set<number> } | null> {
  const probe = (await db.execute(
    sql`select to_regclass('drizzle.__drizzle_migrations') as reg`,
  )) as unknown as { reg: string | null }[];

  if (probe[0]?.reg == null) {
    return null;
  }

  const rows = (await db.execute(
    sql`select created_at from drizzle.__drizzle_migrations`,
  )) as unknown as { created_at: unknown }[];

  const whens = new Set<number>();

  for (const row of rows) {
    const value = Number(row.created_at);

    if (Number.isFinite(value)) whens.add(value);
  }

  return { count: rows.length, whens };
}

export type SchemaState =
  | { status: "current"; applied: number; bundled: number; folder: string }
  | {
      status: "behind";
      applied: number;
      bundled: number;
      folder: string;
      /** 本份代码带、而库里记账缺失的迁移（journal 的 tag）。 */
      missing: string[];
    }
  | { status: "unreadable"; detail: string };

/**
 * 看一眼对不对得上。不改任何东西。
 *
 * 判据是：本份代码带的每一条迁移都能在记账里找到，不是比较条数。
 * 条数相等或更多都证明不了身份：库里有 3 条无关的历史记账时，即使少了本次要的
 * 一条迁移，`applied >= bundled` 仍然成立。反过来，记账比清单多（重建仓库留下的
 * 历史行）本身无害 —— 只要清单里每一条都在。
 */
export async function inspectSchema(): Promise<SchemaState> {
  const folder = migrationsFolder();

  if (folder === null) {
    return {
      status: "unreadable",
      detail: `在这两个位置都没有找到迁移文件：${RELEASES_DIR}/<槽>/drizzle 与 ${path.join(process.cwd(), "drizzle")}`,
    };
  }

  let bundled: BundledMigration[];

  try {
    bundled = bundledMigrations(folder);
  } catch (error) {
    return {
      status: "unreadable",
      detail: `迁移清单读不出：${error instanceof Error ? error.message : String(error)}（${folder}）`,
    };
  }

  const applied = await appliedMigrations();

  if (applied === null) {
    return {
      status: "behind",
      applied: 0,
      bundled: bundled.length,
      folder,
      missing: bundled.map((migration) => migration.tag),
    };
  }

  const missing = bundled
    .filter((migration) => !applied.whens.has(migration.when))
    .map((migration) => migration.tag);

  if (missing.length === 0) {
    return { status: "current", applied: applied.count, bundled: bundled.length, folder };
  }

  return {
    status: "behind",
    applied: applied.count,
    bundled: bundled.length,
    folder,
    missing,
  };
}

/**
 * 对不上时那句给人看的话。对得上返回 null。
 *
 * 单独拆出来是为了能测 —— `assertSchemaCurrent()` 会结束进程，测试里调它等于自杀。
 */
export function schemaFailureMessage(state: SchemaState): string | null {
  if (state.status === "current") {
    return null;
  }

  if (state.status === "unreadable") {
    return (
      `[schema] 读不到迁移文件，无法核对库与代码是否对得上。${state.detail}\n` +
      `这一条通常意味着打包漏了 drizzle/ 目录 —— 见 Dockerfile 的 release 阶段。`
    );
  }

  const listed = state.missing.slice(0, 8).join("、");
  const more = state.missing.length > 8 ? ` 等 ${state.missing.length} 条` : "";

  return (
    `[schema] 库落后于代码：本份代码带 ${state.bundled} 条迁移，库里缺 ${state.missing.length} 条。\n` +
    `缺的是：${listed}${more}。\n` +
    `库里记着 ${state.applied} 条（历史多余的记账不能抵消缺项）。先执行迁移再启动应用 —— ` +
    `新代码要的列/表现在还不存在，起来只会把每一个请求变成 500。\n` +
    `迁移文件在 ${state.folder}。`
  );
}

/**
 * 断言它对得上。对不上就**结束进程** —— 由 `instrumentation.ts` 在启动时调用。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 必须是 `process.exit`，不能只是抛
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 这里本来写的是 `throw`，而实测证明**它拦不住**：Next 会接住 `register()` 抛出的
 * 异常、把它打进日志，然后**照常把服务起起来**。
 *
 * 实测记录（2026-09-18，对着一个不存在的库跑生产镜像）：
 *
 *   容器状态   running        <- 应当退出，实际在跑
 *   外部请求   HTTP 500       <- 每一个请求照样变成 500
 *   日志       有那条报错      <- 但它被埋在一堆堆栈里
 *
 * 也就是说 `throw` 那一版**恰好回到了它要防的那个状态**：应用起来、报告自己健康、
 * 然后把每个请求变成 500。而「进程退出」才是项目里那条回滚判据（`docs/update.md`
 * 的「起来就倒」）看得懂的语言。
 *
 * ── 那条逃生口 ────────────────────────────────────────────────────────────
 *
 * `SKIP_SCHEMA_GUARD=1` 会跳过这一道。它存在的理由很具体：**万一打包漏了迁移文件，
 * 这道断言会让所有站点都起不来，而那时没有任何别的入口能进到容器里**。
 *
 * ⚠️ 所以它是**破窗**，不是开关：设了会在日志里留一条醒目的记录。它不该出现在
 * 任何一份文档的常规步骤里，也不该被写进 compose。
 */
export async function assertSchemaCurrent(): Promise<void> {
  if (process.env.SKIP_SCHEMA_GUARD === "1") {
    console.warn("[schema] 已按 SKIP_SCHEMA_GUARD=1 跳过 schema 核对。这只该是临时措施。");

    return;
  }

  let state: SchemaState;

  try {
    state = await inspectSchema();
  } catch (error) {
    /*
      连查都查不了（库连不上、权限不对）。**当成失败处理，不放行。**

      放行的话，一个连不上库的进程照样会起来，然后把每个请求变成 500 ——
      与这一层要防的形状是同一个。而退出之后 `restart: unless-stopped` 会重试，
      所以一次短暂的网络抖动表现为重试，不是站点永久起不来。
    */
    console.error(
      `[schema] 核对失败，无法确认库与代码对得上，进程退出：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exit(1);
  }

  const message = schemaFailureMessage(state);

  if (message === null) {
    return;
  }

  console.error(message);
  process.exit(1);
}
