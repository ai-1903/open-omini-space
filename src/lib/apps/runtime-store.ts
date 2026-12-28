import "server-only";

import { eq, and, sql } from "drizzle-orm";

import { ed25519PublicKey, sha256 } from "@/lib/api-v1/signature";
import { db } from "@/lib/db";
import { appManagerLinks, installedApps } from "@/lib/db/schema";
import { fail, ok } from "@/lib/errors";
import { recordEvent } from "@/lib/services/security-events";
import { getCommittedSettingValue } from "@/lib/services/settings";

import { appIdSchema, trustsSiteDomain } from "./runtime-contract";

export async function activeManager() {
  if (!process.env.OMINI_APP_MANAGER_ENABLED || process.env.OMINI_APP_MANAGER_ENABLED !== "true") return null;

  const [table] = await db.execute<{ present: boolean }>(sql`select to_regclass('public.app_manager_links') is not null as present`);
  if (!table?.present) return null;

  const [link] = await db.select().from(appManagerLinks)
    .where(eq(appManagerLinks.status, "active")).limit(1);
  return link ?? null;
}

export async function findRuntimeApp(appId: string) {
  const [app] = await db.select().from(installedApps).where(eq(installedApps.appId, appId)).limit(1);
  return app ?? null;
}

export async function runtimeAppDomains(): Promise<Array<{ id: string; label: string }>> {
  try {
    if (!(await activeManager())) return [];
    const rows = await db.select({
      id: installedApps.appId,
      label: installedApps.name,
      status: installedApps.status,
    }).from(installedApps).orderBy(installedApps.name, installedApps.appId);
    return rows.flatMap(({ id, label, status }) =>
      status !== "uninstalled" && appIdSchema.safeParse(id).success && label.trim() ? [{ id, label }] : []);
  } catch {
    console.warn("无法读取页面模板的 App 筛选项。");
    return [];
  }
}

export async function activeRuntimeApps() {
  if (!(await activeManager())) return [];
  return db.select({
    appId: installedApps.appId,
    name: installedApps.name,
    source: installedApps.source,
    allowedDomains: installedApps.allowedDomains,
    dashboardEntry: installedApps.dashboardEntry,
    lastVerifiedAt: installedApps.lastVerifiedAt,
    status: installedApps.status,
  }).from(installedApps).where(and(
    eq(installedApps.status, "active"),
    eq(installedApps.runtimeTier, "light"),
  )).orderBy(installedApps.appId);
}

export function runtimeAppProblem(app: Pick<typeof installedApps.$inferSelect, "status" | "source" | "allowedDomains" | "lastVerifiedAt">, siteUrl: string) {
  if (app.status === "revoked" || app.status === "uninstalled") return "APP_REVOKED";
  if (app.status === "pending_authorization") return "APP_AUTHORIZATION_REQUIRED";
  if (app.status !== "active") return "APP_SUSPENDED";

  if (app.source === "store" || app.source === "developer" || app.source === "trust-domain") {
    const checkedAt = app.lastVerifiedAt?.getTime();
    const graceMs = (app.source === "store" ? 6 : 48) * 60 * 60 * 1000;
    const now = Date.now();
    if (!checkedAt || checkedAt > now || now - checkedAt > graceMs) return "APP_SUSPENDED";
  }

  if (app.source === "trust-domain" &&
      (!Array.isArray(app.allowedDomains) || !app.allowedDomains.every((domain) => typeof domain === "string") ||
       !trustsSiteDomain(siteUrl, app.allowedDomains))) return "DOMAIN_TRUST_MISMATCH";

  return null;
}

export function configuredSiteUrl() {
  return getCommittedSettingValue("site.url", "");
}


export async function approveRuntimeApp(input: {
  appId: string;
  manifestHash: string;
  keyFingerprint: string;
  scopes: string[];
  userId: string;
}) {
  const siteUrl = await configuredSiteUrl();
  const manager = await activeManager();
  if (!manager) return fail("FORBIDDEN", "尚未配对 App 管理器。");

  return db.transaction(async (tx) => {
    const [link] = await tx.select({ id: appManagerLinks.id }).from(appManagerLinks)
      .where(and(eq(appManagerLinks.id, manager.id), eq(appManagerLinks.status, "active"))).for("update");
    if (!link) return fail("FORBIDDEN", "App 管理器当前不可用。");

    const [app] = await tx.select().from(installedApps).where(eq(installedApps.appId, input.appId)).for("update");
    if (!app) return fail("NOT_FOUND", "App 不存在。");
    if (!app.publicKey || !ed25519PublicKey(app.publicKey)) return fail("FORBIDDEN", "App 公钥无效。");
    if (app.manifestHash !== input.manifestHash || sha256(app.publicKey) !== input.keyFingerprint) {
      return fail("CONFLICT", "App 清单或公钥已更新，请刷新页面后重试。");
    }
    if ((app.status !== "active" && app.status !== "pending_authorization") || app.runtimeTier !== "light" ||
        runtimeAppProblem({ ...app, status: "active" }, siteUrl)) return fail("FORBIDDEN", "App 当前不可授权。");

    const [updated] = await tx.update(installedApps)
      .set({ status: "active", grantedScopes: input.scopes })
      .where(eq(installedApps.appId, input.appId)).returning({ id: installedApps.appId });
    if (!updated || !(await recordEvent({
      type: "app.authorized",
      userId: input.userId,
      metadata: { appId: input.appId, manifestHash: input.manifestHash, scopes: input.scopes },
    }, tx))) throw new Error("App 授权写入失败。");

    return ok();
  });
}
