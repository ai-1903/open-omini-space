import "server-only";

import { createPublicKey, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { declaration, readPolicy } from "@/lib/apps/ipc-policy";
import { appIdentity, configuredSiteUrl, runtimeAppProblem } from "@/lib/apps/runtime-store";
import { fail, ok } from "@/lib/errors";
import { appIdSchema, dashboardEntrySchema, entryPathSchema } from "@/lib/apps/runtime-contract";
import { HASH_PATTERN, TEMPLATE_ID_PATTERN, TEMPLATE_MAX_FILE_BYTES, hashTemplateText, parseTemplateYaml } from "@/lib/apps/template-schema";
import { db } from "@/lib/db";
import { appManagerLinks, appPageTemplates, installedApps } from "@/lib/db/schema";
import { checkPathConflicts, lockPathClaims } from "@/lib/services/path-conflicts";
import { recordEvent } from "@/lib/services/security-events";
import { APP_VERSION } from "@/lib/version";

import { ApiV1Error } from "./protocol";
import { coreSigningKey } from "./security";
import { ed25519PublicKey, sha256 } from "./signature";

const publicKeySchema = z.string().max(100).refine((value) => ed25519PublicKey(value) !== null);

export const handshakeSchema = z.strictObject({
  pairingCode: z.string().regex(/^[a-f0-9]{32,128}$/),
  managerPubKey: publicKeySchema,
  endpointUrl: z.url({ protocol: /^https?$/ }).max(2048).refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash;
  }),
});

export async function pairManager(input: z.infer<typeof handshakeSchema>) {
  if (process.env.OMINI_APP_MANAGER_ENABLED !== "true") throw new ApiV1Error("MANAGER_NOT_INSTALLED");
  const expires = Date.parse(process.env.OMINI_APP_PAIRING_EXPIRES_AT ?? "");
  const now = Date.now();
  const expected = process.env.OMINI_APP_PAIRING_CODE_SHA256;
  if (!expected || !/^[a-f0-9]{64}$/.test(expected) || !(expires > now && expires <= now + 600_000)) {
    throw new ApiV1Error("AUTH_MISSING");
  }
  const hash = sha256(input.pairingCode);
  if (!timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(expected, "hex"))) {
    throw new ApiV1Error("AUTH_INVALID_SIGNATURE");
  }

  const corePubKey = createPublicKey(coreSigningKey()).export({ format: "der", type: "spki" }).toString("base64url");
  if (corePubKey === input.managerPubKey) throw new ApiV1Error("BRIDGE_AUTH_FAILED");
  const managerId = randomUUID();
  await db.transaction(async (tx) => {
    if (expires <= Date.now()) throw new ApiV1Error("AUTH_TOKEN_EXPIRED");
    const [link] = await tx.insert(appManagerLinks).values({
      managerId,
      pairingCodeHash: hash,
      publicKey: input.managerPubKey,
      endpointUrl: input.endpointUrl,
      status: "active",
    }).onConflictDoNothing().returning({ managerId: appManagerLinks.managerId });
    if (!link) throw new ApiV1Error("CONFLICT");
  });
  return { managerId, corePubKey };
}

const templateSyncSchema = z.strictObject({
  templateId: z.string().max(120).regex(TEMPLATE_ID_PATTERN),
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).nullish(),
  yamlText: z.string().max(TEMPLATE_MAX_FILE_BYTES),
  contentHash: z.string().regex(HASH_PATTERN),
  entryPath: entryPathSchema,
  status: z.enum(["active", "disabled"]),
});

