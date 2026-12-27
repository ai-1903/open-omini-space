import "server-only";

import { and, asc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { musicTracks, type MusicTrack } from "@/lib/db/schema";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/errors";
import { getCommittedSettingValue } from "@/lib/services/settings";

/**
 * 音乐舱的领域服务（0.40 · 预备）。
 *
 * 本轮只落数据与服务：前台播放器与后台编辑器后续再接。服务签名按接口目录定稿的
 * 五个动作给：list / create / update / delete / reorder。
 *
 *  权限语义：服务层不证明身份。 写操作由动作层过 `requireEditor()`；前台读取
 * 只返回 `enabled` 的曲目。
 */

export type MusicTrackView = {
  id: string;
  title: string;
  artist: string | null;
  album: string | null;
  audioUrl: string;
  cover: string | null;
  /** 歌词（LRC 文本）。空串表示无歌词。 */
  lyrics: string;
  /** 时长（秒）。0 = 未知。 */
  durationSeconds: number;
  sortOrder: number;
  enabled: boolean;
  updatedAt: Date;
};

export type MusicTrackDraft = {
  title: string;
  artist?: string | null;
  album?: string | null;
  audioUrl: string;
  cover?: string | null;
  /** 歌词（LRC 文本）。上限 100000 字符；不做语法强校验。 */
  lyrics?: string;
  durationSeconds?: number;
  sortOrder?: number;
  enabled?: boolean;
};

/* 校验                                                                        */

/**
 * 公开地址：站内路径或 http(s)。与旅迹封面同一条口径 —— 不探测可播性，播放失败由
 * 前台处理。
 */
const mediaUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine(
    (value) => value.startsWith("/") || /^https?:\/\//i.test(value),
    "地址需要是站内路径或 http(s) 地址。",
  );

const draftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().max(200).nullish(),
  album: z.string().trim().max(200).nullish(),
  audioUrl: mediaUrlSchema,
  cover: mediaUrlSchema.nullish(),
  /*
    歌词按文本保存。长度上限与数据库列注释一致（100000 字符）：超长请求在写入侧
    直接拒掉，而不是等到列溢出或前台渲染时才发现。
  */
  lyrics: z.string().max(100_000).default(""),
  /*
    上限 24 小时：一首曲目不可能更长，而一个被改过的请求不该能写进一个巨大的整数。
    0 是「未知」，不是错误 —— 前台按「未知」显示，不显示 00:00。
  */
  durationSeconds: z.number().int().min(0).max(86_400).default(0),
  sortOrder: z.number().int().min(-100_000).max(100_000).default(0),
  enabled: z.boolean().default(true),
});

const patchSchema = draftSchema.partial();

/* 投影                                                                        */

function toView(row: MusicTrack): MusicTrackView {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    album: row.album,
    audioUrl: row.audioUrl,
    cover: row.cover,
    lyrics: row.lyrics,
    durationSeconds: row.durationSeconds,
    sortOrder: row.sortOrder,
    enabled: row.enabled,
    updatedAt: row.updatedAt,
  };
}

/* 显示配置                                                                     */

export type MusicDisplayConfig = {
  enabled: boolean;
  searchApp: boolean;
  searchContent: boolean;
  homePanel: boolean;
  sitePlayer: boolean;
};

/**
 * 前台展示所需的音乐舱设置（读已发布版本）。
 *
 * 五个键此前无读取方；本函数一次读齐，供服务端组件判断是否渲染首页面板、
 * 是否保留全站播放器，以及搜索接入时使用。
 */
export async function getMusicDisplayConfig(): Promise<MusicDisplayConfig> {
  const [enabled, searchApp, searchContent, homePanel, sitePlayer] =
    await Promise.all([
      getCommittedSettingValue<boolean>("apps.music.enabled", false),
      getCommittedSettingValue<boolean>("apps.music.searchApp", true),
      getCommittedSettingValue<boolean>("apps.music.searchContent", true),
      getCommittedSettingValue<boolean>("apps.music.homePanel", true),
      getCommittedSettingValue<boolean>("apps.music.sitePlayer", false),
    ]);

  return { enabled, searchApp, searchContent, homePanel, sitePlayer };
}

/* 读写                                                                        */

