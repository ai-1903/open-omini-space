import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityClients, type IdentityClient } from "@/lib/db/schema";

import { verifySecret } from "./crypto";

/*
  接入应用（OAuth 客户端）的读取。

  这一层薄是**刻意**的：它只负责「按 client_id 取出那一行」和「验凭据」，
  不做任何授权决策。决策在 `oauth/authorize.ts` 与端点里 —— 那里能看到
  完整的请求上下文（scope 请求、PKCE、用户是谁），而这里只看得到一个 id。
*/

/** 按 `client_id` 取应用。没有就返回 `null`。 */
export async function findClientByClientId(
  clientId: string,
): Promise<IdentityClient | null> {
  const [row] = await db
    .select()
    .from(identityClients)
    .where(eq(identityClients.clientId, clientId))
    .limit(1);

  return row ?? null;
}

/** 这个应用现在能不能用。停用的应用一律拒绝，且**不区分**「不存在」与「被停用」。 */
export function isClientActive(client: IdentityClient): boolean {
  return client.status === "active";
}

/**
 * 校验应用凭据。
 *
 * ⚠️ **public 类型的应用永远返回 false。** 它们没有 secret（数据库那条约
 * `identity_clients_secret_matches_type` 约束保证了这一点），所以任何「secret」
 * 都不该被接受 —— 包括空字符串。少了这个提前返回，`verifySecret("", null)`
 * 这类调用会走进一个语义不明的分支。
 *
 * 比对本身是常量时间的，见 `crypto.ts` 的 `verifySecret`。
 */
export function verifyClientSecret(
  client: IdentityClient,
  secret: string,
): boolean {
  if (client.clientSecretHash === null) return false;
  return verifySecret(secret, client.clientSecretHash);
}
