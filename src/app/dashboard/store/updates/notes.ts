"use server";
import { requireEditor } from "@/lib/auth/guard";
import { updates } from "@/lib/apps/store-catalog";
import { appIdSchema } from "@/lib/apps/runtime-contract";
export async function releaseNotes(appId: string) {
  const actor = await requireEditor("admin");
  if (!actor.ok || !appIdSchema.safeParse(appId).success) return null;
  const row = (await updates())?.find(({ app }) => app.appId === appId);
  return row ? row.app.releaseNotes || "暂无更新说明" : null;
}
