import "server-only";
import { newer, acceptsCore, observeVersions } from "./store-version";
import { APP_VERSION } from "@/lib/version";
import { cache } from "react";
import { z } from "zod";
import { activationBaseUrl } from "@/lib/activation/server";
import { activeManager, listInstalledAppsForAdmin } from "./runtime-store";
import { editorialSchema, storeAppSchema, type StoreApp } from "./store-schema";
import { appIdSchema } from "./runtime-contract";
import { isLocked } from "@/lib/services/settings-encryption";
export { formatCompatibilityLine } from "./store-schema";

const publication = z.object({
  channels: editorialSchema,
  apps: z.array(storeAppSchema).max(1000),
});
const page = z.object({
  ok: z.literal(true),
  data: z.object({
    items: z
      .array(
        z.object({
          appId: appIdSchema,
          name: z.string().min(1),
          latestVersion: z.string().min(1),
          summary: z.string(),
          build: z.number().int().nullish(),
          sha256: z.string().regex(/^[a-f0-9]{64}$/),
          platform: z.enum(["x86-64", "arm", "unified"]).nullish(),
          coreVersionRange: z.string().min(1).max(128),
          pricingKind: z.enum(["free", "paid"]),
        }),
      )
      .max(50),
    nextCursor: appIdSchema.nullable(),
  }),
});
async function read(path: string, signal: AbortSignal) {
  const base = new URL(activationBaseUrl());
  if (!["https:", "http:"].includes(base.protocol))
    throw Error("无效的商店地址");
  const response = await fetch(activationBaseUrl() + path, {
    signal,
    redirect: "error",
    cache: "no-store",
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw Error("商店请求失败");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 2097152) throw Error("商店响应过大");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally {
    await reader.cancel();
  }
}
async function directory(signal: AbortSignal) {
  let cursor = "";
  const apps: StoreApp[] = [];
  const compatibleIds = new Set<string>();
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const { data } = page.parse(
      await read(
        "/api/v1/apps/catalog" +
          (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
        signal,
      ),
    );
    for (const item of data.items) {
      if (seen.has(item.appId)) throw Error("目录重复");
      seen.add(item.appId);
      const arch =
        process.arch === "arm64"
          ? "arm"
          : process.arch === "x64"
            ? "x86-64"
            : null;
      if (
        (!item.platform ||
          item.platform === "unified" ||
          item.platform === arch) &&
        acceptsCore(APP_VERSION, item.coreVersionRange)
      )
        compatibleIds.add(item.appId);
      apps.push(
        storeAppSchema.parse({
          ...item,
          version: item.latestVersion,
          trustTier: "store",
        }),
      );
    }
    if (!data.nextCursor) return { apps, compatibleIds };
    cursor = data.nextCursor;
  }
  throw Error("目录不完整");
}
async function load() {
  const signal = AbortSignal.timeout(8000);
  const [feed, catalog] = await Promise.allSettled([
    read("/apps/store.json", signal).then((value) => publication.parse(value)),
    directory(signal),
  ]);
  if (feed.status === "rejected") console.warn("应用商店编排不可用");
  if (catalog.status === "rejected") console.warn("应用商店目录不可用");
  const edition = feed.status === "fulfilled" ? feed.value : null;
  const records = new Map(edition?.apps.map((app) => [app.appId, app]));
  const verified = catalog.status === "fulfilled" ? catalog.value : null;
  const apps = verified
    ? verified.apps.map((app) => {
        const profile = records.get(app.appId);
        return profile?.version === app.version &&
          profile.trustTier === app.trustTier
          ? profile
          : app;
      })
    : (edition?.apps ?? []);
  return {
    channels: edition?.channels,
    apps,
    available: !!edition || !!verified,
    compatibleIds: verified?.compatibleIds,
  };
}
let cached: { until: number; pending: ReturnType<typeof load> } | undefined;
export function catalog() {
  if (!cached || cached.until < Date.now())
    cached = { until: Date.now() + 60000, pending: load() };
  return cached.pending;
}
// Manager 暂未提供更新事件，仅记录当前进程实际观察到的同源版本升级。
let observations: ReturnType<typeof observeVersions> = new Map();
export const inventory = cache(async () => {
  const [manager, locked] = await Promise.all([activeManager(), isLocked()]);
  const apps =
    manager && !locked
      ? (await listInstalledAppsForAdmin()).filter(
          (a) => a.status !== "uninstalled",
        )
      : null;
  if (apps) observations = observeVersions(observations, apps, Date.now());
  const recent = apps
    ? Array.from(observations.values())
        .filter((a) => a.previous)
        .sort((a, b) => (b.seenAt ?? 0) - (a.seenAt ?? 0))
    : [];
  return { manager, locked, apps, recent };
});
export const updates = cache(async () => {
  const [{ apps }, remote] = await Promise.all([inventory(), catalog()]);
  const eligible = remote.compatibleIds;
  if (!apps || !eligible) return null;
  return apps.flatMap((local) => {
    if (local.status === "revoked" || !eligible.has(local.appId)) return [];
    const app = remote.apps.find(
      (a) => a.appId === local.appId && a.trustTier === local.source,
    );
    return app &&
      app.compatibility?.compatible !== false &&
      newer(app.version, local.version)
      ? [{ app, previous: local.version }]
      : [];
  });
});