/** 曲目列表。后台取全部，前台传 `enabledOnly: true`。 */
export async function listMusicTracks(input?: {
  enabledOnly?: boolean;
}): Promise<MusicTrackView[]> {
  const rows = await db
    .select()
    .from(musicTracks)
    .where(input?.enabledOnly ? eq(musicTracks.enabled, true) : undefined)
    .orderBy(asc(musicTracks.sortOrder), asc(musicTracks.id));

  return rows.map(toView);
}

/** 按 id 取一条曲目（控制台详情）。未找到返回 null。 */
export async function getMusicTrack(input: {
  by: { id: string };
}): Promise<MusicTrackView | null> {
  const [row] = await db
    .select()
    .from(musicTracks)
    .where(eq(musicTracks.id, input.by.id))
    .limit(1);

  return row ? toView(row) : null;
}

/**
 * 控制台曲目列表：搜索与分页。
 *
 * 与 `listMusicTracks` 的分工：该函数供数据契约（前台播放器，只取启用项、不分页），
 * 本函数供控制台（含禁用项、可搜索、游标分页）。两者都保留，避免同一语义出现第二个
 * 入口：契约读分页列表会拿到不该公开的禁用曲目。
 *
 * 游标不透明，按 `(sortOrder asc, id asc)` 定位；调用方只能把 `nextCursor` 原样回传。
 */
export async function listMusicTracksPage(input?: {
  matching?: string;
  limit?: number;
  cursor?: string | null;
}): Promise<{ items: MusicTrackView[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(input?.limit ?? 20, 1), 100);
  const keyword = input?.matching?.trim();
  const position = decodeMusicCursor(input?.cursor);

  const clauses: SQL<unknown>[] = [];

  if (keyword) {
    clauses.push(
      or(
        ilike(musicTracks.title, `%${keyword}%`),
        ilike(musicTracks.artist, `%${keyword}%`),
        ilike(musicTracks.album, `%${keyword}%`),
      ) as SQL<unknown>,
    );
  }

  if (position) {
    clauses.push(
      sql`(${musicTracks.sortOrder}, ${musicTracks.id}) > (${Number(position.key)}::integer, ${position.id}::uuid)`,
    );
  }

  const rows = await db
    .select()
    .from(musicTracks)
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(asc(musicTracks.sortOrder), asc(musicTracks.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: pageRows.map(toView),
    nextCursor:
      hasMore && pageRows.length > 0
        ? encodeMusicCursor(pageRows[pageRows.length - 1])
        : null,
  };
}

const MUSIC_CURSOR_PREFIX = "m1";

function encodeMusicCursor(row: MusicTrack): string {
  return Buffer.from(
    JSON.stringify({
      v: MUSIC_CURSOR_PREFIX,
      key: String(row.sortOrder).padStart(12, "0"),
      id: row.id,
    }),
  ).toString("base64url");
}

function decodeMusicCursor(
  cursor: string | null | undefined,
): { key: string; id: string } | null {
  if (cursor === null || cursor === undefined) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as { v?: unknown; key?: unknown; id?: unknown };

    if (
      parsed.v !== MUSIC_CURSOR_PREFIX ||
      typeof parsed.key !== "string" ||
      typeof parsed.id !== "string"
    ) {
      throw new Error("bad cursor shape");
    }

    return { key: parsed.key, id: parsed.id };
  } catch {
    throw new Error("分页游标无效。");
  }
}

export async function createMusicTrack(
  draft: MusicTrackDraft,
): Promise<ActionResult<MusicTrackView>> {
  const parsed = draftSchema.safeParse(draft);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;
  const [row] = await db
    .insert(musicTracks)
    .values({
      title: data.title,
      artist: data.artist ?? null,
      album: data.album ?? null,
      audioUrl: data.audioUrl,
      cover: data.cover ?? null,
      lyrics: data.lyrics,
      durationSeconds: data.durationSeconds,
      sortOrder: data.sortOrder,
      enabled: data.enabled,
    })
    .returning();

  return ok(toView(row));
}