const appSyncSchema = z.strictObject({
  appId: appIdSchema,
  name: z.string().trim().min(1).max(120),
  version: z.string().regex(/^[0-9][a-zA-Z0-9.+-]{0,63}$/),
  source: z.enum(["store", "developer", "trust-domain", "sideload"]),
  runtimeTier: z.literal("light"),
  status: z.enum(["pending_authorization", "active", "suspended", "revoked", "uninstalled"]),
  manifestHash: z.string().regex(HASH_PATTERN),
  publicKey: publicKeySchema,
  allowedDomains: z.array(z.string().max(260).regex(/^[a-z0-9.-]+(?::[0-9]{1,5})?$/)).max(50),
  dashboardEntry: dashboardEntrySchema.nullable(),
  publicNamespace: z.string().max(120).regex(/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/).nullish(),
  lastVerifiedAt: z.iso.datetime().nullable(),
  ipc: declaration.optional(),
  templates: z.array(templateSyncSchema).max(25),
});

export const registrySyncSchema = z.strictObject({ apps: z.array(appSyncSchema).max(50), quarantine: z.array(appIdSchema).max(50).optional() });

type RegistryAudit = { type: "app.installed" | "app.suspended" | "app.revoked"; appId: string };

export async function syncRegistry(managerId: string, input: z.infer<typeof registrySyncSchema>) {
  const ids = input.apps.map((app) => app.appId);
  if (new Set(ids).size !== ids.length) throw new ApiV1Error("SCHEMA_VALIDATION_FAILED");

  for (const app of input.apps) {
    const templateIds = new Set<string>();
    for (const template of app.templates) {
      const parsed = parseTemplateYaml(template.yamlText);
      if (templateIds.has(template.templateId) || !template.templateId.startsWith(`${app.appId}.`) ||
          hashTemplateText(template.yamlText) !== template.contentHash || !parsed.ok ||
          parsed.kind !== "page-template" || parsed.data.id !== template.templateId ||
          parsed.data.owner !== app.appId || parsed.data.allowAsHomepage ||
          parsed.data.blocks.some((block) =>
            block.type !== "app-iframe" || block.appId !== app.appId ||
            block.entryPath.replace(/^\//, "") !== template.entryPath.replace(/^\//, "")) ||
          parsed.data.blocks.length !== 1 || Object.keys(parsed.data.forms).length > 0) {
        throw new ApiV1Error("SCHEMA_VALIDATION_FAILED", { templates: ["模板不符合 App 嵌入规则。"] });
      }
      templateIds.add(template.templateId);
    }
  }

  await db.transaction(async (tx) => {
    await lockPathClaims(tx);
    const [manager] = await tx.select({ id: appManagerLinks.id, key: appManagerLinks.publicKey })
      .from(appManagerLinks).where(and(eq(appManagerLinks.managerId, managerId), eq(appManagerLinks.status, "active")))
      .for("update");
    if (!manager) throw new ApiV1Error("MANAGER_NOT_INSTALLED");

    const audit: RegistryAudit[] = [];
    for (const app of input.apps) {
      const { templates, ipc, ...inputRow } = app;
      const [previous] = await tx.select().from(installedApps).where(eq(installedApps.appId, app.appId)).for("update");
      const namespace = app.publicNamespace ?? previous?.publicNamespace ?? null;
      if (namespace !== null && namespace !== previous?.publicNamespace) {
        const available = await checkPathConflicts({
          path: namespace, owner: "third-party-app", ownAppId: app.appId, tx,
        });
        if (!available.available) throw new ApiV1Error("CONFLICT", { publicNamespace: available.conflict.message });
      }
      if (app.publicKey === manager.key) throw new ApiV1Error("CONFLICT");

      // 管理器可以同步运行状态，敏感权限只沿用 Core 对同一清单的批准。
      const sameManifest = previous?.manifestHash === app.manifestHash &&
        previous.source === app.source && previous.publicKey === app.publicKey;
      const status = previous?.status === "revoked" ? "revoked"
        : previous?.status === "suspended" && app.status !== "revoked" &&
          !z.tuple([z.strictObject({ quarantine: z.literal(true) })]).safeParse(previous.ipcGrants).success ? "suspended"
        : app.status !== "active" ? app.status
        : sameManifest && previous.status === "active" ? "active"
        : !previous && app.source === "store" ? "active"
        : "pending_authorization";
      const verifiedAt = app.lastVerifiedAt === null ? null : new Date(app.lastVerifiedAt);
      if (verifiedAt && verifiedAt.getTime() > Date.now()) throw new ApiV1Error("SCHEMA_VALIDATION_FAILED");
      const row = {
        ...inputRow,
        status,
        publicNamespace: namespace,
        lastVerifiedAt: verifiedAt,
        grantedScopes: sameManifest && ipc ? z.array(z.string()).parse(previous.grantedScopes).filter(s => ipc.scopes.includes(s)) : [],
        ipcGrants: ipc ? [{ declaration: ipc, grants: sameManifest &&
          JSON.stringify(readPolicy(previous.ipcGrants).declaration) === JSON.stringify(ipc)
          ? readPolicy(previous.ipcGrants).grants : [] }] : [],
      } satisfies typeof installedApps.$inferInsert;

      await tx.insert(installedApps).values(row).onConflictDoUpdate({
        target: installedApps.appId,
        set: row,
      });
      await tx.delete(appPageTemplates).where(eq(appPageTemplates.appId, app.appId));
      if (templates.length > 0) {
        await tx.insert(appPageTemplates).values(templates.map((template) => ({ ...template, appId: app.appId })));
      }

      if (!previous) audit.push({ type: "app.installed", appId: app.appId });
      if (status !== previous?.status && (status === "suspended" || status === "revoked")) {
        audit.push({ type: status === "suspended" ? "app.suspended" : "app.revoked", appId: app.appId });
      }
    }
    for (const appId of input.quarantine ?? []) {
      const [changed] = await tx.update(installedApps).set({ status: "suspended", grantedScopes: [], ipcGrants: [{ quarantine: true }] })
        .where(and(eq(installedApps.appId, appId), inArray(installedApps.status, ["active", "pending_authorization"])))
        .returning({ id: installedApps.appId });
      if (changed) audit.push({ type: "app.suspended", appId });
    }
    for (const event of audit) {
      if (!(await recordEvent({ type: event.type, metadata: { appId: event.appId, managerId } }, tx))) {
        throw new ApiV1Error("INTERNAL_ERROR");
      }
    }
  }).catch((error: unknown) => {
    if (uniqueViolation(error)) throw new ApiV1Error("CONFLICT");
    throw error;
  });

  return { synced: ids };
}

function uniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null &&
    (("code" in error && error.code === "23505") || ("cause" in error && error.cause !== error && uniqueViolation(error.cause)));
}

export async function managerHealth(managerId: string) {
  const [row] = await db.update(appManagerLinks).set({ lastHeartbeatAt: sql`now()` })
    .where(and(eq(appManagerLinks.managerId, managerId), eq(appManagerLinks.status, "active")))
    .returning({ id: appManagerLinks.id });
  if (!row) throw new ApiV1Error("MANAGER_NOT_INSTALLED");
  const site = await configuredSiteUrl();
  const apps = (await db.select().from(installedApps)).filter(a => a.runtimeTier === "light" && !runtimeAppProblem(a, site))
    .map(a => ({ appId: a.appId, identity: appIdentity(a), grants: readPolicy(a.ipcGrants).grants }));
  return { apps, locked: false, maintenance: false, version: APP_VERSION, time: new Date().toISOString() };
}

export async function disconnectManager({ userId }: { userId: string }) {
  return db.transaction(async tx => {
    const [link] = await tx.update(appManagerLinks).set({ status: "disconnected" })
      .where(eq(appManagerLinks.status, "active")).returning({ id: appManagerLinks.managerId });
    if (!link) return fail("CONFLICT", "管理器已断开。");
    await tx.update(installedApps).set({ status: "pending_authorization", grantedScopes: [], ipcGrants: [] })
      .where(eq(installedApps.status, "active"));
    if (!await recordEvent({ type: "app.manager_disconnected", userId, metadata: { managerId: link.id } }, tx)) throw Error("审计失败");
    return ok();
  });
}
