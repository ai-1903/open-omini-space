import "server-only";

import { issueAuthorizationCode } from "@/lib/identity/codes";
import type { AuthorizationDecision } from "@/lib/identity/oauth/authorize";
import { recordConsent } from "@/lib/identity/oauth/consent";
import { recordEvent } from "@/lib/services/security-events";

/**
 * 授权通过之后的最后一步：发码、记下同意、拼出跳回应用的地址。
 *
 * ⚠️ **抽出来是因为它有两个调用方**，而这两个入口此前只差「要不要停下来问一句」：
 *
 *   1. 同意页的 action —— 用户点了「同意」；
 *   2. 授权端点 —— **已经有覆盖这次请求的同意记录**，不必再问（2026-09-18 加）。
 *
 * 复制一份的话，两边迟早不一样：先改的那边看着是对的，而漏掉的那一边的表现是
 * 「有时候记不住授权」，没有报错。同一条判据在那个文件（`actions/identity.ts`）
 * 的文件头里也写着，那是「同一个判断只写一处」的另一个样本。
 */

/**
 * ⚠️ **`record` 只在用户真的点过同意时为 true。**
 *
 * 自动放行（已有覆盖的同意）那一条路上，用户这一次**什么都没点**。把每一次自动
 * 放行都写成一次「同意」，会让后台那一页看起来像这个人反复在授权，而实际上他
 * 只点过一次 —— 审计记录回答的是「他什么时候同意的」，那是一个不该被刷新的时刻。
 *
 * 这也是 `identity_consents` 里 `granted_at` 只写一次、`updated_at` 只在范围真的
 * 变了才动的理由。
 */
export async function completeAuthorization(input: {
  decision: Extract<AuthorizationDecision, { kind: "proceed" }>;
  userId: string;
  record: boolean;
}): Promise<string> {
  const { decision, userId, record } = input;

  const issued = await issueAuthorizationCode({
    clientId: decision.client.clientId,
    userId,
    redirectUri: decision.redirectUri,
    scopes: decision.scopes,
    codeChallenge: decision.codeChallenge,
    codeChallengeMethod: decision.codeChallengeMethod,
    nonce: decision.nonce,
  });

  if (record) {
    await recordConsent({
      userId,
      clientId: decision.client.clientId,
      scopes: decision.scopes,
    });
  }

  void recordEvent({
    type: "identity.authorizeGranted",
    userId,
    feature: "identity.authorize",
    metadata: {
      clientId: decision.client.clientId,
      scopes: decision.scopes.join(" "),
    },
  });

  const target = new URL(decision.redirectUri);
  target.searchParams.set("code", issued.code);
  // `state` 必须原样带回，否则客户端没法把响应和它发起的请求对上。
  if (decision.state !== null) target.searchParams.set("state", decision.state);

  return target.toString();
}
