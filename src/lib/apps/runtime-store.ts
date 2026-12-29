import "server-only";

import { eq, and, sql, inArray } from "drizzle-orm";

import { ed25519PublicKey, sha256 } from "@/lib/api-v1/signature";
import { db } from "@/lib/db";
import { appManagerLinks, installedApps } from "@/lib/db/schema";
import { fail, ok } from "@/lib/errors";
import { recordEvent } from "@/lib/services/security-events";
import { getCommittedSettingValue } from "@/lib/services/settings";

import { z } from "zod";
import { readPolicy, type ConsoleApp, type grant } from "./ipc-policy";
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

    const requested = readPolicy(app.ipcGrants).declaration.scopes;
    if (input.scopes.some(scope => !requested.includes(scope))) return fail("FORBIDDEN", "权限未声明。");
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

type App = typeof installedApps.$inferSelect;
export function appIdentity(app: Pick<App, "manifestHash" | "publicKey" | "source">) {
  return sha256(JSON.stringify([app.manifestHash, app.publicKey, app.source]));
}

export async function listInstalledAppsForAdmin(): Promise<ConsoleApp[]> {
  const rows = await db.select().from(installedApps).orderBy(installedApps.appId);
  return rows.map((app) => ({
    appId: app.appId, name: app.name, version: app.version, status: app.status,
    source: app.source, manifestHash: app.manifestHash, identity: appIdentity(app),
    keyFingerprint: sha256(app.publicKey ?? ""), granted: z.array(z.string()).parse(app.grantedScopes),
    ...readPolicy(app.ipcGrants),
  }));
}

type Change = { appId: string; userId: string; reason?: string };
async function stopApp(input: Change, status: "suspended" | "revoked") {
  return db.transaction(async (tx) => {
    const [row] = await tx.update(installedApps).set({ status, grantedScopes: [], ipcGrants: [] })
      .where(and(eq(installedApps.appId, input.appId), inArray(installedApps.status,
        status === "revoked" ? ["active","pending_authorization","suspended"] : ["active","pending_authorization"])))
      .returning({ id: installedApps.appId });
    if (!row) return fail("CONFLICT", "App 状态已更改。");
    if (!await recordEvent({ type: status === "revoked" ? "app.revoked" : "app.suspended",
      userId: input.userId, metadata: { appId: input.appId, reason: input.reason ?? "" } }, tx)) throw Error("审计失败");
    return ok();
  });
}
export const suspendRuntimeApp = (input: Change) => stopApp(input, "suspended");
export const revokeRuntimeApp = (input: Change) => stopApp(input, "revoked");

export async function updateAppIpcGrants(input: Change & { identity: string; grants: z.infer<typeof grant>[] }) {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(installedApps).orderBy(installedApps.appId).for("update");
    const source = rows.find(a => a.appId === input.appId);
    if (!source || source.status !== "active" || appIdentity(source) !== input.identity) return fail("CONFLICT", "来源 App 已更改。");
    const { declaration } = readPolicy(source.ipcGrants);
    for (const g of input.grants) {
      const target = rows.find(a => a.appId === g.targetAppId);
      if (!target || target === source || target.status !== "active" || appIdentity(target) !== g.targetIdentity ||
          !declaration.imports.some(i => i.targetAppId === target.appId && i.capability === g.capability) ||
          !readPolicy(target.ipcGrants).declaration.exports.includes(g.capability)) return fail("FORBIDDEN", "App 未声明此能力。");
    }
    const [saved] = await tx.update(installedApps).set({ ipcGrants: [{ declaration, grants: input.grants }] })
      .where(eq(installedApps.appId, source.appId)).returning({ id: installedApps.appId });
    if (!saved || !await recordEvent({ type: "app.authorized", userId: input.userId,
      metadata: { appId: source.appId, grants: input.grants } }, tx)) throw Error("授权失败");
    return ok();
  });
}
