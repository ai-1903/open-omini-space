"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { publishRealtimeEvent } from "@/lib/realtime/bus";
import type { TravelHeroSettings } from "@/lib/settings/travel-hero";
import {
  getTravelHeroConfig,
  listTravelBindingOptions,
  listWitnessTargets,
  saveTravelHeroSettings,
} from "@/lib/services/travel";
import {
  createTravelRecord as createTravelRecordInService,
  createTravelWitness as createTravelWitnessInService,
  deleteTravelRecord as deleteTravelRecordInService,
  deleteTravelRecords as deleteTravelRecordsInService,
  deleteTravelWitness as deleteTravelWitnessInService,
  getTravelRecord,
  listTravelRecords,
  listTravelWitnesses,
  setTravelRecordsPublished as setTravelRecordsPublishedInService,
  updateTravelRecord as updateTravelRecordInService,
  updateTravelWitness as updateTravelWitnessInService,
  type TravelRecordDraft,
  type TravelRecordView,
  type TravelWitnessDraft,
  type TravelWitnessResolved,
  type TravelWitnessTargetKind,
  type TravelWitnessView,
} from "@/lib/services/travel";

/**
 * 旅闻纪行的 Server Actions。
 *
 * 旅迹与见证各自有独立 CRUD：见证可以先存在、之后再绑定到某条旅迹上（服务层允许
 * `trackId` 为空）。权限、缓存失效与「薄壳」边界与页面该组一致。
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

/** 游标只能原样回传上一次结果；篡改过的游标是预期失败，不该变成 500。 */
function isInvalidCursorError(error: unknown): boolean {
  return error instanceof Error && error.message.includes("游标");
}

function invalidateTravel(): void {
  revalidatePath("/dashboard/travel");
}

/* 旅迹                                                                        */

export async function fetchTravelRecords(input: {
  matching?: string;
  limit?: number;
  cursor?: string;
}): Promise<ActionResult<{ items: TravelRecordView[]; nextCursor: string | null }>> {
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

  try {
    return ok(await listTravelRecords({ matching, limit, cursor: cursor ?? null }));
  } catch (error) {
    if (isInvalidCursorError(error)) return fail("VALIDATION", "分页游标无效。");
    throw error;
  }
}

export async function fetchTravelRecord(input: {
  by?: { id?: string };
}): Promise<ActionResult<TravelRecordView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const id = asOptionalString(asRecord(asRecord(input)?.by)?.id, 100);
  if (id === null || id === undefined) {
    return fail("VALIDATION", "参数无效。");
  }

  const row = await getTravelRecord({ by: { id } });
  if (!row) return fail("NOT_FOUND", "旅迹不存在。");

  return ok(row);
}

export async function createTravelRecord(input: {
  with?: unknown;
}): Promise<ActionResult<TravelRecordView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const draft = asRecord(asRecord(input)?.with);
  if (!draft) return fail("VALIDATION", "参数无效。");

  const result = await createTravelRecordInService(draft as TravelRecordDraft);
  if (!result.ok) return result;

  invalidateTravel();
  return result;
}

export async function updateTravelRecord(input: {
  for?: string;
  with?: unknown;
}): Promise<ActionResult<TravelRecordView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  const id = asOptionalString(options?.for, 100);
  const patch = asRecord(options?.with);
  if (id === null || id === undefined || !patch) {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await updateTravelRecordInService({
    id,
    patch: patch as Partial<TravelRecordDraft>,
  });
  if (!result.ok) return result;

  invalidateTravel();
  return result;
}

export async function deleteTravelRecord(input: {
  for?: string;
}): Promise<ActionResult<void>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const id = asOptionalString(asRecord(input)?.for, 100);
  if (id === null || id === undefined) {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await deleteTravelRecordInService(id);
  if (!result.ok) return result;

  invalidateTravel();
  return result;
}

/* 见证                                                                        */

export async function fetchTravelWitnesses(input: {
  for?: string;
}): Promise<ActionResult<TravelWitnessResolved[]>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const trackId = asOptionalString(asRecord(input)?.for, 100);
  if (trackId === null) return fail("VALIDATION", "参数无效。");

  return ok(await listTravelWitnesses({ forTrackId: trackId }));
}

/** 候选列表项。服务层已拼好前台地址，动作层不做二次拼装。 */
export type WitnessTargetOption = {
  kind: TravelWitnessTargetKind;
  id: string;
  title: string;
  href: string;
  cover: string | null;
  publishedAt: string | null;
};

/**
 * 见证「关联对象选择器」的候选列表。
 *
 * 只读接口：编辑器在关联文章、随笔或瞬息时用于取候选，返回服务层拼好的前台地址。
 * 只返回已发布内容（选中草稿会让前台关联块指向 404），按发布时间倒序，单次上限 50。
 */
