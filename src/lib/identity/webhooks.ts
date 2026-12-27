import "server-only";

import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { and, asc, eq, isNotNull, isNull, lte } from "drizzle-orm";

import { getDisclosableMembershipClaimsForUser } from "@/lib/modules/commerce-identity-seam";
import { db } from "@/lib/db";
import {
  identityClients,
  identityConsents,
  identityWebhookDeliveries,
} from "@/lib/db/schema";
import { findIdentityById } from "@/lib/identity/directory";
import { isIdpLive } from "@/lib/identity/mode";
import { signJwt } from "@/lib/identity/oauth/jwt";
import { isPrivateAddress } from "@/lib/security/private-address";
import { getCommittedSettingValue } from "@/lib/services/settings";

const SITE_URL_KEY = "site.url";
const WEBHOOK_TIMEOUT_MS = 5000;
const WEBHOOK_JWT_TTL_SECONDS = 120;
const BATCH_CHUNK_SIZE = 200;
const MAX_RETRY_ATTEMPTS = 12;

const RETRY_DELAYS_MS = [
  30_000,
  120_000,
  600_000,
  1_800_000,
  3_600_000,
] as const;

export type WebhookMembershipPayload = {
  active: true;
  tiers: Array<{
    slug: string;
    name: string;
    badge_label: string;
    expires_at: number | null;
  }>;
} | null;

export type WebhookDeliveryResult =
  | { ok: true; status: number; body: Record<string, unknown> }
  | { ok: false; status: number; error: string };

export type ClientResyncResult = {
  ok: boolean;
  totalUsers: number;
  batchesSent: number;
  error: string | null;
};

export type ClientPingResult = {
  ok: boolean;
  reconnected: boolean;
  resyncedUsers: number;
  error: string | null;
};

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let draining = false;

/**
 * 校验并规范化 Webhook URL（在后台保存配置与发送前共用）。
 * 生产环境仅允许 HTTPS，拒绝包含认证信息或非法协议的地址。
 */
