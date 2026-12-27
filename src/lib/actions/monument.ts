"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  createMonumentEntry as createMonumentEntryInService,
  deleteMonumentEntries as deleteMonumentEntriesInService,
  deleteMonumentEntry as deleteMonumentEntryInService,
  listMonumentEntries,
  setMonumentEntriesEnabled as setMonumentEntriesEnabledInService,
  updateMonumentEntry as updateMonumentEntryInService,
  type MonumentDraft,
  type MonumentEntryView,
} from "@/lib/services/monument";

/**
 * The Monument 的 Server Actions。
 *
 * 三件事：入口 `requireEditor()`、委托服务层（校验与不变量在该侧）、让控制台列表
 * 失效。字段级错误由服务层的 zod schema 以 `fieldErrors` 返回。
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

function invalidateMonument(): void {
  revalidatePath("/dashboard/monument");
}

export async function fetchMonumentEntries(input: {
  matching?: string;
}): Promise<ActionResult<MonumentEntryView[]>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const matching = asOptionalString(asRecord(input)?.matching, 200);
  if (matching === null) return fail("VALIDATION", "搜索词无效。");

  return ok(await listMonumentEntries({ matching }));
}

export async function createMonumentEntry(input: {
  with?: unknown;
}): Promise<ActionResult<MonumentEntryView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const draft = asRecord(asRecord(input)?.with);
  if (!draft) return fail("VALIDATION", "参数无效。");

  // 服务层用 zod 校验草稿；此处的断言只用于通过类型检查。
  const result = await createMonumentEntryInService(draft as MonumentDraft);
  if (!result.ok) return result;

  invalidateMonument();
  return result;
}

export async function updateMonumentEntry(input: {
  for?: string;
  with?: unknown;
}): Promise<ActionResult<MonumentEntryView>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  const id = asOptionalString(options?.for, 100);
  const patch = asRecord(options?.with);

  if (id === null || id === undefined || !patch) {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await updateMonumentEntryInService({
    id,
    patch: patch as Partial<MonumentDraft>,
  });
  if (!result.ok) return result;

  invalidateMonument();
  return result;
}

export async function deleteMonumentEntry(input: {
  for?: string;
}): Promise<ActionResult<void>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const id = asOptionalString(asRecord(input)?.for, 100);
  if (id === null || id === undefined) {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await deleteMonumentEntryInService(id);
  if (!result.ok) return result;

  invalidateMonument();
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

export async function setMonumentEntriesEnabled(input: {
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

  const result = await setMonumentEntriesEnabledInService({
    ids,
    enabled: options.to,
  });
  if (!result.ok) return result;

  invalidateMonument();
  return result;
}

export async function deleteMonumentEntries(input: {
  for?: unknown;
}): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const ids = asBatchIds(asRecord(input)?.for);
  if (ids === null) return fail("VALIDATION", "参数无效。");

  const result = await deleteMonumentEntriesInService({ ids });
  if (!result.ok) return result;

  invalidateMonument();
  return result;
}
