import "server-only";

import { lstat, readdir, statfs } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";

import { db } from "@/lib/db";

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

/** 递归统计目录字节数（忽略软链接，有深度上限与容错）。 */
async function measureDirBytes(
  dir: string,
  excludeNames: ReadonlySet<string> = new Set(),
  maxDepth = 10,
): Promise<number> {
  if (maxDepth < 0) return 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }

  let total = 0;
  for (const entry of entries) {
    if (excludeNames.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      total += await measureDirBytes(full, excludeNames, maxDepth - 1);
    } else if (entry.isFile()) {
      try {
        const info = await lstat(full);
        total += info.size;
      } catch {
        // 忽略并发删除或无权限读取的瞬时文件。
      }
    }
  }
  return total;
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

export async function getServerStorageBreakdown(): Promise<ServerStorageBreakdown> {
  const cwd = process.cwd();
  const uploadsPath =
    process.env.UPLOADS_DIR?.trim() || path.join(cwd, "public", "uploads");

  const [fsStats, ominiSystemBytes, localUploadsBytes, databaseBytes] =
    await Promise.all([
      statfs(cwd).catch(() => null),
      measureDirBytes(cwd, new Set(["uploads", ".git"])),
      measureDirBytes(uploadsPath),
      queryDatabaseSizeBytes(),
    ]);

  const totalBytes = fsStats ? Number(fsStats.blocks) * Number(fsStats.bsize) : 0;
  const freeBytes = fsStats ? Number(fsStats.bavail) * Number(fsStats.bsize) : 0;
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const accounted = ominiSystemBytes + localUploadsBytes + databaseBytes;
  const systemDataBytes = Math.max(0, usedBytes - accounted);

  return {
    totalBytes,
    usedBytes,
    freeBytes,
    ominiSystemBytes,
    localUploadsBytes,
    databaseBytes,
    systemDataBytes,
    uploadsPath,
  };
}
