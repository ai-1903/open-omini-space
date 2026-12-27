import "server-only";

import { and, eq, isNull, lt } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityTokens,
  type IdentityToken,
  type NewIdentityToken,
} from "@/lib/db/schema";

import { hashSecret, randomToken } from "./crypto";

/*
  令牌的签发、查找与撤销。

  ── 库里只有摘要 ──────────────────────────────────────────────────────────
  与 `lib/auth/session.ts` 对会话令牌的处理逐字相同：**随机 32 字节 →
  SHA-256 入库**。库被读走也不等于身份被冒充。明文只在签发的那一刻返回一次。

  ── access 短、refresh 长 ────────────────────────────────────────────────
  access 是拿在手里到处用的那句凭据，泄露面最大，所以短（1 小时）。
  refresh 只用来换新的 access，暴露面小得多，所以长（30 天）——
  否则用户每天都要重新授权一次，而那种体验会逼着大家去调长 access。
*/

const ACCESS_TTL_MS = 60 * 60 * 1000; // 1 小时
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天

/**
 * 刷新时轮换旧令牌的**撤销原因**。
 *
 * ⚠️ 它不只是给人看的一句话 —— token 端点靠**比对这个字符串**来判断
 * 「有人拿一个被轮换掉的旧 refresh 来用」，而那正是**泄露的信号**（见
 * `api/identity/oauth/token` 里的重用检测）。所以这个常量必须两处共用：
 * 写在这里、用在两处。抄成两段字符串的话，改了一处另一处就静默失配，
 * 而失效的表现是「重用检测永远不触发」—— 一个只在出事的第天才发现的事。
 */
export const ROTATION_REASON = "刷新时轮换";

export type IssuedTokenPair = {
  /** 明文，只此一次。 */
  accessToken: string;
  /**
   * 明文，只此一次。**没请求 `offline_access` 时是 `null`** —— 那种情况下
   * 一个 refresh token 都不签发（不只是不返回）：用户拿不到的东西不该在库里
   * 留一把长期有效的钥匙。
   */
  refreshToken: string | null;
  accessExpiresAt: Date;
  refreshExpiresAt: Date | null;
  scopes: string[];
};

export async function issueTokenPair(input: {
  clientId: string;
  userId: string;
  scopes: readonly string[];
  /** 从 refresh 换来的那一对，指回它换掉的那一个。首次签发为 null。 */
  parentId?: string | null;
  metadata?: Record<string, unknown>;
  /**
   * 发不发 refresh token。**由调用方按 `offline_access` 决定**（OIDC 的规矩）。
   *
   * 默认 `true` 是给「刷新」那条路径用的 —— 那里本来就有一个 refresh 在手，
   * 换回来的当然还是 refresh。
   */
  includeRefresh?: boolean;
}): Promise<IssuedTokenPair> {
  const includeRefresh = input.includeRefresh ?? true;

  const accessToken = randomToken(32);
  const refreshToken = includeRefresh ? randomToken(32) : null;

  const now = Date.now();
  const accessExpiresAt = new Date(now + ACCESS_TTL_MS);
  const refreshExpiresAt = includeRefresh ? new Date(now + REFRESH_TTL_MS) : null;
  const scopes = [...input.scopes];

  /*
    ⚠️ 显式标注这个数组的类型。

    不加的话，TS 从**第一个元素**推断出 `kind: "access"` 是一个字面量类型，
    于是后面 push 一个 `kind: "refresh"` 的元素就报错 —— 而那句报错读起来像
    「refresh 不是合法的 kind」，会把人引去改枚举。
  */
  const rows: NewIdentityToken[] = [
    {
      tokenHash: hashSecret(accessToken),
      kind: "access",
      clientId: input.clientId,
      userId: input.userId,
      scopes,
      expiresAt: accessExpiresAt,
      parentId: input.parentId ?? null,
      metadata: input.metadata ?? null,
    },
  ];

  if (refreshToken !== null && refreshExpiresAt !== null) {
    rows.push({
      tokenHash: hashSecret(refreshToken),
      kind: "refresh",
      clientId: input.clientId,
      userId: input.userId,
      scopes,
      expiresAt: refreshExpiresAt,
      parentId: input.parentId ?? null,
      metadata: input.metadata ?? null,
    });
  }

  await db.insert(identityTokens).values(rows);

  return {
    accessToken,
    refreshToken,
    accessExpiresAt,
    refreshExpiresAt,
    scopes,
  };
}

