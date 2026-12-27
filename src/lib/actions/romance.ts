"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import {
  searchMovieCandidates,
  type RomanceMediaCandidate,
} from "@/lib/services/cloud/media";
import {
  exportRomanceData as exportRomanceDataInService,
  importRomanceData as importRomanceDataInService,
} from "@/lib/services/romance-data";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { publishRealtimeEvent } from "@/lib/realtime/bus";
import { getDescriptor } from "@/lib/settings/registry";
import {
  ROMANCE_DESIGN_KEYS,
  type RomanceDesignSettings,
} from "@/lib/settings/romance-design";
import { formSchemaFor } from "@/lib/settings/schema";
import { upsertSetting } from "@/lib/services/settings";
import {
  createRomanceEntry as createRomanceEntryInService,
  deleteRomanceEntries as deleteRomanceEntriesInService,
  deleteRomanceEntry as deleteRomanceEntryInService,
  getPublishedRomanceEntry,
  getRomanceDesignConfig,
  getRomanceEntry,
  getRomanceStats,
  listPublishedRomanceEntries,
  listRomanceEntries,
  ROMANCE_KINDS,
  setRomanceEntriesPublished as setRomanceEntriesPublishedInService,
  setRomanceEntryPublished as setRomanceEntryPublishedInService,
  reorderRomanceEntries as reorderRomanceEntriesInService,
  updateRomanceEntry as updateRomanceEntryInService,
  type RomanceEntryDraft,
  type RomanceEntrySummary,
  type RomanceEntryView,
  type RomanceStats,
} from "@/lib/services/romance";

/**
 * 浪漫绮绘的 Server Actions。
 *
 * 前台读取走数据契约；控制台列表与详情用上述动作（草稿只对 editor 可见）。
 * 写操作统一 `requireEditor()`，校验与不变量在服务层，字段错误原样透传。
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

function asKind(value: unknown): string | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return null;
  return (ROMANCE_KINDS as readonly string[]).includes(value) ? value : null;
}

function asLimit(value: unknown): number | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100) {
    return null;
  }
  return value;
}

function invalidateRomance(): void {
  revalidatePath("/dashboard/romance");
  revalidatePath("/romance");
}

/**
 * 读取范围。过滤器放在 `in` 对象里：公开读取按类型/状态/题材筛，后台读取支持
 * 关键词。两条路径的过滤能力不同，放在 `in` 上比摊平到顶层更难误用。
 */
type RomanceListScope =
  | "site"
  | "dashboard"
  | {
      scope: "site" | "dashboard";
      kind?: string;
      status?: string;
      genre?: string;
      platform?: string;
      videoSpec?: string;
    };

export async function fetchRomanceEntries(input: {
  in?: RomanceListScope;
  matching?: string;
  limit?: number;
  cursor?: string;
}): Promise<
  ActionResult<{ items: RomanceEntrySummary[]; nextCursor: string | null }>
> {
  const options = asRecord(input) ?? {};

  let mode: "site" | "dashboard" = "site";
  let kind: string | undefined;
  let status: string | undefined;
  let genre: string | undefined;
  let platform: string | undefined;
  let videoSpec: string | undefined;

  const scope = options.in;

  if (scope !== undefined) {
    if (typeof scope === "string") {
      if (scope !== "site" && scope !== "dashboard") {
        return fail("VALIDATION", "读取范围无效。");
      }
      mode = scope;
    } else {
      const record = asRecord(scope);
      if (!record || (record.scope !== "site" && record.scope !== "dashboard")) {
        return fail("VALIDATION", "读取范围无效。");
      }
      mode = record.scope;

      const parsedKind = asKind(record.kind);
      if (parsedKind === null) return fail("VALIDATION", "类型无效。");
      kind = parsedKind;

      const parsedStatus = asOptionalString(record.status, 40);
      if (parsedStatus === null) return fail("VALIDATION", "状态无效。");
      status = parsedStatus;

      const parsedGenre = asOptionalString(record.genre, 20);
      if (parsedGenre === null) return fail("VALIDATION", "题材无效。");
      genre = parsedGenre;

      const parsedPlatform = asOptionalString(record.platform, 32);
      if (parsedPlatform === null) return fail("VALIDATION", "平台无效。");
      platform = parsedPlatform;

      const parsedVideoSpec = asOptionalString(record.videoSpec, 32);
      if (parsedVideoSpec === null) return fail("VALIDATION", "规格无效。");
      videoSpec = parsedVideoSpec;
    }
  }

  const matching = asOptionalString(options.matching, 200);
  if (matching === null) return fail("VALIDATION", "搜索词无效。");

  const limit = asLimit(options.limit);
  if (limit === null) return fail("VALIDATION", "数量无效。");

  const cursor = asOptionalString(options.cursor, 500);
  if (cursor === null) return fail("VALIDATION", "游标无效。");

  if (mode === "dashboard") {
    const auth = await requireEditor();
    if (!auth.ok) return auth;

    if (genre !== undefined || platform !== undefined || videoSpec !== undefined) {
      return fail("VALIDATION", "后台读取不支持题材、平台或规格过滤。");
    }

    const page = await listRomanceEntries({
      kind: kind as RomanceEntryDraft["kind"] | undefined,
      status,
      matching,
      limit,
      cursor,
    });
    return ok(page);
  }

  if (matching !== undefined) {
    return fail("VALIDATION", "公开读取不支持关键词搜索。");
  }

  const page = await listPublishedRomanceEntries({
    kind: kind as RomanceEntryDraft["kind"] | undefined,
    status,
    genre,
    platform,
    videoSpec,
    limit,
    cursor,
  });
  return ok(page);
}