export function validateWebhookUrl(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Webhook 地址「${trimmed}」不是合法的 URL。`);
  }

  const isProd = process.env.NODE_ENV === "production";
  if (parsed.protocol !== "https:" && (isProd || parsed.protocol !== "http:")) {
    throw new Error("Webhook 地址必须使用 HTTPS 协议。");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Webhook 地址不得包含用户名或密码。");
  }

  return parsed.toString();
}

/**
 * 发送前检查目标地址不落入内网私有网段（生产环境强制；开发/联调环境放行本地回环）。
 */
async function assertWebhookTargetSafe(urlString: string): Promise<void> {
  const parsed = new URL(urlString);
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) return;

  if (parsed.protocol !== "https:") {
    throw new Error("生产环境禁止向非 HTTPS 地址发送 Webhook。");
  }

  const records = await lookup(parsed.hostname, { all: true });
  if (records.length === 0) {
    throw new Error("无法解析 Webhook 目标主机地址。");
  }
  for (const record of records) {
    if (isPrivateAddress(record.address)) {
      throw new Error("Webhook 目标地址解析到私有或保留网段，已拒绝发送。");
    }
  }
}

async function resolveWebhookIssuer(): Promise<string> {
  const configured = await getCommittedSettingValue<string>(SITE_URL_KEY, "");
  const normalized = configured.trim().replace(/\/+$/, "");
  if (normalized.length > 0) return normalized;

  const envUrl = (process.env.SITE_URL ?? "").trim().replace(/\/+$/, "");
  return envUrl.length > 0 ? envUrl : "http://localhost:5500";
}

function toMembershipPayload(
  tiers: Awaited<ReturnType<typeof getDisclosableMembershipClaimsForUser>>,
): WebhookMembershipPayload {
  if (tiers.length === 0) return null;
  return {
    active: true,
    tiers: tiers.map(({ slug, name, badge_label, expires_at }) => ({
      slug,
      name,
      badge_label,
      expires_at,
    })),
  };
}

/**
 * 向指定从站发送一条 EdDSA 签名的 Webhook 事件。
 * 强制禁止重定向，分别核对 HTTP 状态与 JSON 载荷中的 `ok === true`。
 */
export async function sendSignedWebhookEvent(input: {
  clientId: string;
  webhookUrl: string;
  claims: Record<string, unknown>;
}): Promise<WebhookDeliveryResult> {
  try {
    await assertWebhookTargetSafe(input.webhookUrl);
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error: error instanceof Error ? error.message : "目标地址校验失败",
    };
  }

  const iss = await resolveWebhookIssuer();
  const iat = Math.floor(Date.now() / 1000);
  const jwt = await signJwt({
    iss,
    aud: input.clientId,
    iat,
    exp: iat + WEBHOOK_JWT_TTL_SECONDS,
    jti: randomUUID(),
    ...input.claims,
  });

  try {
    const response = await fetch(input.webhookUrl, {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ token: jwt }),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      return {
        ok: false,
        status: response.status,
        error: `Webhook 目标返回重定向（HTTP ${response.status}），已拒绝跟随`,
      };
    }

    const contentType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() || "unknown";
    const rawText = await response.text().catch(() => "");
    let parsed: unknown = null;
    if (rawText.length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    const body =
      parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;

    if (response.status === 200 && body && body.ok === true) {
      return { ok: true, status: 200, body };
    }

    let detail: string;
    if (body && typeof body.msg === "string" && body.msg.trim().length > 0) {
      detail = `HTTP ${response.status}：${body.msg.trim()}`;
    } else if (body && typeof body.error === "string" && body.error.trim().length > 0) {
      detail = `HTTP ${response.status}（${body.error.trim()}）`;
    } else if (response.status === 404) {
      detail = `HTTP 404（返回 ${contentType}，从站路由未注册或 WordPress 固定链接未刷新）`;
    } else {
      const snippet = rawText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
      detail = snippet
        ? `HTTP ${response.status}（${contentType}：${snippet}）`
        : `HTTP ${response.status}（${contentType}）`;
    }

    console.warn("[identity/webhooks] delivery failed", {
      clientId: input.clientId,
      url: input.webhookUrl,
      status: response.status,
      contentType,
      detail,
    });

    return {
      ok: false,
      status: response.status,
      error: detail,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

function nextRetryDelayMs(attempts: number): number {
  const idx = Math.min(Math.max(attempts, 0), RETRY_DELAYS_MS.length - 1);
  return RETRY_DELAYS_MS[idx]!;
}

/**
 * 记录从站掉线并合并入队一条整站重连补推任务（同一客户端仅保留一条待重试记录）。
 */
async function markClientOfflineAndEnqueue(
  clientId: string,
  errorMessage: string,
): Promise<void> {
  const now = new Date();
  const safeError = errorMessage.slice(0, 300);

  await db
    .update(identityClients)
    .set({
      webhookOnline: false,
      webhookLastError: safeError,
    })
    .where(eq(identityClients.clientId, clientId));

  const [existing] = await db
    .select({
      id: identityWebhookDeliveries.id,
      attempts: identityWebhookDeliveries.attempts,
    })
    .from(identityWebhookDeliveries)
    .where(
      and(
        eq(identityWebhookDeliveries.clientId, clientId),
        eq(identityWebhookDeliveries.status, "pending"),
      ),
    )
    .limit(1);

  const nextAt = new Date(
    now.getTime() + nextRetryDelayMs(existing?.attempts ?? 0),
  );

  if (existing) {
    await db
      .update(identityWebhookDeliveries)
      .set({
        event: "membership.batch_sync",
        userId: null,
        lastError: safeError,
        nextAttemptAt: nextAt,
      })
      .where(eq(identityWebhookDeliveries.id, existing.id));
  } else {
    await db.insert(identityWebhookDeliveries).values({
      clientId,
      userId: null,
      event: "membership.batch_sync",
      status: "pending",
      attempts: 0,
      nextAttemptAt: nextAt,
      lastError: safeError,
    });
  }

  scheduleRetryTimer(nextAt.getTime() - now.getTime());
}

async function markClientOnlineAndClearPending(clientId: string): Promise<void> {
  const now = new Date();
  await Promise.all([
    db
      .update(identityClients)
      .set({
        webhookOnline: true,
        webhookLastSyncedAt: now,
        webhookLastError: null,
      })
      .where(eq(identityClients.clientId, clientId)),
    db
      .update(identityWebhookDeliveries)
      .set({
        status: "delivered",
        deliveredAt: now,
        lastError: null,
      })
      .where(
        and(
          eq(identityWebhookDeliveries.clientId, clientId),
          eq(identityWebhookDeliveries.status, "pending"),
        ),
      ),
  ]);
}

function scheduleRetryTimer(delayMs: number): void {
  const bounded = Math.max(5_000, Math.min(delayMs, 3_600_000));
  if (retryTimer !== null) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void processDueWebhookDeliveries();
  }, bounded);
  if (typeof retryTimer === "object" && "unref" in retryTimer) {
    retryTimer.unref();
  }
}

/**
 * 对指定客户端执行全量会员状态补推（`membership.batch_sync`）。
 * 用于：从站掉线恢复在线后的自动重建对齐，以及后台管理页「立即同步全部会员」。
 */
export async function resyncClientMemberships(
  clientId: string,
): Promise<ClientResyncResult> {
  if (!(await isIdpLive())) {
    return { ok: false, totalUsers: 0, batchesSent: 0, error: "统一身份中心未处于主站模式。" };
  }

  const [client] = await db
    .select({
      clientId: identityClients.clientId,
      webhookUrl: identityClients.webhookUrl,
      status: identityClients.status,
    })
    .from(identityClients)
    .where(eq(identityClients.clientId, clientId))
    .limit(1);

  if (!client || client.status !== "active" || !client.webhookUrl) {
    return {
      ok: false,
      totalUsers: 0,
      batchesSent: 0,
      error: "该应用未配置有效的 Webhook 地址或已停用。",
    };
  }

  const snapshotAt = Date.now();
  const consents = await db
    .select({
      userId: identityConsents.userId,
      scopes: identityConsents.scopes,
      revokedAt: identityConsents.revokedAt,
    })
    .from(identityConsents)
    .where(eq(identityConsents.clientId, client.clientId));

  // 保留曾授权会员的账号，以便补发离线期间遗漏的撤销。
  const membershipConsent = new Map<string, boolean>();
  for (const row of consents) {
    if (!row.scopes.includes("membership")) continue;
    membershipConsent.set(
      row.userId,
      row.revokedAt === null || membershipConsent.get(row.userId) === true,
    );
  }

  const items: Array<{ sub: string; membership: WebhookMembershipPayload }> = [];
  for (const [userId, allowed] of membershipConsent) {
    const identity = await findIdentityById(userId);
    if (!identity) continue;
    const tiers = allowed ? await getDisclosableMembershipClaimsForUser(userId) : [];
    items.push({
      sub: identity.ssoId,
      membership: toMembershipPayload(tiers),
    });
  }

  let batchesSent = 0;
  if (items.length === 0) {
    const ping = await sendSignedWebhookEvent({
      clientId: client.clientId,
      webhookUrl: client.webhookUrl,
      claims: { event: "ping" },
    });
    if (!ping.ok) {
      await markClientOfflineAndEnqueue(client.clientId, ping.error);
      return { ok: false, totalUsers: 0, batchesSent: 0, error: ping.error };
    }
    await markClientOnlineAndClearPending(client.clientId);
    return { ok: true, totalUsers: 0, batchesSent: 0, error: null };
  }

  for (let i = 0; i < items.length; i += BATCH_CHUNK_SIZE) {
    const chunk = items.slice(i, i + BATCH_CHUNK_SIZE);
    const res = await sendSignedWebhookEvent({
      clientId: client.clientId,
      webhookUrl: client.webhookUrl,
      claims: {
        event: "membership.batch_sync",
        membership_snapshot_at: snapshotAt,
        items: chunk,
      },
    });
    if (!res.ok) {
      await markClientOfflineAndEnqueue(client.clientId, res.error);
      return {
        ok: false,
        totalUsers: items.length,
        batchesSent,
        error: res.error,
      };
    }
    batchesSent++;
  }

  await markClientOnlineAndClearPending(client.clientId);
  return {
    ok: true,
    totalUsers: items.length,
    batchesSent,
    error: null,
  };
}

/**
 * 探测从站连通性；若从站此前处于掉线状态，探测成功后立即补推全部授权用户会员状态。
 */
export async function pingClientWebhook(
  clientId: string,
): Promise<ClientPingResult> {
  if (!(await isIdpLive())) {
    return {
      ok: false,
      reconnected: false,
      resyncedUsers: 0,
      error: "统一身份中心未处于主站模式。",
    };
  }

  const [client] = await db
    .select({
      clientId: identityClients.clientId,
      webhookUrl: identityClients.webhookUrl,
      webhookOnline: identityClients.webhookOnline,
      status: identityClients.status,
    })
    .from(identityClients)
    .where(eq(identityClients.clientId, clientId))
    .limit(1);

  if (!client || client.status !== "active" || !client.webhookUrl) {
    return {
      ok: false,
      reconnected: false,
      resyncedUsers: 0,
      error: "该应用未配置有效的 Webhook 地址或已停用。",
    };
  }

  const ping = await sendSignedWebhookEvent({
    clientId: client.clientId,
    webhookUrl: client.webhookUrl,
    claims: { event: "ping" },
  });

  if (!ping.ok) {
    await markClientOfflineAndEnqueue(client.clientId, ping.error);
    return {
      ok: false,
      reconnected: false,
      resyncedUsers: 0,
      error: ping.error,
    };
  }

  if (!client.webhookOnline) {
    const resync = await resyncClientMemberships(client.clientId);
    return {
      ok: resync.ok,
      reconnected: true,
      resyncedUsers: resync.totalUsers,
      error: resync.error,
    };
  }

  await markClientOnlineAndClearPending(client.clientId);
  return {
    ok: true,
    reconnected: false,
    resyncedUsers: 0,
    error: null,
  };
}

/**
 * 用户会员状态变更时（新购、续费、升级、退款、后台调整），向其所有已授权 `membership`
 * 且配置了 `webhookUrl` 的活跃从站实时推送最新快照。
 *
 * 若某从站此前掉线且本次恢复连通，立即补推该从站全部授权用户的最新状态。
 */
export async function notifyUserMembershipChanged(userId: string): Promise<void> {
  try {
    if (!(await isIdpLive())) return;

    const snapshotAt = Date.now();
    const targets = await db
      .select({
        clientId: identityClients.clientId,
        webhookUrl: identityClients.webhookUrl,
        webhookOnline: identityClients.webhookOnline,
        scopes: identityConsents.scopes,
      })
      .from(identityConsents)
      .innerJoin(
        identityClients,
        eq(identityConsents.clientId, identityClients.clientId),
      )
      .where(
        and(
          eq(identityConsents.userId, userId),
          isNull(identityConsents.revokedAt),
          eq(identityClients.status, "active"),
          isNotNull(identityClients.webhookUrl),
        ),
      );

    const eligible = targets.filter(
      (row) => row.webhookUrl && row.scopes.includes("membership"),
    );
    if (eligible.length === 0) return;

    const identity = await findIdentityById(userId);
    if (!identity) return;

    const tiers = await getDisclosableMembershipClaimsForUser(userId);
    const membership = toMembershipPayload(tiers);

    await Promise.all(
      eligible.map(async (target) => {
        const res = await sendSignedWebhookEvent({
          clientId: target.clientId,
          webhookUrl: target.webhookUrl!,
          claims: {
            event: "membership.updated",
            sub: identity.ssoId,
            membership_snapshot_at: snapshotAt,
            membership,
          },
        });

        if (res.ok) {
          if (!target.webhookOnline) {
            // 从站刚刚恢复在线：立即补推全部授权用户状态，消除掉线期间的漂移。
            await resyncClientMemberships(target.clientId);
          } else {
            await markClientOnlineAndClearPending(target.clientId);
          }
        } else {
          await markClientOfflineAndEnqueue(target.clientId, res.error);
        }
      }),
    );
  } catch (error) {
    console.error("[identity/webhooks] notifyUserMembershipChanged failed:", error);
  }
}

/**
 * 撤销某用户对某客户端的授权后，立即向该客户端推送 `membership: null`。
 */
export async function notifyClientConsentRevoked(
  userId: string,
  clientId: string,
): Promise<void> {
  try {
    if (!(await isIdpLive())) return;

    const [client] = await db
      .select({
        clientId: identityClients.clientId,
        webhookUrl: identityClients.webhookUrl,
        webhookOnline: identityClients.webhookOnline,
        status: identityClients.status,
      })
      .from(identityClients)
      .where(eq(identityClients.clientId, clientId))
      .limit(1);

    if (!client || client.status !== "active" || !client.webhookUrl) return;

    const snapshotAt = Date.now();
    const [currentConsent] = await db
      .select({ scopes: identityConsents.scopes })
      .from(identityConsents)
      .where(and(
        eq(identityConsents.clientId, clientId),
        eq(identityConsents.userId, userId),
        isNull(identityConsents.revokedAt),
      ))
      .limit(1);
    if (currentConsent?.scopes.includes("membership")) return;

    const identity = await findIdentityById(userId);
    if (!identity) return;

    const res = await sendSignedWebhookEvent({
      clientId: client.clientId,
      webhookUrl: client.webhookUrl,
      claims: {
        event: "membership.updated",
        sub: identity.ssoId,
        membership_snapshot_at: snapshotAt,
        membership: null,
      },
    });

    if (res.ok) {
      if (!client.webhookOnline) {
        await resyncClientMemberships(client.clientId);
      } else {
        await markClientOnlineAndClearPending(client.clientId);
      }
    } else {
      await markClientOfflineAndEnqueue(client.clientId, res.error);
    }
  } catch (error) {
    console.error("[identity/webhooks] notifyClientConsentRevoked failed:", error);
  }
}

/**
 * 处理到期的离线从站重连探测任务：
 * 先发 `ping`，一旦恢复在线立即执行 `resyncClientMemberships` 全量补齐。
 */
export async function processDueWebhookDeliveries(): Promise<void> {
  if (draining) return;
  draining = true;

  try {
    if (!(await isIdpLive())) return;

    const now = new Date();
    const dueRows = await db
      .select({
        id: identityWebhookDeliveries.id,
        clientId: identityWebhookDeliveries.clientId,
        attempts: identityWebhookDeliveries.attempts,
      })
      .from(identityWebhookDeliveries)
      .where(
        and(
          eq(identityWebhookDeliveries.status, "pending"),
          lte(identityWebhookDeliveries.nextAttemptAt, now),
        ),
      )
      .orderBy(asc(identityWebhookDeliveries.nextAttemptAt))
      .limit(20);

    for (const row of dueRows) {
      const ping = await pingClientWebhook(row.clientId);
      if (ping.ok) {
        continue;
      }

      const nextAttempts = row.attempts + 1;
      if (nextAttempts >= MAX_RETRY_ATTEMPTS) {
        await db
          .update(identityWebhookDeliveries)
          .set({
            status: "failed",
            attempts: nextAttempts,
            lastError: (ping.error ?? "多次重试仍不可达").slice(0, 300),
          })
          .where(eq(identityWebhookDeliveries.id, row.id));
      } else {
        const nextAt = new Date(Date.now() + nextRetryDelayMs(nextAttempts));
        await db
          .update(identityWebhookDeliveries)
          .set({
            attempts: nextAttempts,
            nextAttemptAt: nextAt,
            lastError: (ping.error ?? "从站暂不可达").slice(0, 300),
          })
          .where(eq(identityWebhookDeliveries.id, row.id));
      }
    }

    const [nextPending] = await db
      .select({ nextAttemptAt: identityWebhookDeliveries.nextAttemptAt })
      .from(identityWebhookDeliveries)
      .where(eq(identityWebhookDeliveries.status, "pending"))
      .orderBy(asc(identityWebhookDeliveries.nextAttemptAt))
      .limit(1);

    if (nextPending) {
      scheduleRetryTimer(nextPending.nextAttemptAt.getTime() - Date.now());
    }
  } catch (error) {
    console.error("[identity/webhooks] processDueWebhookDeliveries failed:", error);
  } finally {
    draining = false;
  }
}
