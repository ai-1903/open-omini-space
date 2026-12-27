"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  createMusicTrack as createMusicTrackInService,
  deleteMusicTracks as deleteMusicTracksInService,
  deleteMusicTrack as deleteMusicTrackInService,
  listMusicTracksPage,
  reorderMusicTracks as reorderMusicTracksInService,
  setMusicTracksEnabled as setMusicTracksEnabledInService,
  updateMusicTrack as updateMusicTrackInService,
  type MusicTrackDraft,
  type MusicTrackView,
} from "@/lib/services/music";

/**
 * 音乐舱的 Server Actions。
 *
 * 每个动作三件事：入口 requireEditor() 鉴权、委托服务层（校验与落库在此处）、
 * 让控制台路径失效。可以预期的失败以 ActionResult 返回。
 *
 * 前台播放器读取走数据契约 musicTrack（仅启用曲目），不经过动作，同一语义不设
 * 第二入口。控制台列表走分页查询，游标不透明、只能原样回传。
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asOptionalString(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || value.length > max) return null;
  return value;
}

function invalidateMusic(): void {
  revalidatePath("/dashboard/music");
}

export async function fetchMusicTracks(input: {
  matching?: string;
  limit?: number;
  cursor?: string;
} = {}): Promise<ActionResult<{ items: MusicTrackView[]; nextCursor: string | null }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input) ?? {};
  const matching = asOptionalString(options.matching, 200);
  const cursor = asOptionalString(options.cursor, 500);
  if (matching === null || cursor === null) {
    return fail("VALIDATION", "参数无效。");
  }

  const limit = options.limit;
  if (
    limit !== undefined &&
    (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100)
  ) {
    return fail("VALIDATION", "每页数量无效。");
  }

  /*
    游标只能原样回传上一次结果；被改过的游标服务层会抛错。属于预期失败，
    映射成 VALIDATION，数据库不可用仍然往上抛。
  */
  try {
    return ok(await listMusicTracksPage({ matching, limit, cursor: cursor ?? null }));
  } catch (error) {
    if (error instanceof Error && error.message.includes("游标")) {
      return fail("VALIDATION", "分页游标无效。");
    }

    throw error;
  }
}

export async function createMusicTrack(input: {
  with?: unknown;
}): Promise<ActionResult<MusicTrackView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const draft = asRecord(asRecord(input)?.with);
  if (!draft) return fail("VALIDATION", "参数无效。");

  // 服务层用 zod 校验草稿字段；此处断言只用于通过类型检查。
  const result = await createMusicTrackInService(draft as MusicTrackDraft);
  if (!result.ok) return result;

  invalidateMusic();
  return result;
}

export async function updateMusicTrack(input: {
  for?: string;
  with?: unknown;
}): Promise<ActionResult<MusicTrackView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  const id = asOptionalString(options?.for, 100);
  const patch = asRecord(options?.with);
  if (id === null || id === undefined || !patch) {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await updateMusicTrackInService({
    id,
    patch: patch as Partial<MusicTrackDraft>,
  });
  if (!result.ok) return result;

  invalidateMusic();
  return result;
}

export async function deleteMusicTrack(input: {
  for?: string;
}): Promise<ActionResult<void>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const id = asOptionalString(asRecord(input)?.for, 100);
  if (id === null || id === undefined) {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await deleteMusicTrackInService(id);
  if (!result.ok) return result;

  invalidateMusic();
  return result;
}

export async function reorderMusicTracks(input: {
  with?: { ids?: unknown };
}): Promise<ActionResult<void>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const ids = asRecord(asRecord(input)?.with)?.ids;

  if (!Array.isArray(ids) || ids.length === 0) {
    return fail("VALIDATION", "排序列表无效。");
  }
  if (!ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= 100)) {
    return fail("VALIDATION", "排序列表无效。");
  }

  const result = await reorderMusicTracksInService({ ids });
  if (!result.ok) return result;

  invalidateMusic();
  return result;
}
function asBatchIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;

  const ids = value.map((id) => (typeof id === "string" ? id.trim() : ""));

  if (ids.length === 0 || ids.some((id) => id === "" || id.length > 100)) {
    return null;
  }

  return ids;
}

export async function setMusicTracksEnabled(input: {
  for?: unknown;
  to?: unknown;
}): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input) ?? {};
  const ids = asBatchIds(options.for);

  if (ids === null || typeof options.to !== "boolean") {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await setMusicTracksEnabledInService({
    ids,
    enabled: options.to,
  });
  if (!result.ok) return result;

  invalidateMusic();
  return result;
}

export async function deleteMusicTracks(input: {
  for?: unknown;
}): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const ids = asBatchIds(asRecord(input)?.for);
  if (ids === null) return fail("VALIDATION", "参数无效。");

  const result = await deleteMusicTracksInService({ ids });
  if (!result.ok) return result;

  invalidateMusic();
  return result;
}