export async function fetchRomanceEntry(input: {
  for?: string;
  in?: "site" | "dashboard";
}): Promise<ActionResult<RomanceEntryView>> {
  const options = asRecord(input) ?? {};
  const id = asOptionalString(options.for, 100);
  if (id === null || id === undefined) return fail("VALIDATION", "参数无效。");

  if (options.in === "dashboard") {
    const auth = await requireEditor();
    if (!auth.ok) return auth;

    const row = await getRomanceEntry({ by: { id } });
    if (!row) return fail("NOT_FOUND", "记录不存在。");
    return ok(row);
  }

  if (options.in !== undefined && options.in !== "site") {
    return fail("VALIDATION", "读取范围无效。");
  }

  const row = await getPublishedRomanceEntry({ by: { id } });
  if (!row) return fail("NOT_FOUND", "记录不存在。");
  return ok(row);
}

export async function fetchRomanceStats(input: {
  in?: "dashboard";
} = {}): Promise<ActionResult<RomanceStats>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const scope = asRecord(input)?.in;
  if (scope !== undefined && scope !== "dashboard") {
    return fail("VALIDATION", "读取范围无效。");
  }

  return ok(await getRomanceStats());
}

/**
 * TMDB 影视检索，供后台表单挑选作品。
 *
 * 只接 movie；参数在本层校验，检索与字段映射在云集成域服务。语言跟随站点声明语言，
 * 由服务层读取。上游限流映射成 RATE_LIMITED，其余依赖失败沿用 UNKNOWN。
 */
export async function searchRomanceMedia(input: {
  matching: string;
}): Promise<ActionResult<{ items: RomanceMediaCandidate[] }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const raw = asRecord(input)?.matching;
  const matching = typeof raw === "string" ? raw.trim() : "";

  if (matching.length < 1 || matching.length > 120) {
    return fail("VALIDATION", "检索词长度需在 1 到 120 个字符之间。");
  }

  const result = await searchMovieCandidates({ matching });
  if (!result.ok) {
    return result.code === "rate-limited"
      ? fail("RATE_LIMITED", result.message)
      : fail("UNKNOWN", result.message);
  }

  return ok(result.data);
}

export type { RomanceMediaCandidate } from "@/lib/services/cloud/media";

export async function createRomanceEntry(input: {
  with?: unknown;
}): Promise<ActionResult<RomanceEntryView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const draft = asRecord(asRecord(input)?.with);
  if (!draft) return fail("VALIDATION", "参数无效。");

  const result = await createRomanceEntryInService(draft as RomanceEntryDraft);
  if (!result.ok) return result;

  invalidateRomance();
  return result;
}

export async function updateRomanceEntry(input: {
  for?: string;
  with?: unknown;
}): Promise<ActionResult<RomanceEntryView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input) ?? {};
  const id = asOptionalString(options.for, 100);
  const patch = asRecord(options.with);
  if (id === null || id === undefined || !patch) {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await updateRomanceEntryInService({
    id,
    patch: patch as Partial<RomanceEntryDraft>,
  });
  if (!result.ok) return result;

  invalidateRomance();
  return result;
}

