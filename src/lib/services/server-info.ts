import "server-only";

import { readFileSync } from "node:fs";
import os from "node:os";
import { cache } from "react";

import { sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { APP_VERSION, NEXT_VERSION, REACT_VERSION } from "@/lib/version";

/**
 * 「通用 → 关于此服务器」采集的运行环境信息。
 *
 * 全部是只读的观测值，没有一项来自设置表 —— 这个面板回答的是「这台机器现在是什么
 * 状况」，而不是「站主希望它是什么样」。
 *
 * ── 两条必须说清楚的事实 ────────────────────────────────────────────────
 * 1. **`os` 看到的是宿主机，不是容器。** Node 对 cgroup 没有感知，`os.totalmem()`
 *    报的是宿主机的物理内存，`os.cpus()` 报的是宿主机的核心。容器里跑的时候，这两
 *    个数字会比容器实际能用的配额大。界面上标注了这一点 —— 悄悄显示一个偏大的数字
 *    比不显示更糟。
 * 2. **`process.uptime()` 在开发模式下会被热重载重置。** 它量的是 Node 进程的年龄，
 *    而 `next dev` 每次改动都会重启进程。生产环境下它才等于「这个实例运行了多久」。
 */

export type DatabaseInfo =
  | {
      kind: "connected";
      /** 短版本串，例如 `PostgreSQL 18.0`。 */
      version: string;
      sizeBytes: number;
      /**
       * 迁移记录。`null` 表示那张表不存在 —— 全新的、还没跑过 `db:migrate` 的库就是
       * 这个状态，那是正常的首次运行，不是故障。
       */
      migrations: { count: number; lastAt: Date | null } | null;
    }
  | { kind: "offline"; message: string };

export type ServerInfo = {
  runtime: {
    app: string;
    node: string;
    next: string;
    react: string;
    /** 进程启动时刻。见文件头对开发模式的说明。 */
    startedAt: Date;
    uptimeSeconds: number;
    memory: { rss: number; heapUsed: number; heapTotal: number };
  };
  system: {
    platform: string;
    /** 发行版名。读 `/etc/os-release`，读不到就退回 `os.type()`。 */
    distro: string;
    kernel: string;
    arch: string;
    cpuModel: string;
    cpuCount: number;
    totalMemory: number;
  };
  database: DatabaseInfo;
  time: {
    timezone: string;
    now: Date;
  };
};

/**
 * 取一行。
 *
 * `db.execute` 在 postgres-js 驱动下返回的是 RowList —— 一个数组。这里的 cast 是必要
 * 的：drizzle 的返回类型是 `Record<string, unknown>[]`，而调用方知道自己 `select`
 * 了什么别名，比 drizzle 更清楚。
 */
async function firstRow<T>(query: SQL): Promise<T | undefined> {
  const rows = (await db.execute(query)) as unknown as T[];
  return rows[0];
}

/**
 * 发行版名。
 *
 * `/etc/os-release` 是 systemd 时代的事实标准，Alpine、Debian、Ubuntu 都有。读不到
 * 不是错误 —— 非 Linux 平台（macOS 上直接跑 `next dev`）根本没有这个文件，那时
 * `os.type()` 给出的 "Darwin" 才是正确答案。
 */
function distroName(): string {
  try {
    const raw = readFileSync("/etc/os-release", "utf8");
    const match = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(raw);
    return match?.[1] ?? os.type();
  } catch {
    return os.type();
  }
}

/**
 * 探测数据库。
 *
 * 分两次查而不是一次 JOIN 完：迁移表在全新的库上还不存在，而 `version()` 与
 * `pg_database_size()` 不需要任何表。合成一条的话，一个「还没跑过迁移」的正常状态会
 * 让整个面板显示成「数据库离线」—— 把一件预期内的事报成故障。
 */
async function probeDatabase(): Promise<DatabaseInfo> {
  let base: { version: string; sizeBytes: number };

  try {
    const row = await firstRow<{ version: string; size_bytes: string }>(
      sql`select version() as version, pg_database_size(current_database()) as size_bytes`,
    );

    if (!row) return { kind: "offline", message: "查询没有返回任何行。" };

    /*
     * `version()` 返回的是一整段编译信息：
     *   "PostgreSQL 18.0 on x86_64-pc-linux-gnu, compiled by gcc ..."
     * 面板上只想要前两个词。
     */
    base = {
      version: row.version.split(" ").slice(0, 2).join(" "),
      sizeBytes: Number(row.size_bytes),
    };
  } catch (error) {
    return {
      kind: "offline",
      message: error instanceof Error ? error.message : String(error),
    };
  }

  let migrations: { count: number; lastAt: Date | null } | null = null;

  try {
    const row = await firstRow<{ count: string; last: string | null }>(
      sql`select count(*)::text as count, max(created_at)::text as last
          from drizzle.__drizzle_migrations`,
    );

    if (row) {
      migrations = {
        count: Number(row.count),
        // `created_at` 是 epoch 毫秒的 bigint。经 text 中转是因为 postgres-js 会把
        // bigint 映射成字符串（超出 Number 安全整数范围的值没法忠实转换），这里先拿到
        // 原样再自己转，语义更明确。
        lastAt: row.last ? new Date(Number(row.last)) : null,
      };
    }
  } catch {
    // 迁移表不存在 —— 上面已经解释过，这是首次运行的正常状态。
    migrations = null;
  }

  return { kind: "connected", ...base, migrations };
}

/**
 * 采集一次运行环境信息。
 *
 * `cache()` 包一层：同一个请求里页面与它自己的元数据都可能要读，没这一层就是两次
 * 查询（其中一次还带一次数据库往返）。生命周期只有这一次请求，不会过期。
 */
export const getServerInfo = cache(async (): Promise<ServerInfo> => {
  const cpus = os.cpus();
  const memory = process.memoryUsage();

  return {
    runtime: {
      app: APP_VERSION,
      node: process.version,
      next: NEXT_VERSION,
      react: REACT_VERSION,
      startedAt: new Date(Date.now() - process.uptime() * 1000),
      uptimeSeconds: Math.floor(process.uptime()),
      memory: {
        rss: memory.rss,
        heapUsed: memory.heapUsed,
        heapTotal: memory.heapTotal,
      },
    },
    system: {
      platform: `${os.platform()} ${os.arch()}`,
      distro: distroName(),
      kernel: os.release(),
      arch: os.arch(),
      // `cpus()` 在没有 /proc 的平台上可能返回空数组 —— 取不到就说取不到。
      cpuModel: cpus[0]?.model.trim() ?? "未知",
      cpuCount: cpus.length,
      totalMemory: os.totalmem(),
    },
    database: await probeDatabase(),
    time: {
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      now: new Date(),
    },
  };
});
