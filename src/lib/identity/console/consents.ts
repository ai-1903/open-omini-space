import "server-only";

import { and, count, desc, eq, isNull, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityClients,
  identityConsents,
  identityProducts,
} from "@/lib/db/schema";
import { findIdentityById } from "@/lib/identity/directory";
import { revokeTokensForClient } from "@/lib/identity/tokens";
import { notifyClientConsentRevoked } from "@/lib/identity/webhooks";
import { recordEvent } from "@/lib/services/security-events";

import { normalizePaging, notFound, type Paged, type PageInput } from "./shared";

/*
  授权记录 —— 谁授权了哪个应用。

  ══════════════════════════════════════════════════════════════════════════
  撤销授权为什么必须连令牌一起撤（这一页唯一会真出事的地方）
  ══════════════════════════════════════════════════════════════════════════
  `identity_consents.revoked_at` **只影响这一页显示什么**。真正让一个应用不能再以
  某个用户的名义换令牌的，是 `identity_tokens` 里那些 refresh 行有没有被撤销。

  只标 consents 的后果是安静而严重的：站长点了「撤销」，界面上那条记录变成已撤销，
  而那个应用手里的 refresh token 照样能换出新的 access token —— **一次看起来
  成功的撤销，实际上什么都没挡住**。所以 `revokeConsent` 里两件事一起做。
*/

export type ConsentSummary = {
  id: string;
  userId: string;
  /** 走 `directory.ts`，不查 `users` 表。 */
  userLabel: string;
  clientId: string;
  /** 查不到给 `null`，不丢行 —— 与 `sessions.ts` 同一条理由。 */
  clientName: string | null;
  productName: string | null;
  scopes: string[];
  grantedAt: Date;
  revokedAt: Date | null;
};

/** 撤销令牌时写进 `revoked_reason` 的理由。这一页的撤销没有单独的输入框。 */
const CONSENT_REVOKE_REASON = "管理员撤销授权";

export async function listConsents(
  input: PageInput & {
    userId?: string;
    clientId?: string;
    onlyActive?: boolean;
  } = {},
): Promise<Paged<ConsentSummary>> {
  const { limit, offset } = normalizePaging(input);

  const conditions: SQL[] = [];
  if (input.userId) conditions.push(eq(identityConsents.userId, input.userId));
  if (input.clientId) {
    conditions.push(eq(identityConsents.clientId, input.clientId));
  }
  if (input.onlyActive) conditions.push(isNull(identityConsents.revokedAt));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select({
        id: identityConsents.id,
        userId: identityConsents.userId,
        clientId: identityConsents.clientId,
        scopes: identityConsents.scopes,
        grantedAt: identityConsents.grantedAt,
        revokedAt: identityConsents.revokedAt,
        clientName: identityClients.name,
        // 产品名要跨两层：授权 → 应用 → 产品。左连接，应用没有产品时给 null。
        productName: identityProducts.name,
      })
      .from(identityConsents)
      .leftJoin(
        identityClients,
        eq(identityConsents.clientId, identityClients.clientId),
      )
      .leftJoin(
        identityProducts,
        eq(identityClients.productId, identityProducts.id),
      )
      .where(where)
      .orderBy(desc(identityConsents.grantedAt), identityConsents.id)
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(identityConsents).where(where),
  ]);

  // 用户称呼一个一个取 —— 与 `sessions.ts` 同一处取舍，那边写了理由（N+1、
  // 串行而不是并发、以及它该收口到哪里）。
  const labels = new Map<string, string>();
  for (const userId of new Set(rows.map((row) => row.userId))) {
    const profile = await findIdentityById(userId);
    labels.set(userId, profile ? profile.nickname || profile.username : userId);
  }

  return {
    items: rows.map((row) => ({
      ...row,
      scopes: row.scopes ?? [],
      userLabel: labels.get(row.userId) ?? row.userId,
    })),
    total: totals[0]?.total ?? 0,
  };
}

/**
 * 🔒 撤销一条授权，**并连带撤销该用户在该应用下的全部令牌**。
 *
 * ⚠️ 两件事必须都做，理由见文件头。顺序是先标 consents 再撤令牌 —— 反过来也成立，
 * 但这样在第一步与第二步之间中断时，留下的状态是「记录已撤销、令牌还在」，
 * 而那是下一个人重试时能修好的方向。
 *
 * ⚠️ `revokeTokensForClient(userId, clientId, reason)` 已经是按 **(user, client)**
 * 收窄的，不是按 client —— 所以直接用它，不需要再包一层。
 *
 * 幂等：已经撤销过的再调，只会重跑一遍令牌撤销（那是无害的，而且能修好中途失败的
 * 那一次），**不会**再记一条审计事件。
 */
export async function revokeConsent(id: string): Promise<void> {
  const [consent] = await db
    .select({
      id: identityConsents.id,
      userId: identityConsents.userId,
      clientId: identityConsents.clientId,
      revokedAt: identityConsents.revokedAt,
    })
    .from(identityConsents)
    .where(eq(identityConsents.id, id))
    .limit(1);

  if (!consent) notFound("这条授权记录");

  const alreadyRevoked = consent.revokedAt !== null;

  if (!alreadyRevoked) {
    await db
      .update(identityConsents)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(identityConsents.id, id),
          isNull(identityConsents.revokedAt),
        ),
      );
  }

  const revokedTokens = await revokeTokensForClient(
    consent.userId,
    consent.clientId,
    CONSENT_REVOKE_REASON,
  );

  if (!alreadyRevoked) {
    await recordEvent({
      type: "identity.consentRevoked",
      userId: consent.userId,
      metadata: { clientId: consent.clientId, revokedTokens },
    });
    void notifyClientConsentRevoked(consent.userId, consent.clientId);
  }
}