export async function deleteRomanceEntry(input: {
  for?: string;
}): Promise<ActionResult<void>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const id = asOptionalString(asRecord(input)?.for, 100);
  if (id === null || id === undefined) return fail("VALIDATION", "参数无效。");

  const result = await deleteRomanceEntryInService(id);
  if (!result.ok) return result;

  invalidateRomance();
  return result;
}

export async function setRomanceEntryPublished(input: {
  for?: string;
  to?: boolean;
}): Promise<ActionResult<RomanceEntryView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input) ?? {};
  const id = asOptionalString(options.for, 100);
  if (id === null || id === undefined || typeof options.to !== "boolean") {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await setRomanceEntryPublishedInService({
    id,
    published: options.to,
  });
  if (!result.ok) return result;

  invalidateRomance();
  return result;
}

export async function reorderRomanceEntries(input: {
  with?: unknown;
}): Promise<ActionResult<void>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const ids = asRecord(asRecord(input)?.with)?.ids;

  if (
    !Array.isArray(ids) ||
    ids.some((id) => typeof id !== "string" || id.length === 0 || id.length > 100)
  ) {
    return fail("VALIDATION", "排序列表无效。");
  }

  const result = await reorderRomanceEntriesInService({ ids });
  if (!result.ok) return result;

  invalidateRomance();
  return result;
}

/* 页面设计                                                                     */

const DESIGN_FIELDS = Object.keys(ROMANCE_DESIGN_KEYS) as Array<
  keyof RomanceDesignSettings
>;

function isDesignField(value: string): value is keyof RomanceDesignSettings {
  return (DESIGN_FIELDS as string[]).includes(value);
}

/**
 * 浪漫绮绘「页面设计」读取。
 *
 * 与前台展示同源（`getRomanceDesignConfig()` 读已发布值）；只服务 App 内设计页。
 */
export async function fetchRomanceDesign(input: {
  in?: "dashboard";
} = {}): Promise<ActionResult<RomanceDesignSettings>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const scope = asRecord(input)?.in;
  if (scope !== undefined && scope !== "dashboard") {
    return fail("VALIDATION", "读取范围无效。");
  }

  return ok(await getRomanceDesignConfig());
}

/**
 * 保存页面设计。只写提交了的键，返回保存后的完整设置。
 *
 * 校验与存储按设置注册表的描述符来：值模式走 `formSchemaFor`，写回时带注册表的
 * 分组、说明与暴露域，与设置页表单使用同一套规则。
 */
export async function saveRomanceDesign(input: {
  with?: unknown;
}): Promise<ActionResult<RomanceDesignSettings>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const patch = asRecord(asRecord(input)?.with);
  if (!patch) return fail("VALIDATION", "参数无效。");

  const fieldErrors: Record<string, string[]> = {};
  const accepted: Array<{
    field: keyof RomanceDesignSettings;
    key: string;
    value: unknown;
  }> = [];

  for (const [field, raw] of Object.entries(patch)) {
    if (!isDesignField(field)) {
      fieldErrors[field] = ["未知的设计项。"];
      continue;
    }

    const key = ROMANCE_DESIGN_KEYS[field];
    const descriptor = getDescriptor(key);

    if (!descriptor) {
      fieldErrors[field] = ["该设计项未在注册表中登记。"];
      continue;
    }

    const schema = formSchemaFor(descriptor);

    if (!schema) {
      fieldErrors[field] = ["该设计项不支持写入。"];
      continue;
    }

    if (typeof raw !== "string") {
      fieldErrors[field] = ["值类型不正确。"];
      continue;
    }

    const parsed = schema.safeParse(raw);

    if (!parsed.success) {
      fieldErrors[field] = parsed.error.issues.map((issue) => issue.message);
      continue;
    }

    accepted.push({ field, key, value: parsed.data });
  }

  if (Object.keys(fieldErrors).length > 0) {
    return fail("VALIDATION", "请检查已标出的字段。", fieldErrors);
  }

  if (accepted.length === 0) {
    return fail("VALIDATION", "未提交任何字段。");
  }

  for (const entry of accepted) {
    const descriptor = getDescriptor(entry.key);

    if (!descriptor) return fail("VALIDATION", "该设计项未在注册表中登记。");

    const result = await upsertSetting({
      key: entry.key,
      value: entry.value as never,
      category: descriptor.group,
      description: descriptor.description,
      exposure: descriptor.exposure,
    });

    if (!result.ok) return result;
  }

  revalidatePath("/romance");
  revalidatePath("/dashboard/romance/design");
  publishRealtimeEvent({
    topic: "settings",
    behavior: "refresh",
    message: "站点设置已更新",
  });

  return ok(await getRomanceDesignConfig());
}
function asBatchIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;

  const ids = value.map((id) => (typeof id === "string" ? id.trim() : ""));

  if (ids.length === 0 || ids.some((id) => id === "" || id.length > 100)) {
    return null;
  }

  return ids;
}

