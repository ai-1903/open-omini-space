import "server-only";

import { execFile } from "node:child_process";
import { statfs } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { sql } from "drizzle-orm";

import { db } from "@/lib/db";

const execFileAsync = promisify(execFile);

export type ServerStorageBreakdown = {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  ominiSystemBytes: number;
  localUploadsBytes: number;
  databaseBytes: number;
  systemDataBytes: number;
  uploadsPath: string;
};

const CACHE_TTL_MS = 30_000;
const DU_TIMEOUT_MS = 4_000;

let cached: { at: number; data: ServerStorageBreakdown } | null = null;

/**
 * 调用系统 `du -sk` 快速统计目录占用（字节），带超时保护。
 * 相比 JS 逐文件 `lstat` 遍历（在含大量依赖包的开发目录下可能耗时数十秒），
 * `du -sk` 由内核/文件系统批量统计，通常在百毫秒内完成。
 */
async function measureDirBytesFast(dir: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync("du", ["-sk", dir], {
      timeout: DU_TIMEOUT_MS,
      maxBuffer: 1024 * 64,
    });
    const kb = Number.parseInt(stdout.trim().split(/\s+/)[0] ?? "", 10);
    return Number.isFinite(kb) && kb > 0 ? kb * 1024 : 0;
  } catch {
    return 0;
  }
}

async function queryDatabaseSizeBytes(): Promise<number> {
  try {
    const result = await db.execute<{ size: string | number }>(
      sql`SELECT pg_database_size(current_database())::bigint AS size`,
    );
    const raw = result[0]?.size;
    const parsed = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function isInsideDir(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export async function getServerStorageBreakdown(): Promise<ServerStorageBreakdown> {
  const now = Date.now();
  if (cached && now - cached.at < CACHE_TTL_MS) {
    return cached.data;
  }

  const cwd = process.cwd();
  const uploadsPath =
    process.env.UPLOADS_DIR?.trim() || path.join(cwd, "public", "uploads");

  const [fsStats, cwdBytes, gitBytes, localUploadsBytes, databaseBytes] =
    await Promise.all([
      statfs(cwd).catch(() => null),
      measureDirBytesFast(cwd),
      measureDirBytesFast(path.join(cwd, ".git")),
      measureDirBytesFast(uploadsPath),
      queryDatabaseSizeBytes(),
    ]);

  // 若 uploads 目录位于项目目录内，从系统目录总占用中扣除避免重复计算。
  const uploadsInsideCwd = isInsideDir(cwd, uploadsPath) ? localUploadsBytes : 0;
  const ominiSystemBytes = Math.max(0, cwdBytes - gitBytes - uploadsInsideCwd);

  const totalBytes = fsStats ? Number(fsStats.blocks) * Number(fsStats.bsize) : 0;
  const freeBytes = fsStats ? Number(fsStats.bavail) * Number(fsStats.bsize) : 0;
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const accounted = ominiSystemBytes + localUploadsBytes + databaseBytes;
  const systemDataBytes = Math.max(0, usedBytes - accounted);

  const data: ServerStorageBreakdown = {
    totalBytes,
    usedBytes,
    freeBytes,
    ominiSystemBytes,
    localUploadsBytes,
    databaseBytes,
    systemDataBytes,
    uploadsPath,
  };

  cached = { at: now, data };
  return data;
}
