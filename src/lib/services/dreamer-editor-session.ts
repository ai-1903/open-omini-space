import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

/**
 * `/dreamereditor/[token]` 的临时编辑会话。
 *
 * 会话有效期 8 小时，属短期运行态数据，落盘于 `storage/dreamer-sessions/` JSON 文件
 * （已列入 `.gitignore`），不改动 drizzle 数据库迁移。
 *
 * 安全边界：
 * - 令牌为 32 字节随机数的 base64url 编码（43 字符），仅在创建时返回一次；磁盘仅以
 *   SHA-256 摘要作为文件名，拿到文件列表无法还原令牌。
 * - 每条会话绑定 `adminId`，仅创建者可读写；路由层校验 `requireEditor()`，服务层核对 `adminId`。
 * - 有效期自创建起固定 8 小时，过期即清理；更新不延长有效期。
 * - 写入采用「临时文件 + rename」原子替换，同进程内按令牌串行化并配合 `expectedRevision` 乐观并发控制。
 */

/** 会话有效期：8 小时。 */
export const DREAMER_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

/** 正文长度上限（字符数），防止单个会话文件无限增长。 */
export const DREAMER_SESSION_MAX_CONTENT_LENGTH = 2 * 1024 * 1024;

const ID_MAX_LENGTH = 128;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const STORAGE_DIR = path.join(process.cwd(), "storage", "dreamer-sessions");
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;

const idSchema = z
  .string()
  .trim()
  .min(1, "标识不能为空。")
  .max(ID_MAX_LENGTH, "标识过长。");

const sessionFileSchema = z.object({
  adminId: z.string().min(1),
  pageId: idSchema,
  blockId: idSchema,
  content: z.string(),
  revision: z.number().int().min(1),
  createdAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
  updatedAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
  expiresAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
});

/** 会话的对外形状（不含令牌本身）。 */
export type DreamerSession = z.infer<typeof sessionFileSchema>;

export type DreamerSessionFailureCode =
  | "validation"
  | "not-found"
  | "expired"
  | "forbidden"
  | "conflict"
  | "storage";

export type DreamerSessionConflict = {
  revision: number;
  content: string;
  updatedAt: string;
};

export type DreamerSessionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: DreamerSessionFailureCode;
      message: string;
      /** 仅在 `conflict` 时出现：当前服务端版本，供界面合并。 */
      current?: DreamerSessionConflict;
    };

/** 令牌格式校验（路由层在读写前先挡掉明显非法的路径参数）。 */
export function isDreamerSessionToken(value: string): boolean {
  return TOKEN_PATTERN.test(value);
}

function tokenDigest(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function filePathForToken(token: string): string {
  return path.join(STORAGE_DIR, `${tokenDigest(token)}.json`);
}

function failure(
  code: DreamerSessionFailureCode,
  message: string,
  current?: DreamerSessionConflict,
): Extract<DreamerSessionResult<never>, { ok: false }> {
  return current === undefined
    ? { ok: false, code, message }
    : { ok: false, code, message, current };
}

function validateContent(content: unknown): string | null {
  if (typeof content !== "string") return null;
  if (content.length > DREAMER_SESSION_MAX_CONTENT_LENGTH) return null;
  return content;
}

/* 同进程写串行化：同一令牌的读改写按到达顺序执行。 */

const locks = new Map<string, Promise<unknown>>();

async function withTokenLock<T>(token: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(token) ?? Promise.resolve();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => gate);
  locks.set(token, chained);

  await previous;
  try {
    return await task();
  } finally {
    release();
    if (locks.get(token) === chained) locks.delete(token);
  }
}

/* 文件读写：磁盘上只存令牌摘要作为文件名。 */

type ReadOutcome =
  | { kind: "ok"; session: DreamerSession }
  | { kind: "missing" }
  | { kind: "corrupt"; message: string };

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

