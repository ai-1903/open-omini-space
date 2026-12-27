"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import type { LiveTextStatus } from "@/lib/db/schema";
import { saveSlotPath } from "@/lib/services/site-paths";
import {
  createLiveText,
  deleteLiveTexts as deleteLiveTextsInService,
  deleteLiveTextsChecked,
  saveLiveTextDetail,
  setLiveTextStatus,
  setLiveTextsPublished as setLiveTextsPublishedInService,
  updateLiveText,
} from "@/lib/live-text/service";

/**
 * Live Text 的写入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一层只做服务层不该管的三件事
 * ══════════════════════════════════════════════════════════════════════════
 *   1. **鉴权**（`requireEditor()`）—— 服务层不认识「谁在调」。
 *   2. **缓存失效**（`revalidatePath`）。
 *   3. **把服务层的 `{ ok, problems }` 翻成 `ActionResult`** —— 后者是界面
 *      已经认识的那个形状。
 *
 * 真正的校验、归一化与落库全在 `lib/live-text/service.ts`。这里薄到可以一眼看完 ——
 * 那是有意的：一个 Action 里多出来的每一行逻辑，都是「从前台绕过服务层写库」的一个
 * 潜在入口。
 *
 * ⚠️ **参数一律是 `unknown` 转发下去。** 这些函数是网络入口，入参可以被构造。
 * 结构校验在服务层的 `parseLiveTextInput()` / `parseLiveTextDetailInput()` 里做，
 * 而它们**无条件执行** —— 见那里关于「结构上做不到绕过」的说明。
 */

/*
  ⚠️ 前台那一页的地址是站主可配的（App 外壳的槽位，默认 `/says`）。所以这里
  失效的是**整棵布局**，而不是某一个写死的地址 —— 写死地址的话，站主一改地址，
  发布之后就看不到变化，而他会以为保存失败了。
*/
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function revalidateLiveText() {
  revalidatePath("/", "layout");
}

/**
 * 服务层的 `{ 字段: 一句话 }` → 界面认识的 `FieldErrors`。
 *
 * ⚠️ 两边的形状差一个数组，而那个差别不是笔误：`FieldErrors` 允许一个字段挂多条
 * 消息，而服务层那一边**每个字段只会给一条**。所以包一层数组，而不是把服务层改成
 * `string[]` 去迎合这个形状 —— 那样每个调用点都要自己取 `[0]`。
 */
function toFieldErrors(
  problems: Record<string, string>,
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(problems).map(([field, message]) => [field, [message]]),
  );
}

/* -------------------------------------------------------------------------- */
/* 一言                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 新建或修改一条一言的**基本字段**。
 *
 * `id` 有值是改、没有是新建 —— 与 Linker 的 `saveLinkerLinkAction` 同一个约定，
 * 表单那一侧因此只有一条提交路径。
 *
 * ⚠️ 详情（段落与对话人）**不在这里** —— 见 `saveLiveTextDetailAction`。
 * 两者刻意分开：详情是整体替换，一次提交的数据量大得多，而站主在列表页里改一个
 * 标题时不该把整份详情也一并提交上来。
 */
export async function saveLiveTextAction(input: {
  id?: string;
  values: unknown;
}): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = input.id
    ? await updateLiveText(input.id, input.values)
    : await createLiveText(input.values);

  if (!result.ok) {
    return fail("VALIDATION", "有几项需要修改。", toFieldErrors(result.problems));
  }

  await logOperation(auth.data.id, {
    level: "success",
    event: input.id ? "liveText.updated" : "liveText.created",
    message: input.id ? "改了一条一言。" : "新建了一条一言。",
    detail: { id: result.value.id },
  });

  revalidateLiveText();
  return ok({ id: result.value.id });
}

/**
 * 保存一条一言的详情 —— **整体替换**（段落 · 对话人 · 消息）。
 *
 * 📌 返回值里那三个计数是给界面用的：一句「已保存，两段、三条对话」比一个对勾
 * 更能让人确认刚提交的东西真的进去了，尤其是在他删掉了好几行之后。
 */
