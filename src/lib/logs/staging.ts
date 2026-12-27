import "server-only";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { db } from "@/lib/db";
import { logExports } from "@/lib/db/schema";

import {
  buildLogExport,
  channelSlug,
  logExportFilename,
  serializeLogExport,
  type LogExportQuery,
} from "./export";

/**
 * 导出暂存：把一份导出落到盘上，并在库里记一行。
 *
 * 本层是为内测的自建反馈系统准备的 —— 投稿时把某一份导出一起带走。与页面上的
 * 下载按钮共用 `export.ts` 的取数与信封，所以两条路出来的是同一种包。
 *
 * 落盘位置是 `storage/exports/`。绝不能改成 `public/` 下的任何目录：正式构建在启动
 * 启动时把 `public/` 快照成表，运行期写进去的文件一律 404 —— 而开发环境完全正常，
 * 所以该类错要到发布之后才看得见。`storage/` 已在 `.gitignore` 与 `.dockerignore` 里，
 * 导出包因而既不进版本库、也不进发布包。
 */

const EXPORT_DIR = path.join(process.cwd(), "storage", "exports");

export type StagedLogExport = {
  filename: string;
  count: number;
  sizeBytes: number;
};

/**
 * 取一批日志、写成文件、记一行。
 *
 * 顺序是先落盘再记行：反过来的话，一次中断会留下一条指向不存在文件的记录，
 * 而界面按记录列表格 —— 该记录点开会是一个 404。落盘成功、记行失败，则只是
 * 一份没人知道的文件，后果轻得多。
 *
 * 文件名的时刻精确到秒（见 `logExportFilename`），所以同名覆盖实质上不会发生。
 */
export async function stageLogExport(input: {
  query?: LogExportQuery;
  /** 发起导出的人。会话里已经拿到当前用户，参数总是拿得到。 */
  createdBy: string;
}): Promise<StagedLogExport> {
  const query = input.query ?? {};
  const payload = await buildLogExport(query);
  const body = serializeLogExport(payload);
  const filename = logExportFilename(query);

  await mkdir(EXPORT_DIR, { recursive: true });
  await writeFile(path.join(EXPORT_DIR, filename), body, "utf8");

  const sizeBytes = Buffer.byteLength(body, "utf8");

  await db.insert(logExports).values({
    filename,
    /*
      一列 text，不是枚举，所以一组通道按 channelSlug 拼成一个串存进来
      （例如 system+operation）。不加一列、也不改类型：记该行是为了事后回答
      「本包是什么时候、按什么筛出来的」，而一个可读的串已经答得了。
    */
    channel: query.channel === undefined ? null : channelSlug(query.channel),
    level: query.level ?? null,
    count: payload.count,
    sizeBytes,
    createdBy: input.createdBy,
  });

  return { filename, count: payload.count, sizeBytes };
}

/** 导出包在盘上的位置。读取端要用，放此处而不是各自拼一遍。 */
export function stagedLogExportPath(filename: string): string {
  return path.join(EXPORT_DIR, filename);
}