export async function updateMusicTrack(input: {
  id: string;
  patch: Partial<MusicTrackDraft>;
}): Promise<ActionResult<MusicTrackView>> {
  const parsed = patchSchema.safeParse(input.patch);
  if (!parsed.success) return validationFailure(parsed.error);

  const [current] = await db
    .select()
    .from(musicTracks)
    .where(eq(musicTracks.id, input.id))
    .limit(1);

  if (!current) return fail("NOT_FOUND", "曲目不存在。");

  const patch = parsed.data;
  const [row] = await db
    .update(musicTracks)
    .set({
      title: patch.title ?? current.title,
      artist: patch.artist !== undefined ? patch.artist : current.artist,
      album: patch.album !== undefined ? patch.album : current.album,
      audioUrl: patch.audioUrl ?? current.audioUrl,
      cover: patch.cover !== undefined ? patch.cover : current.cover,
      lyrics: patch.lyrics !== undefined ? patch.lyrics : current.lyrics,
      durationSeconds: patch.durationSeconds ?? current.durationSeconds,
      sortOrder: patch.sortOrder ?? current.sortOrder,
      enabled: patch.enabled ?? current.enabled,
    })
    .where(eq(musicTracks.id, input.id))
    .returning();

  return ok(toView(row));
}

export async function deleteMusicTrack(
  id: string,
): Promise<ActionResult<void>> {
  const [row] = await db
    .delete(musicTracks)
    .where(eq(musicTracks.id, id))
    .returning({ id: musicTracks.id });

  if (!row) return fail("NOT_FOUND", "曲目不存在。");

  return ok();
}

/**
 * 按给定 id 顺序重排。
 *
 * 要求 `ids` 正好等于现有全部曲目 id 的一个排列：少一个会让漏掉的曲目停在旧序号上，
 * 与提交者看到的新顺序对不上；多一个则是客户端拿着过期列表提交。两种都按 VALIDATION
 * 拒绝，由界面重新拉取后再提交。
 *
 * 只在一个事务里写：重排到一半失败会留下一份部分换过序的列表，而该状态无界面能解释。
 */
export async function reorderMusicTracks(input: {
  ids: readonly string[];
}): Promise<ActionResult<void>> {
  const ids = [...new Set(input.ids)];

  const existing = await db
    .select({ id: musicTracks.id })
    .from(musicTracks)
    .orderBy(asc(musicTracks.sortOrder), asc(musicTracks.id));

  if (existing.length === 0 && ids.length === 0) return ok();

  const existingIds = new Set(existing.map((row) => row.id));
  const submitted = new Set(ids);

  const sameSet =
    existingIds.size === submitted.size &&
    [...existingIds].every((id) => submitted.has(id));

  if (!sameSet) {
    return fail("VALIDATION", "排序列表与现有曲目不一致。", {
      ids: ["排序列表与现有曲目不一致，请刷新后重试。"],
    });
  }

  await db.transaction(async (tx) => {
    for (const [index, id] of ids.entries()) {
      await tx
        .update(musicTracks)
        .set({ sortOrder: index })
        .where(eq(musicTracks.id, id));
    }
  });

  return ok();
}

/* 批量操作                                                                     */

/** 批量启用 / 停用曲目（全量 id 校验，事务）。 */
export async function setMusicTracksEnabled(input: {
  ids: readonly string[];
  enabled: boolean;
}): Promise<ActionResult<{ updated: number }>> {
  const existing = await db.select({ id: musicTracks.id }).from(musicTracks);
  const existingIds = new Set(existing.map((row) => row.id));
  const incoming = [...new Set(input.ids)];

  if (incoming.length === 0 || incoming.length !== input.ids.length) {
    return fail("VALIDATION", "批量操作至少选择一条记录且不能重复。");
  }

  if (incoming.some((id) => !existingIds.has(id))) {
    return fail("VALIDATION", "所选记录中有不存在的项。");
  }

  await db.transaction(async (tx) => {
    for (const id of incoming) {
      await tx
        .update(musicTracks)
        .set({ enabled: input.enabled })
        .where(eq(musicTracks.id, id));
    }
  });

  return ok({ updated: incoming.length });
}

/** 批量删除曲目（全量 id 校验，事务）。 */
export async function deleteMusicTracks(input: {
  ids: readonly string[];
}): Promise<ActionResult<{ updated: number }>> {
  const existing = await db.select({ id: musicTracks.id }).from(musicTracks);
  const existingIds = new Set(existing.map((row) => row.id));
  const incoming = [...new Set(input.ids)];

  if (incoming.length === 0 || incoming.length !== input.ids.length) {
    return fail("VALIDATION", "批量操作至少选择一条记录且不能重复。");
  }

  if (incoming.some((id) => !existingIds.has(id))) {
    return fail("VALIDATION", "所选记录中有不存在的项。");
  }

  await db.transaction(async (tx) => {
    for (const id of incoming) {
      await tx.delete(musicTracks).where(eq(musicTracks.id, id));
    }
  });

  return ok({ updated: incoming.length });
}
