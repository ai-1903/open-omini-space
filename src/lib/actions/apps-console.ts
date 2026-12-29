"use server";

import { z } from "zod";
import { disconnectManager } from "@/lib/api-v1/manager";
import { grant } from "@/lib/apps/ipc-policy";
import { appIdSchema } from "@/lib/apps/runtime-contract";
import { revokeRuntimeApp, suspendRuntimeApp, updateAppIpcGrants } from "@/lib/apps/runtime-store";
import { requireEditor } from "@/lib/auth/guard";
import { fail, type ActionResult } from "@/lib/errors";
import { isLocked } from "@/lib/services/settings-encryption";

const command = z.union([
  z.strictObject({ action: z.literal("disconnect") }),
  z.strictObject({ action: z.enum(["suspend","revoke"]), appId: appIdSchema, reason: z.string().trim().max(200).optional() }),
  z.strictObject({ action: z.literal("ipc"), appId: appIdSchema, identity: z.string().regex(/^[a-f0-9]{64}$/), grants: z.array(grant).max(64) }),
]);

export async function updateAppsConsole(input: { with: z.infer<typeof command> }): Promise<ActionResult> {
  const actor = await requireEditor();
  if (!actor.ok) return actor;
  if (actor.data.role !== "admin") return fail("FORBIDDEN", "仅管理员可以管理 App。");
  const parsed = command.safeParse(input?.with);
  if (!parsed.success) return fail("VALIDATION", "操作参数无效。");
  const data = parsed.data;
  const userId = actor.data.id;
  try {
    if (await isLocked()) return fail("FORBIDDEN", "请先解锁系统。");
    if (data.action === "disconnect") return await disconnectManager({ userId });
    if (data.action === "ipc") return await updateAppIpcGrants({ ...data, userId });
    return await (data.action === "suspend" ? suspendRuntimeApp : revokeRuntimeApp)({ ...data, userId });
  } catch {
    return fail("UNKNOWN", "无法保存 App 设置。");
  }
}
