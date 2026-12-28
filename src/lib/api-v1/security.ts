import "server-only";

import { createPrivateKey, sign } from "node:crypto";
import { lt, sql } from "drizzle-orm";
import { z } from "zod";

import { appIdSchema } from "@/lib/apps/runtime-contract";
import { activeManager, configuredSiteUrl, findRuntimeApp, runtimeAppProblem } from "@/lib/apps/runtime-store";
import { db } from "@/lib/db";
import { appRateLimits } from "@/lib/db/schema";
import { recordEvent } from "@/lib/services/security-events";
import { isLocked } from "@/lib/services/settings-encryption";
import { getMaintenanceState } from "@/lib/maintenance";
import { readMaintenance } from "@/lib/update/maintenance";

import { readBody } from "./body";
import { ApiV1Error, apiResponse, requestId } from "./protocol";
import { canonicalRequest, ed25519PublicKey, sha256, verifySignedRequest } from "./signature";

export function coreSigningKey() {
  const encoded = process.env.OMINI_APP_CORE_SIGNING_KEY;
  if (!encoded) throw new ApiV1Error("BRIDGE_UNAVAILABLE");

  try {
    const key = createPrivateKey({ key: Buffer.from(encoded, "base64url"), format: "der", type: "pkcs8" });
    if (key.asymmetricKeyType === "ed25519") return key;
  } catch {
    throw new ApiV1Error("BRIDGE_UNAVAILABLE");
  }
  throw new ApiV1Error("BRIDGE_UNAVAILABLE");
}

async function enforceRateLimit(id: string, now: number) {
  const start = Math.floor(now / 60) * 60;
  const [bucket] = await db.insert(appRateLimits).values({
    bucketKey: `rate:${id}:${start}`,
    windowStart: new Date((start + 60) * 1000),
  }).onConflictDoUpdate({
    target: appRateLimits.bucketKey,
    set: { count: sql`${appRateLimits.count} + 1` },
    setWhere: lt(appRateLimits.count, 120),
  }).returning({ count: appRateLimits.count });
  if (!bucket) throw new ApiV1Error("RATE_LIMITED");

  if (bucket.count === 1) {
    // 每个窗口仅清理一批，避免请求为清理过期记录长期占锁。
    await db.execute(sql`delete from ${appRateLimits}
      where ${appRateLimits.bucketKey} in (
        select bucket_key from ${appRateLimits} where window_start < ${new Date(now * 1000).toISOString()}::timestamptz
        order by window_start limit 500
      )`);
  }
}

async function verifyCaller(request: Request, body: Buffer, id: string, publicKey: string | null) {
  const key = publicKey && ed25519PublicKey(publicKey);
  if (!key) throw new ApiV1Error("AUTH_INVALID_SIGNATURE");
  const nowSeconds = Math.floor(Date.now() / 1000);
  const error = await verifySignedRequest({
    method: request.method,
    url: new URL(request.url),
    headers: request.headers,
    body,
    publicKey: key,
    nowSeconds,
    claimNonce: async (nonce, expires) => {
      await enforceRateLimit(id, nowSeconds);
      const bucketKey = `nonce:${id}:${sha256(nonce)}`;
      const windowStart = new Date(expires * 1000);
      const [inserted] = await db.insert(appRateLimits).values({ bucketKey, windowStart })
        .onConflictDoUpdate({
          target: appRateLimits.bucketKey,
          set: { windowStart },
          setWhere: lt(appRateLimits.windowStart, new Date(nowSeconds * 1000)),
        }).returning({ bucketKey: appRateLimits.bucketKey });
      return inserted !== undefined;
    },
  });
  if (error === "AUTH_INVALID_SIGNATURE") {
    await recordEvent({ type: "app.signature_failed", metadata: { callerId: id } });
  }
  if (error) throw new ApiV1Error(error);
}

type Gate = "app" | "manager" | "pairing";
type Caller = {
  appId: string | null;
  managerId: string | null;
  scopes: readonly string[];
};

export function requireScope(caller: Caller, scope: string): void {
  if (!caller.scopes.includes(scope)) throw new ApiV1Error("SCOPE_DENIED");
}

export async function handleV1(
  request: Request,
  gate: Gate,
  handler: (caller: Caller, body: Buffer) => Promise<unknown>,
): Promise<Response> {
  const trace = requestId();
  let signResponse: ((response: Response) => Promise<Response>) | undefined;

  try {
    if (await isLocked()) throw new ApiV1Error("SYSTEM_LOCKED");
    const link = gate === "pairing" ? null : await activeManager();
    if (gate !== "pairing" && !link) throw new ApiV1Error("MANAGER_NOT_INSTALLED");

    if (await readMaintenance() || await getMaintenanceState()) {
      throw new ApiV1Error("MAINTENANCE_MODE");
    }

    const body = await readBody(request);
    const caller: Caller = { appId: null, managerId: null, scopes: [] };
    if (gate === "app") {
      const id = request.headers.get("X-Omini-App-Id");
      if (!id) throw new ApiV1Error("AUTH_MISSING");
      const app = appIdSchema.safeParse(id).success ? await findRuntimeApp(id) : null;
      if (!app) throw new ApiV1Error("AUTH_INVALID_SIGNATURE");
      await verifyCaller(request, body, `app:${id}`, app.publicKey);
      const problem = runtimeAppProblem(app, await configuredSiteUrl());
      if (problem === "DOMAIN_TRUST_MISMATCH") {
        await recordEvent({ type: "app.domain_mismatch", metadata: { appId: id } });
      }
      if (problem) throw new ApiV1Error(problem);
      if (app.runtimeTier !== "light" || !Array.isArray(app.grantedScopes) ||
          !app.grantedScopes.every((scope) => typeof scope === "string")) throw new ApiV1Error("SCOPE_DENIED");
      caller.appId = id;
      caller.scopes = app.grantedScopes;
    } else if (gate === "manager" && link) {
      const id = request.headers.get("X-Omini-Manager-Id");
      if (!id) throw new ApiV1Error("AUTH_MISSING");
      if (!z.uuid().safeParse(id).success || id !== link.managerId) throw new ApiV1Error("BRIDGE_AUTH_FAILED");
      const coreKey = coreSigningKey();
      await verifyCaller(request, body, `manager:${id}`, link.publicKey);
      const nonce = request.headers.get("X-Omini-Nonce") ?? "";
      signResponse = async (response) => {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const bytes = new Uint8Array(await response.clone().arrayBuffer());
        const payload = canonicalRequest(`RESPONSE-${response.status}`, new URL(request.url), timestamp, nonce, bytes);
        response.headers.set("X-Omini-Timestamp", timestamp);
        response.headers.set("X-Omini-Nonce", nonce);
        response.headers.set("X-Omini-Signature", sign(null, Buffer.from(payload), coreKey).toString("base64url"));
        return response;
      };
      caller.managerId = id;
    }

    const response = apiResponse(trace, { data: await handler(caller, body) });
    return signResponse ? await signResponse(response) : response;
  } catch (error) {
    const failure = error instanceof ApiV1Error ? error : new ApiV1Error("INTERNAL_ERROR");
    if (!(error instanceof ApiV1Error)) console.error("API v1 请求处理失败。", { requestId: trace });
    const response = apiResponse(trace, { error: failure });
    return signResponse ? signResponse(response) : response;
  }
}

