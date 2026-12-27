"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import {
  countPhotosInBackend,
  createStorageBackend,
  setStorageBackendEnabled,
  testStorageBackend,
  updateStorageBackend,
  type StorageProbeResult,
} from "@/lib/services/storage-backends";
import type { StorageBackendInput } from "@/lib/validation/storage-backends";

/**
 * Air Data 存储目标的后台写入口。
 *
 * 三个 Action 都很薄。真正的内容在 `services/storage-backends.ts`：校验、密钥封存、
 * 公有读的拦截、缓存失效。此处只做两件服务层不该管的事：鉴权，以及让后台页面重新渲染。
 *
 * 参数是普通对象而不是 FormData，与 `actions/categories.ts` 同一个理由：本页从弹窗里
 * 取返回值，不走 `<form action>` 的提交方式，字段也全是字符串与布尔（无文件、无复选框组）。
 * 走 `useActionState` 只有在真的用 `<form>` 提交时才划算。
 *
 * 日志里不放凭据。三个动作都只记 id 与名称。`docs/air-data.md` 第 5.4 节要求错误信息、
 * 日志、探针输出里都不得出现 Access Key 与密钥，而 `detail` 是个随手就能塞内容进去的
 * 地方。
 */

/** 存储目标的改动会影响媒体如何被取到，所以布局整体都要失效。 */
function revalidateStorage() {
  revalidatePath("/", "layout");
}

export async function createStorageBackendAction(
  input: StorageBackendInput,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await createStorageBackend(input);

  if (!result.ok) {
    return fail("VALIDATION", result.message, result.fieldErrors);
  }

  await logOperation(auth.data.id, {
    level: "success",
    event: "storage.backend.created",
    message: "新增了存储目标。",
    detail: { id: result.id, label: input.label },
  });

  revalidateStorage();

  return ok({ id: result.id });
}

export async function updateStorageBackendAction(
  id: string,
  input: StorageBackendInput,
  options: { confirmPublicRead?: boolean } = {},
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await updateStorageBackend(id, input, options);

  if (!result.ok) {
    return fail("VALIDATION", result.message, result.fieldErrors);
  }

  await logOperation(auth.data.id, {
    level: "success",
    event: "storage.backend.updated",
    message: "修改了存储目标。",
    detail: { id: result.id, label: input.label },
  });

  revalidateStorage();

  return ok({ id: result.id });
}

/**
 * 启用或停用。
 *
 * 无删除动作。停用是唯一的「拿走」。理由见 `services/storage-backends.ts` 与
 * `docs/air-data.md` 第 4.4.1 节。
 */
export async function setStorageBackendEnabledAction(
  id: string,
  enabled: boolean,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await setStorageBackendEnabled(id, enabled);

  if (!result.ok) {
    return fail("NOT_FOUND", result.message);
  }

  await logOperation(auth.data.id, {
    level: "success",
    event: enabled ? "storage.backend.enabled" : "storage.backend.disabled",
    message: enabled ? "启用了存储目标。" : "停用了存储目标。",
    detail: { id },
  });

  revalidateStorage();

  return ok({ id });
}

/**
 * 一个存储目标中有多少张相册照片。
 *
 * 单独给界面使用。用途是把「改成公有读」确认框里的张数填出来。
 *
 * 本读数不是权限判断。服务端在保存时会再次查询（见 `updateStorageBackend` 的
 * `confirmPublicRead`），不依赖界面先问过；界面先问一次是为了把话说清楚，不是为了把关。
 */
export async function countPhotosInBackendAction(
  id: string,
): Promise<ActionResult<{ count: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  return ok({ count: await countPhotosInBackend(id) });
}

/**
 * 连通性测试。对应 `docs/air-data.md` 第 10.1 节 D3。
 *
 * 走 `ActionResult` 的失败分支来表示「连不上」，而不是用 `ok` 包一个失败结果：
 * 界面对两种东西的处理本来就不一样 —— 前者是「本次操作未成功」，后者是「操作成功，
 * 答案是某个数据」。测试失败属于前者。
 *
 * 返回的 `code` 固定为 `VALIDATION`，真正的类别在 `message` 与 `data.kind` 里。
 * 不给四类失败各配一个 `ActionErrorCode`，是因为 `ActionErrorCode` 是全局联合类型，
 * 而存储的四类只在唯一处出现；为单处扩全局枚举，收益不抵改动面。
 *
 * 失败时仍返回 `ok`，`data.kind` 给出类别。界面分支因此只需一次判断，不必同时读
 * `ok` 与 `code`。
 */
export async function testStorageBackendAction(
  id: string,
): Promise<ActionResult<StorageProbeResult>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await testStorageBackend(id);

  /*
    只记 id 与结果类别。失败详情可能带上服务端返回的错误码，此为诊断需要的信息，
    但不进日志 —— 日志是长期留存的地方，而详情的第一手受众是屏幕前的人。
  */
  await logOperation(auth.data.id, {
    level: result.kind === "ok" ? "success" : "warning",
    event: "storage.backend.tested",
    message: result.kind === "ok" ? "存储目标连接正常。" : "存储目标连接失败。",
    detail: { id, kind: result.kind },
  });

  return ok(result);
}