export async function saveLiveTextDetailAction(
  id: string,
  detail: unknown,
): Promise<ActionResult<{ parts: number; speakers: number; messages: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await saveLiveTextDetail(id, detail);

  if (!result.ok) {
    return fail("VALIDATION", "有几项需要修改。", toFieldErrors(result.problems));
  }

  revalidateLiveText();
  return ok(result.value);
}

/** 批量删除。**单个删除也走这一条**（传一个 id 的数组）—— 两者只有一处实现。 */
export async function deleteLiveTextsAction(
  ids: readonly string[],
): Promise<ActionResult<{ deleted: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const deleted = await deleteLiveTextsInService(ids);

  await logOperation(auth.data.id, {
    level: "warning",
    event: "liveText.deleted",
    message: "删除了若干条一言。",
    detail: { requested: ids.length, deleted },
  });

  revalidateLiveText();

  return ok({ deleted });
}

/**
 * 批量改发布状态。
 *
 * ⚠️ **转回草稿不会清掉发布时间** —— 见 `lib/live-text/service.ts` 里
 * `updatePublishingPatch()` 那段：那个日期记的是「这条是什么时候说的」，
 * 改一个错字再发一次不该把它顶到最前面。
 */
export async function setLiveTextStatusAction(
  ids: readonly string[],
  status: LiveTextStatus,
): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const updated = await setLiveTextStatus(ids, status);

  await logOperation(auth.data.id, {
    level: "success",
    event: "liveText.statusChanged",
    message: "批量改了一言的发布状态。",
    detail: { requested: ids.length, updated, status },
  });

  revalidateLiveText();

  return ok({ updated });
}

/* -------------------------------------------------------------------------- */
/* 前台地址                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 改 Live Text 前台那一页挂在哪。
 *
 * 📌 槽位机制是共用的（`lib/site-paths.ts`），Live Text 只是**用它的第二个 App**。
 * 所以这个 Action 薄到只剩鉴权、转调与缓存失效 —— 占用判据、形状校验、以及
 * 「写库之前先检查」那一条都在共用的服务层里，两个 App 共用同一份。
 *
 * ⚠️ 改动会让前台整棵布局失效：那一页的地址变了，而站主很可能正开着它。
 */
export async function saveLiveTextPathAction(
  slotId: string,
  path: string,
): Promise<ActionResult<{ path: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await saveSlotPath(slotId, path);

  if (!result.ok) {
    return fail("VALIDATION", "地址不可用。", toFieldErrors(result.problems));
  }

  revalidateLiveText();
  return ok({ path: result.value });
}
function asBatchIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;

  const ids = value.map((id) => (typeof id === "string" ? id.trim() : ""));

  if (ids.length === 0 || ids.some((id) => id === "" || id.length > 100)) {
    return null;
  }

  return ids;
}

/** 批量发布 / 撤回（统一形状：for 装 ids、to 装布尔）。 */
export async function setLiveTextsPublished(input: {
  for?: unknown;
  to?: unknown;
}): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const ids = asBatchIds(asRecord(input)?.for);

  if (ids === null || typeof asRecord(input)?.to !== "boolean") {
    return fail("VALIDATION", "参数无效。");
  }

  const result = await setLiveTextsPublishedInService({
    ids,
    published: asRecord(input)?.to === true,
  });
  if (!result.ok) return result;

  revalidateLiveText();
  return result;
}

/** 批量删除（子集 ids，服务层校验存在性与重复）。 */
export async function deleteLiveTexts(input: {
  for?: unknown;
}): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const ids = asBatchIds(asRecord(input)?.for);
  if (ids === null) return fail("VALIDATION", "参数无效。");

  const result = await deleteLiveTextsChecked({ ids });
  if (!result.ok) return result;

  revalidateLiveText();
  return result;
}