async function readSessionFile(token: string): Promise<ReadOutcome> {
  let raw: string;

  try {
    raw = await readFile(filePathForToken(token), "utf8");
  } catch (error) {
    if (isErrnoException(error) && error.code === "ENOENT") {
      return { kind: "missing" };
    }

    return {
      kind: "corrupt",
      message: error instanceof Error ? error.message : "读取会话文件失败。",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { kind: "corrupt", message: "会话文件不是合法的 JSON。" };
  }

  const validated = sessionFileSchema.safeParse(parsed);

  if (!validated.success) {
    return { kind: "corrupt", message: "会话文件结构无效。" };
  }

  return { kind: "ok", session: validated.data };
}

async function writeSessionFile(token: string, session: DreamerSession): Promise<void> {
  await mkdir(STORAGE_DIR, { recursive: true, mode: 0o700 });

  const target = filePathForToken(token);
  const temp = `${target}.${randomBytes(6).toString("hex")}.tmp`;

  await writeFile(temp, JSON.stringify(session), { encoding: "utf8", mode: 0o600 });

  try {
    await rename(temp, target);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

async function removeSessionFile(token: string): Promise<void> {
  try {
    await unlink(filePathForToken(token));
  } catch (error) {
    if (!(isErrnoException(error) && error.code === "ENOENT")) throw error;
  }
}

/* 过期清理：读取时顺带删除过期文件，创建时低频全量清扫。 */

let lastPruneAt = 0;

/**
 * 删除所有已过期的会话文件，返回删除数量。
 *
 * 读取路径自身也会在发现过期时删除对应文件；本函数负责清理过期后未被再访问
 * 的会话。清理失败不抛出（不影响当前请求），仅记录日志。
 */
export async function pruneExpiredDreamerSessions(
  now: Date = new Date(),
): Promise<number> {
  let entries: string[];

  try {
    entries = await readdir(STORAGE_DIR);
  } catch (error) {
    if (isErrnoException(error) && error.code === "ENOENT") return 0;
    throw error;
  }

  let removed = 0;
  const nowMs = now.getTime();

  for (const name of entries) {
    if (!name.endsWith(".json")) continue;

    const full = path.join(STORAGE_DIR, name);
    let raw: string;

    try {
      raw = await readFile(full, "utf8");
    } catch {
      continue;
    }

    let expiresAt = Number.NaN;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        typeof (parsed as { expiresAt?: unknown }).expiresAt === "string"
      ) {
        expiresAt = Date.parse((parsed as { expiresAt: string }).expiresAt);
      }
    } catch {
      // 损坏的文件按过期清理，避免永久占位。
      expiresAt = Number.NaN;
    }

    if (Number.isNaN(expiresAt) || expiresAt <= nowMs) {
      try {
        await unlink(full);
        removed += 1;
      } catch {
        // 并发删除或权限问题：下次清理再试，不阻断本次请求。
      }
    }
  }

  return removed;
}

async function maybePrune(now: Date): Promise<void> {
  if (now.getTime() - lastPruneAt < PRUNE_INTERVAL_MS) return;
  lastPruneAt = now.getTime();

  try {
    await pruneExpiredDreamerSessions(now);
  } catch (error) {
    console.warn(
      "[dreamer-session] 清理过期会话失败：",
      error instanceof Error ? error.message : error,
    );
  }
}

/* 对外操作。 */

export type CreateDreamerSessionInput = {
  adminId: string;
  pageId: string;
  blockId: string;
  content: string;
  /** 可注入的受控时钟，缺省为当前时间。 */
  now?: Date;
};

/**
 * 创建一个新的临时编辑会话。
 *
 * 成功时返回明文令牌（仅此一次）与不含令牌的会话数据。令牌由服务端生成，调用方
 * 不能指定。
 */
export async function createDreamerSession(
  input: CreateDreamerSessionInput,
): Promise<DreamerSessionResult<{ token: string; session: DreamerSession }>> {
  const adminId = input.adminId.trim();
  if (adminId === "") {
    return failure("validation", "缺少管理员身份。");
  }

  const pageId = idSchema.safeParse(input.pageId);
  if (!pageId.success) {
    return failure("validation", `pageId 无效：${pageId.error.issues[0]?.message ?? "格式不正确"}`);
  }

  const blockId = idSchema.safeParse(input.blockId);
  if (!blockId.success) {
    return failure("validation", `blockId 无效：${blockId.error.issues[0]?.message ?? "格式不正确"}`);
  }

  const content = validateContent(input.content);
  if (content === null) {
    return failure("validation", "content 必须是字符串且不超过大小上限。");
  }

  const now = input.now ?? new Date();
  const createdAt = now.toISOString();
  const session: DreamerSession = {
    adminId,
    pageId: pageId.data,
    blockId: blockId.data,
    content,
    revision: 1,
    createdAt,
    updatedAt: createdAt,
    expiresAt: new Date(now.getTime() + DREAMER_SESSION_TTL_MS).toISOString(),
  };

  const token = randomBytes(32).toString("base64url");

  try {
    await writeSessionFile(token, session);
  } catch (error) {
    return failure(
      "storage",
      error instanceof Error ? error.message : "写入会话失败。",
    );
  }

  await maybePrune(now);

  return { ok: true, data: { token, session } };
}

export type GetDreamerSessionInput = {
  token: string;
  adminId: string;
  now?: Date;
};

/**
 * 读取一个会话。令牌非法、文件不存在、已过期或不属于当前管理员都按失败返回。
 *
 * 过期文件在读取时删除；属于其他管理员时返回 `forbidden`，不泄露会话内容。
 */
export async function getDreamerSession(
  input: GetDreamerSessionInput,
): Promise<DreamerSessionResult<DreamerSession>> {
  if (!isDreamerSessionToken(input.token)) {
    return failure("not-found", "会话不存在或已过期。");
  }

  const outcome = await readSessionFile(input.token);

  if (outcome.kind === "missing") {
    return failure("not-found", "会话不存在或已过期。");
  }

  if (outcome.kind === "corrupt") {
    return failure("storage", `会话数据损坏：${outcome.message}`);
  }

  const { session } = outcome;

  if (session.adminId !== input.adminId) {
    return failure("forbidden", "无权访问该编辑会话。");
  }

  const now = input.now ?? new Date();
  if (Date.parse(session.expiresAt) <= now.getTime()) {
    await removeSessionFile(input.token).catch(() => {});
    return failure("expired", "编辑会话已过期。");
  }

  return { ok: true, data: session };
}

export type UpdateDreamerSessionInput = {
  token: string;
  adminId: string;
  content: string;
  expectedRevision: number;
  now?: Date;
};

/**
 * 更新会话内容。`expectedRevision` 必须等于当前版本，否则返回 `conflict` 并附带
 * 当前版本（`current`），让界面决定如何合并或重试。
 */
export async function updateDreamerSession(
  input: UpdateDreamerSessionInput,
): Promise<DreamerSessionResult<DreamerSession>> {
  if (!isDreamerSessionToken(input.token)) {
    return failure("not-found", "会话不存在或已过期。");
  }

  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1) {
    return failure("validation", "expectedRevision 必须是正整数。");
  }

  const content = validateContent(input.content);
  if (content === null) {
    return failure("validation", "content 必须是字符串且不超过大小上限。");
  }

  return withTokenLock(input.token, async () => {
    const outcome = await readSessionFile(input.token);

    if (outcome.kind === "missing") {
      return failure("not-found", "会话不存在或已过期。");
    }

    if (outcome.kind === "corrupt") {
      return failure("storage", `会话数据损坏：${outcome.message}`);
    }

    const { session } = outcome;

    if (session.adminId !== input.adminId) {
      return failure("forbidden", "无权访问该编辑会话。");
    }

    const now = input.now ?? new Date();

    if (Date.parse(session.expiresAt) <= now.getTime()) {
      await removeSessionFile(input.token).catch(() => {});
      return failure("expired", "编辑会话已过期。");
    }

    if (session.revision !== input.expectedRevision) {
      return failure("conflict", "会话内容已被其他标签页更新。", {
        revision: session.revision,
        content: session.content,
        updatedAt: session.updatedAt,
      });
    }

    const next: DreamerSession = {
      ...session,
      content,
      revision: session.revision + 1,
      updatedAt: now.toISOString(),
    };

    try {
      await writeSessionFile(input.token, next);
    } catch (error) {
      return failure(
        "storage",
        error instanceof Error ? error.message : "写入会话失败。",
      );
    }

    return { ok: true, data: next };
  });
}

export type DeleteDreamerSessionInput = {
  token: string;
  adminId: string;
};

/** 主动结束并删除会话。 */
export async function deleteDreamerSession(
  input: DeleteDreamerSessionInput,
): Promise<DreamerSessionResult<{ deleted: true }>> {
  if (!isDreamerSessionToken(input.token)) {
    return failure("not-found", "会话不存在或已过期。");
  }

  return withTokenLock(input.token, async () => {
    const outcome = await readSessionFile(input.token);

    if (outcome.kind === "missing") {
      return failure("not-found", "会话不存在或已过期。");
    }

    if (outcome.kind === "corrupt") {
      await removeSessionFile(input.token).catch(() => {});
      return failure("storage", `会话数据损坏：${outcome.message}`);
    }

    if (outcome.session.adminId !== input.adminId) {
      return failure("forbidden", "无权访问该编辑会话。");
    }

    try {
      await removeSessionFile(input.token);
    } catch (error) {
      return failure(
        "storage",
        error instanceof Error ? error.message : "删除会话失败。",
      );
    }

    return { ok: true, data: { deleted: true } };
  });
}