export async function fetchWitnessTargets(input: {
  in?: TravelWitnessTargetKind;
  matching?: string;
  limit?: number;
}): Promise<ActionResult<WitnessTargetOption[]>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input) ?? {};
  const kind = options.in;
  if (kind !== "article" && kind !== "moment" && kind !== "essay") {
    return fail("VALIDATION", "关联类型无效。");
  }

  const matching = asOptionalString(options.matching, 200);
  if (matching === null) return fail("VALIDATION", "搜索词无效。");

  const limit = options.limit;
  if (
    limit !== undefined &&
    (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 50)
  ) {
    return fail("VALIDATION", "数量无效。");
  }

  const rows = await listWitnessTargets({ in: kind, matching, limit });

  return ok(
    rows.map((row) => ({
      kind: row.kind,
      id: row.id,
      title: row.title,
      href: row.href,
      cover: row.cover,
      publishedAt: row.publishedAt,
    })),
  );
}

export async function createTravelWitness(input: {
  with?: unknown;
}): Promise<ActionResult<TravelWitnessView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const draft = asRecord(asRecord(input)?.with);
  if (!draft) return fail("VALIDATION", "参数无效。");

  const result = await createTravelWitnessInService(draft as TravelWitnessDraft);
  if (!result.ok) return result;

  invalidateTravel();
  return result;
}

export async function updateTravelWitness(input: {
  for?: string;
  with?: unknown;
}): Promise<ActionResult<TravelWitnessView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  const id = asOptionalString(options?.for, 100);
  const patch = asRecord(options?.with);
  if (id === null || id === undefined || !patch) {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await updateTravelWitnessInService({
    id,
    patch: patch as Partial<TravelWitnessDraft>,
  });
  if (!result.ok) return result;

  invalidateTravel();
  return result;
}

export async function deleteTravelWitness(input: {
  for?: string;
}): Promise<ActionResult<void>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const id = asOptionalString(asRecord(input)?.for, 100);
  if (id === null || id === undefined) {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await deleteTravelWitnessInService(id);
  if (!result.ok) return result;

  invalidateTravel();
  return result;
}

/* 每票绑定：候选选择器                                                     */

/** 绑定候选：分类或随笔专辑。 */
export type TravelBindingOption = {
  id: string;
  slug: string;
  name: string;
};

export type TravelBindingOptions = {
  categories: TravelBindingOption[];
  essayTopics: TravelBindingOption[];
};

/**
 * 旅迹编辑表单「每票绑定」的候选列表。
 *
 * 只读接口：返回全部分类与随笔专辑供选择 id，绑定关系存在旅迹自身字段上，取内容
 * 由服务端按票字段过滤。转调服务层，动作层不做二次查询。
 */
export async function fetchTravelBindingOptions(input: {
  in?: "editor";
} = {}): Promise<ActionResult<TravelBindingOptions>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const scope = asRecord(input)?.in;
  if (scope !== undefined && scope !== "editor") {
    return fail("VALIDATION", "读取范围无效。");
  }

  return ok(await listTravelBindingOptions());
}

/* 页面设计：旅闻顶部看板                                                       */

/**
 * 旅闻 App「页面设计」用的看板设置读取。
 *
 * 与前台展示同源（`getTravelHeroConfig()` 读已发布值）；只是把入口放在控制台，
 * 由页面设计页调用。
 */
export async function fetchTravelHero(input: {
  in?: "dashboard";
} = {}): Promise<ActionResult<TravelHeroSettings>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const scope = asRecord(input)?.in;
  if (scope !== undefined && scope !== "dashboard") {
    return fail("VALIDATION", "读取范围无效。");
  }

  return ok(await getTravelHeroConfig());
}

/**
 * 保存看板设置。只写提交了的键；返回保存后的完整设置。
 *
 * 校验与存储都在服务层按注册表描述符完成（含未知键与字段错误），动作层只做鉴权、
 * 入参形状检查与缓存/实时刷新。
 */
export async function saveTravelHero(input: {
  with?: unknown;
}): Promise<ActionResult<TravelHeroSettings>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const patch = asRecord(asRecord(input)?.with);
  if (!patch) return fail("VALIDATION", "参数无效。");

  const result = await saveTravelHeroSettings(patch as Partial<TravelHeroSettings>);
  if (!result.ok) return result;

  revalidatePath("/travel");
  publishRealtimeEvent({
    topic: "settings",
    behavior: "refresh",
    message: "站点设置已更新",
  });

  return ok(result.data);
}

function asBatchIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;

  const ids = value.map((id) => (typeof id === "string" ? id.trim() : ""));

  if (ids.length === 0 || ids.some((id) => id === "" || id.length > 100)) {
    return null;
  }

  return ids;
}

export async function setTravelRecordsPublished(input: {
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

  const result = await setTravelRecordsPublishedInService({
    ids,
    published: options.to,
  });
  if (!result.ok) return result;

  invalidateTravel();
  return result;
}

export async function deleteTravelRecords(input: {
  for?: unknown;
}): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const ids = asBatchIds(asRecord(input)?.for);
  if (ids === null) return fail("VALIDATION", "参数无效。");

  const result = await deleteTravelRecordsInService({ ids });
  if (!result.ok) return result;

  invalidateTravel();
  return result;
}
