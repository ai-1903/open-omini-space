"use server";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  listAggregateTaxonomy,
  resolveAggregatePickerItems,
  resolveMomentPickerItem,
  searchAggregatePickerItems,
  searchMomentPickerItems,
  type AggregatePickerItem,
  type AggregatePickerPage,
  type AggregateTaxonomyOption,
  type MomentPickerItem,
  type MomentPickerPage,
} from "@/lib/services/page-aggregate";
import { listPublicReadingShelfOptions } from "@/lib/modules/reading-core-seam";

/**
 * 内容列表块与瞬息卡片块的编辑器动作。
 *
 * 只做鉴权、入参校验与委托查询（接口层不写 SQL，见 docs/api/README.md）。
 * 两个块的选择器共用同一份服务查询，前台视图与后台编辑器因此不会各自维护一份
 * 可见性过滤。
 *
 * 权限：读操作也先 `requireEditor()`；未授权返回 FORBIDDEN，不返回部分数据。
 * 参数来自网络，类型标注在运行时不存在，因此逐字段做形状检查；长度与页码在
 * 服务层再收敛一次。
 *
 * 入参遵循新接口的标签对象约定：
 *
 * - `for`：内容列表的数据源或瞬息的标识；
 * - `matching`：搜索词；
 * - `cursor`：选择器页码，从 1 起；
 * - `in`：手动选择的条目标识数组。
 */

const MAX_QUERY_LENGTH = 200;
const MAX_RESOLVE_IDS = 20;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isSource(value: unknown): value is "article" | "essay" {
  return value === "article" || value === "essay";
}

function normalizeQuery(value: unknown): string {
  if (typeof value !== "string") return "";

  return value.trim().slice(0, MAX_QUERY_LENGTH);
}

function normalizePage(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;

  return Math.max(Math.floor(value), 1);
}

function normalizeIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  const ids: string[] = [];

  for (const entry of value) {
    if (typeof entry !== "string") continue;

    ids.push(entry);

    if (ids.length >= MAX_RESOLVE_IDS) break;
  }

  return ids;
}

/** 内容列表块的分类、专题或书架选项。 */
export async function fetchAggregateTaxonomy(input: {
  for?: unknown;
}): Promise<ActionResult<AggregateTaxonomyOption[]>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const source = asRecord(input)?.for;
  if (source === "bookshelf") return ok(await listPublicReadingShelfOptions());

  if (!isSource(source)) {
    return fail("VALIDATION", "内容列表的数据源无法识别。");
  }

  return ok(await listAggregateTaxonomy(source));
}

/** 内容选择器：按标题搜索已发布内容，分页返回。 */
export async function searchAggregatePicker(input: {
  for?: unknown;
  matching?: unknown;
  cursor?: unknown;
}): Promise<ActionResult<AggregatePickerPage>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  if (!options) return fail("VALIDATION", "参数无法识别。");

  if (!isSource(options.for)) {
    return fail("VALIDATION", "内容列表的数据源无法识别。");
  }

  return ok(
    await searchAggregatePickerItems({
      source: options.for,
      query: normalizeQuery(options.matching),
      page: normalizePage(options.cursor),
    }),
  );
}

/** 手动选择的条目详情，供编辑器列出已选内容。 */
export async function fetchAggregatePickerItems(input: {
  for?: unknown;
  in?: unknown;
}): Promise<ActionResult<AggregatePickerItem[]>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  if (!options) return fail("VALIDATION", "参数无法识别。");

  if (!isSource(options.for)) {
    return fail("VALIDATION", "内容列表的数据源无法识别。");
  }

  return ok(
    await resolveAggregatePickerItems({
      source: options.for,
      ids: normalizeIds(options.in),
    }),
  );
}

/** 瞬息选择器：按正文搜索已发布瞬息，分页返回。 */
export async function searchMomentPicker(input: {
  matching?: unknown;
  cursor?: unknown;
}): Promise<ActionResult<MomentPickerPage>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input);

  return ok(
    await searchMomentPickerItems({
      query: normalizeQuery(options?.matching),
      page: normalizePage(options?.cursor),
    }),
  );
}

/** 指定瞬息的预览，供编辑器显示已选内容。 */
export async function fetchMomentPreview(input: {
  for?: unknown;
}): Promise<ActionResult<MomentPickerItem | null>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const momentId = asRecord(input)?.for;

  if (typeof momentId !== "string") {
    return fail("VALIDATION", "瞬息的标识无法识别。");
  }

  return ok(await resolveMomentPickerItem(momentId.trim()));
}

export type {
  AggregatePickerItem,
  AggregatePickerPage,
  AggregateTaxonomyOption,
  MomentPickerItem,
  MomentPickerPage,
};
