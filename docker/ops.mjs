#!/usr/bin/env node
/**
 * 一次性管理动作：数据库迁移与主密钥生成。
 *
 *   docker compose run --rm --no-deps app migrate
 *   docker compose run --rm --no-deps app keygen
 *
 * 为什么要收进镜像：安装完成的站点无 Node、无源码、无 pnpm，而迁移与主密钥生成
 * 此前都要求操作者在宿主上执行（pnpm db:migrate 与 pnpm identity:key）。收进镜像
 * 之后，安装脚本只需要 docker 一条命令。
 *
 * 与 src/lib/update/migrate.ts 的分工：后者负责应用内更新时的槽间迁移，运行在应用
 * 进程里；本脚本负责首次安装，运行在一次性容器里。两者都经 drizzle-orm 的 migrator
 * 执行迁移，都不需要 drizzle-kit —— drizzle-kit 是开发依赖，不在运行镜像里。
 *
 * 为什么不做成启动时自动迁移：应用永远不改 schema（见 src/lib/db/schema-guard.ts
 * 的文件头）。自动迁移会把该性质换掉，改动既无日志也无回滚点。
 *
 * 依赖是展平后的两份：容器里 /opt/ops/node_modules 下只有 drizzle-orm 与 postgres。
 * 展平的理由见 Dockerfile 的 ops-deps 阶段。
 */

import crypto from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

function fail(message) {
  console.error(message);
  process.exit(1);
}

/**
 * 记账表里现有几条。表不存在时返回 0，不报错。
 *
 * 必须拆成两次查询，不能写成一句
 *   case when to_regclass('drizzle.__drizzle_migrations') is null then 0 ...
 * PostgreSQL 在解析阶段就把该句里的名称解析完毕，而 case 是运行期求值的 ——
 * 子查询中的名称照样报 42P01，于是空库（最该成功的场景）反而升不上去。
 * 实测于 2026-09-18，症状被上层误报成「连不上数据库」。
 *
 * 相同写法在 src/lib/update/migrate.ts 与 src/lib/db/schema-guard.ts 里各有一份，
 * 本文件是第三处。
 */
async function appliedCount(sql) {
  const probe = await sql`select to_regclass('drizzle.__drizzle_migrations') as reg`;
  if (probe[0]?.reg == null) return 0;

  const rows = await sql`select count(*)::int as count from drizzle.__drizzle_migrations`;
  return rows[0]?.count ?? 0;
}

/**
 * 把库升到 folder 中迁移文件所要的形状。
 *
 * max: 1 —— migrator 会开事务，而 postgres.js 默认带连接池，池会让不同语句落到
 * 不同会话上。
 */
async function runMigrate(folder) {
  if (!folder) {
    fail("migrate 需要一个迁移目录参数。");
  }

  if (!existsSync(path.join(folder, "meta", "_journal.json"))) {
    fail(`迁移目录不可用：${folder}。其中缺少 meta/_journal.json。`);
  }

  if (!process.env.DATABASE_URL) {
    fail("DATABASE_URL 未传入。");
  }

  const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });

  try {
    const before = await appliedCount(sql);
    await migrate(drizzle(sql), { migrationsFolder: folder });
    const after = await appliedCount(sql);
    console.log(`迁移完成：本次应用 ${after - before} 条，库中共 ${after} 条。`);
  } catch (error) {
    fail(`迁移未完成：${error.message}`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

/**
 * 打印一行 SYSTEM_KEY。
 *
 * 形状与 src/lib/identity/system-key.ts 的 generateSystemKey() 对应：96 字节随机数
 * 经 base64url 正好 128 个字符，前缀 v1:。三处各有一份实现，破例的理由是目标机器
 * 上无 Node 也无源码，另两处都够不着。
 *
 * 长度断言兜住破例的代价：不等长时当场非零退出，而不是往 .env 写一行看着像主密钥
 * 的东西。
 */
function runKeygen() {
  const material = crypto.randomBytes(96).toString("base64url");

  if (material.length !== 128) {
    fail(`主密钥材料应为 128 个字符，实际 ${material.length}。`);
  }

  console.log(`SYSTEM_KEY=v1:${material}`);
}

const [action, ...rest] = process.argv.slice(2);

switch (action) {
  case "migrate":
    await runMigrate(rest[0]);
    break;

  case "keygen":
    runKeygen();
    break;

  default:
    fail("用法：ops.mjs migrate <迁移目录> 或 ops.mjs keygen");
}