/** 按明文令牌取那一行。**只有这里会做哈希，调用方不要自己算。** */
export async function findTokenByHash(
  tokenHash: string,
): Promise<IdentityToken | null> {
  const [row] = await db
    .select()
    .from(identityTokens)
    .where(eq(identityTokens.tokenHash, tokenHash))
    .limit(1);

  return row ?? null;
}

export async function findToken(token: string): Promise<IdentityToken | null> {
  return findTokenByHash(hashSecret(token));
}

/**
 * 这个令牌现在能不能用。
 *
 * ⚠️ 判据里**同时**包含「没被撤销」与「没过期」—— 少一个都会放行一个本该
 * 拒绝的令牌，而且两种漏法表现一样（接口正常返回数据）。
 */
export function isTokenUsable(
  token: Pick<IdentityToken, "kind" | "revokedAt" | "expiresAt">,
  expectedKind?: IdentityToken["kind"],
): boolean {
  if (token.revokedAt !== null) return false;
  if (token.expiresAt.getTime() <= Date.now()) return false;
  if (expectedKind !== undefined && token.kind !== expectedKind) return false;
  return true;
}

/**
 * 撤销一个令牌。
 *
 * `revokedAt` 与 `revokedReason` 必须**同时**写 —— 数据库那条
 * `identity_tokens_revocation_consistent` 约束会拦下只写一个的调用，
 * 那是有意的：只写时间的话，「为什么撤销」就永远查不出来了。
 *
 * 已经撤销过的不再重复写（保留最初的原因）。
 */
export async function revokeToken(
  tokenHash: string,
  reason: string,
): Promise<boolean> {
  const now = new Date();

  const revoked = await db
    .update(identityTokens)
    .set({ revokedAt: now, revokedReason: reason })
    .where(
      and(
        eq(identityTokens.tokenHash, tokenHash),
        isNull(identityTokens.revokedAt),
      ),
    )
    .returning({ id: identityTokens.id });

  return revoked.length > 0;
}

/**
 * 撤销某人 + 某应用名下的全部有效令牌。
 *
 * 用途是**授权码重放**（RFC 6749 §4.1.2）：一个码被兑换两次时，其中一次的
 * 结果是攻击者拿到的 —— 分不清是哪一次，所以只能把这一组全作废。
 *
 * ⚠️ 它比 RFC 说的范围**略宽**：标准只要求撤销「该码签发的」令牌，而这里
 * 连该用户在此应用上更早的会话一起撤销了。这是刻意的保守 —— 精确到那一次的
 * 代价是要在令牌表上再记一列来源码，而多撤销的那几个令牌，用户重新登录一次
 * 就回来了。**宁可让一个人重新登录，不要放着一个可能已被接管的会话。**
 */
export async function revokeTokensForClient(
  userId: string,
  clientId: string,
  reason: string,
): Promise<number> {
  const revoked = await db
    .update(identityTokens)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(
      and(
        eq(identityTokens.userId, userId),
        eq(identityTokens.clientId, clientId),
        isNull(identityTokens.revokedAt),
      ),
    )
    .returning({ id: identityTokens.id });

  return revoked.length;
}

/** 清掉早就过期的令牌行。与 `pruneExpiredSessions` 同一个套路，同样由 `lib/scheduler.ts` 调用。 */
export async function pruneExpiredTokens(): Promise<number> {
  const removed = await db
    .delete(identityTokens)
    .where(lt(identityTokens.expiresAt, new Date()))
    .returning({ id: identityTokens.id });

  return removed.length;
}
