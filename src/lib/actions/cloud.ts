"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { isOriginAppId } from "@/lib/cloud/app-id";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  isLocationCapability,
  isLocationDecision,
  type LocationCapability,
  type LocationDecision,
  type LocationGrant,
} from "@/lib/location/settings";
import {
  listLocationGrants,
  revokeLocationGrant,
  saveLocationGrant as saveLocationGrantRecord,
  setLocationIntegrationEnabled as setLocationIntegrationEnabledRecord,
} from "@/lib/services/location";

/**
 * 云集成与位置服务的写入口。
 *
 * 每个动作都先过 `requireEditor`：Server Action 是独立入口，布局层的登录保护
 * 覆盖范围不含动作层。输入在信任边界重新校验，不依赖客户端传来的类型。
 */

function revalidateLocation() {
  revalidatePath("/dashboard/settings/security/location");
  revalidatePath("/dashboard/cloud");
}

/** 写入一条定位/地图授权记录。 */
export async function saveLocationGrant(input: {
  with: {
    appId: string;
    capability: LocationCapability;
    decision: LocationDecision;
  };
}): Promise<ActionResult<LocationGrant>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  if (
    typeof input?.with?.appId !== "string" ||
    !isOriginAppId(input.with.appId) ||
    !isLocationCapability(input.with.capability) ||
    !isLocationDecision(input.with.decision)
  ) {
    return fail("VALIDATION", "授权参数无效。");
  }

  const result = await saveLocationGrantRecord({
    appId: input.with.appId,
    capability: input.with.capability,
    decision: input.with.decision,
  });

  if (result.ok) revalidateLocation();
  return result;
}

/** 撤销一条授权记录。 */
export async function deleteLocationGrant(input: {
  for: { appId: string; capability: LocationCapability };
}): Promise<ActionResult<{ removed: boolean }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  if (
    typeof input?.for?.appId !== "string" ||
    !isOriginAppId(input.for.appId) ||
    !isLocationCapability(input.for.capability)
  ) {
    return fail("VALIDATION", "授权参数无效。");
  }

  const result = await revokeLocationGrant({
    appId: input.for.appId,
    capability: input.for.capability,
  });

  if (result.ok) revalidateLocation();
  return result;
}

/** 变更「启用集成定位」总开关。 */
export async function setLocationIntegrationEnabled(input: {
  to: boolean;
}): Promise<ActionResult<{ enabled: boolean }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  if (typeof input?.to !== "boolean") {
    return fail("VALIDATION", "开关值无效。");
  }

  const result = await setLocationIntegrationEnabledRecord(input.to);
  if (result.ok) revalidateLocation();
  return result;
}

/** 读取全部授权记录。供页面与诊断使用。 */
export async function fetchLocationGrants(input: {
  in: "dashboard";
}): Promise<ActionResult<LocationGrant[]>> {
  void input;
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  return ok(await listLocationGrants());
}