export async function setRomanceEntriesPublished(input: {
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

  const result = await setRomanceEntriesPublishedInService({
    ids,
    published: options.to,
  });
  if (!result.ok) return result;

  invalidateRomance();
  return result;
}

export async function deleteRomanceEntries(input: {
  for?: unknown;
}): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const ids = asBatchIds(asRecord(input)?.for);
  if (ids === null) return fail("VALIDATION", "参数无效。");

  const result = await deleteRomanceEntriesInService({ ids });
  if (!result.ok) return result;

  invalidateRomance();
  return result;
}

/* 数据 App                                                                     */

const IMPORT_MAX_BYTES = 2_000_000;
const IMPORT_MAX_ENTRIES = 2000;

/**
 * 导出文娱数据为 betaDevuki media-log 结构（对象键=标题）。
 *
 * 不传 kind 时返回四种类型的文件；传了则只返回该类型。结构转换在服务层，动作层
 * 只做鉴权与 kind 校验。
 */
export async function exportRomanceData(input: {
  in?: "dashboard" | { scope: "dashboard"; kind?: string };
}): Promise<ActionResult<Partial<Record<string, Record<string, unknown>>>>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const scope = asRecord(input)?.in;
  let kind: string | undefined;

  if (typeof scope === "string") {
    if (scope !== "dashboard") return fail("VALIDATION", "读取范围无效。");
  } else if (scope !== undefined) {
    const record = asRecord(scope);

    if (!record || record.scope !== "dashboard") {
      return fail("VALIDATION", "读取范围无效。");
    }

    const parsedKind = asKind(record.kind);
    if (parsedKind === null) return fail("VALIDATION", "类型无效。");
    kind = parsedKind;
  }

  return exportRomanceDataInService({
    kind: kind as RomanceEntryDraft["kind"] | undefined,
  }) as Promise<ActionResult<Partial<Record<string, Record<string, unknown>>>>>;
}

/**
 * 从 betaDevuki media-log 结构导入记录（默认未发布）。
 *
 * 载荷可传对象或 JSON 字符串；动作层限制体积与条目数，字段校验与映射在服务层，
 * 逐条错误带 index 返回。
 */
export async function importRomanceData(input: {
  in?: "dashboard";
  with?: unknown;
}): Promise<ActionResult<{ imported: number; skipped: number; errors: Array<{ index: number; field?: string; message: string }> }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input) ?? {};

  if (options.in !== undefined && options.in !== "dashboard") {
    return fail("VALIDATION", "读取范围无效。");
  }

  const payloadOptions = asRecord(options.with);
  if (!payloadOptions) return fail("VALIDATION", "参数无效。");

  const kind = asKind(payloadOptions.kind);
  if (kind === undefined || kind === null) {
    return fail("VALIDATION", "类型无效。");
  }

  let payload: unknown;

  if (typeof payloadOptions.payload === "string") {
    if (payloadOptions.payload.length > IMPORT_MAX_BYTES) {
      return fail("VALIDATION", "导入内容过大。");
    }

    try {
      payload = JSON.parse(payloadOptions.payload);
    } catch {
      return fail("VALIDATION", "导入内容不是合法 JSON。");
    }
  } else {
    payload = payloadOptions.payload;
  }

  const record = asRecord(payload);

  if (!record) {
    return fail("VALIDATION", "导入内容需要一个以标题为键的对象。");
  }

  if (JSON.stringify(record).length > IMPORT_MAX_BYTES) {
    return fail("VALIDATION", "导入内容过大。");
  }

  if (Object.keys(record).length > IMPORT_MAX_ENTRIES) {
    return fail("VALIDATION", "导入条目过多。");
  }

  return importRomanceDataInService({
    kind: kind as RomanceEntryDraft["kind"],
    payload: record,
  });
}
