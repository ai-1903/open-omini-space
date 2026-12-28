"use server";

import { z } from "zod";

import { isAppScope } from "@/lib/api-v1/scopes";
import { createUserDelegation } from "@/lib/api-v1/delegation";
import { appIdSchema } from "@/lib/apps/runtime-contract";
import { HASH_PATTERN } from "@/lib/apps/template-schema";
import { activeManager, approveRuntimeApp, configuredSiteUrl, findRuntimeApp, runtimeAppProblem } from "@/lib/apps/runtime-store";
import { requireEditor, requireUser } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { isLocked } from "@/lib/services/settings-encryption";

export async function requestAppUserToken(input: { for: string }): Promise<ActionResult<{ token: string; expiresIn: number }>> {
  const id = appIdSchema.safeParse(input?.for);
  if (!id.success) return fail("VALIDATION", "App 标识无效。");
  const actor = await requireUser("admin");
  if (!actor.ok) return actor;

  try {
    if (await isLocked() || !(await activeManager())) return fail("FORBIDDEN", "App 当前不可用。");
    const app = await findRuntimeApp(id.data);
    if (!app || app.runtimeTier !== "light" ||
        runtimeAppProblem(app, await configuredSiteUrl()) ||
        !Array.isArray(app.grantedScopes) || !app.grantedScopes.includes("user:profile:read")) {
      return fail("FORBIDDEN", "App 无权读取用户资料。");
    }

    return ok(await createUserDelegation(actor.data.id, id.data));
  } catch {
    return fail("UNKNOWN", "无法签发用户委托令牌。");
  }
}


const approvalSchema = z.strictObject({
  for: appIdSchema,
  with: z.strictObject({
    manifestHash: z.string().regex(HASH_PATTERN),
    keyFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    scopes: z.array(z.string().refine(isAppScope)).max(11),
  }),
});

export async function updateAppAuthorization(input: {
  for: string;
  with: { manifestHash: string; keyFingerprint: string; scopes: string[] };
}): Promise<ActionResult> {
  const actor = await requireEditor();
  if (!actor.ok) return actor;
  if (actor.data.role !== "admin") return fail("FORBIDDEN", "仅管理员可以授权第三方 App。");
  const parsed = approvalSchema.safeParse(input);
  if (!parsed.success) return fail("VALIDATION", "授权参数无效。");

  try {
    if (await isLocked()) return fail("FORBIDDEN", "系统处于锁定状态。");
    return await approveRuntimeApp({
      appId: parsed.data.for,
      manifestHash: parsed.data.with.manifestHash,
      keyFingerprint: parsed.data.with.keyFingerprint,
      scopes: [...new Set(parsed.data.with.scopes)],
      userId: actor.data.id,
    });
  } catch {
    return fail("UNKNOWN", "App 授权保存失败。");
  }
}
