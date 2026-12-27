import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

/*
  PKCE（RFC 7636）。

  ══════════════════════════════════════════════════════════════════════════
  它挡的是什么
  ══════════════════════════════════════════════════════════════════════════
  授权码是通过**浏览器重定向**送回去的，也就是它会经过浏览器的地址栏、
  历史记录、referrer。在公开客户端（SPA、原生 App）上，同一台设备上的另一个
  应用可能截获它。拿到授权码就能换令牌 —— PKCE 让这一步换不成：兑换时还要
  出示一个只在**发起授权的那一方**手里才有的 `code_verifier`。
  （做法是先给服务端一个哈希 `code_challenge`，兑换时给原文，服务端验哈希。）

  ══════════════════════════════════════════════════════════════════════════
  这个项目里它是**强制**的
  ══════════════════════════════════════════════════════════════════════════
  不是"public 客户端才要"。理由：机密客户端配上 PKCE 也一样安全，而"有些情况
  不用"这条规则会在实现里长出一个分支 —— 分支就是有人会走错的地方。
  OAuth 2.1 把 PKCE 定成所有授权码流程的必需项，这里跟它一致。
*/

/** 目前只支持 S256。`plain` 在 OAuth 2.1 里已被移除。 */
export const PKCE_METHOD = "S256";

export function isSupportedPkceMethod(method: string): boolean {
  return method === PKCE_METHOD;
}

/**
 * `code_verifier` 本身合不合法。
 *
 * RFC 7636 §4.1：43–128 个字符，字符集 `[A-Za-z0-9-._~]`。
 *
 * 下界 43 不是随便定的 —— 它对应 256 位熵的 base64url 编码。
 * 上界 128 是为了防止有人拿一个超长字符串来拖垮哈希计算。
 */
export function isWellFormedVerifier(verifier: string): boolean {
  if (verifier.length < 43 || verifier.length > 128) return false;
  return /^[A-Za-z0-9\-._~]+$/.test(verifier);
}

/** `code_challenge` 的形状：base64url(SHA-256) = 43 个字符。 */
export function isWellFormedChallenge(challenge: string): boolean {
  return /^[A-Za-z0-9\-_]{43}$/.test(challenge);
}

/** 由 verifier 算出它应有的 challenge。 */
export function challengeFromVerifier(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/**
 * 校验 verifier 与 challenge 是否配对。
 *
 * ⚠️ **用常量时间比对。** 这不是过度设计：challenge 是 verifier 的哈希，
 * 而逐字节提前返回的比法会泄露"前多少个字符猜对了"。配合大量尝试，
 * 攻击者可以逐位把 challenge 拼出来 —— 而拼出 challenge 就等于拿到 verifier，
 * PKCE 也就白做了。
 *
 * 长度不等直接 false：`timingSafeEqual` 对长度不等的输入会**抛异常**。
 * （`lib/auth/password.ts` 与 `lib/identity/crypto.ts` 里都有同样的守卫，
 * 理由一样。）
 */
export function verifyPkce(
  verifier: string,
  challenge: string,
  method: string,
): boolean {
  if (!isSupportedPkceMethod(method)) return false;
  if (!isWellFormedVerifier(verifier)) return false;
  if (!isWellFormedChallenge(challenge)) return false;

  const expected = Buffer.from(challengeFromVerifier(verifier), "utf8");
  const actual = Buffer.from(challenge, "utf8");
  if (expected.length !== actual.length) return false;

  return timingSafeEqual(expected, actual);
}

export type PkcePolicyClient = {
  clientType: "confidential" | "public";
  authorizationSecurityMode: "enhanced" | "standard";
};

export function isPkceRequiredForClient(client: PkcePolicyClient): boolean {
  if (client.clientType === "public") return true;
  return client.authorizationSecurityMode !== "standard";
}

export type AuthorizePkceVerdict =
  | {
      ok: true;
      codeChallenge: string | null;
      codeChallengeMethod: string | null;
    }
  | {
      ok: false;
      description: string;
    };

/**
 * 授权端点 PKCE 策略判定（RFC 7636 / RFC 9700）：
 * - Public Client 与 `enhanced` 模式强制要求 S256 PKCE；
 * - Confidential + `standard` 模式允许完全不携带 PKCE 参数；
 * - 若携带任一 PKCE 参数，则必须成对出现并完整通过 S256 与格式校验（禁止降级或半残参数）。
 */
export function evaluateAuthorizationPkce(
  client: PkcePolicyClient,
  codeChallenge: string | null,
  codeChallengeMethod: string | null,
): AuthorizePkceVerdict {
  const hasChallenge =
    typeof codeChallenge === "string" && codeChallenge.length > 0;
  const hasMethod =
    typeof codeChallengeMethod === "string" && codeChallengeMethod.length > 0;

  if (hasChallenge !== hasMethod) {
    return {
      ok: false,
      description:
        "Incomplete PKCE parameters (code_challenge and code_challenge_method must be provided together).",
    };
  }

  if (!hasChallenge && !hasMethod) {
    if (isPkceRequiredForClient(client)) {
      return {
        ok: false,
        description:
          "Missing PKCE parameters (code_challenge / code_challenge_method).",
      };
    }
    return {
      ok: true,
      codeChallenge: null,
      codeChallengeMethod: null,
    };
  }

  if (!isSupportedPkceMethod(codeChallengeMethod!)) {
    return {
      ok: false,
      description: "Only code_challenge_method=S256 is supported.",
    };
  }

  if (!isWellFormedChallenge(codeChallenge!)) {
    return {
      ok: false,
      description: "Malformed code_challenge.",
    };
  }

  return {
    ok: true,
    codeChallenge: codeChallenge!,
    codeChallengeMethod: codeChallengeMethod!,
  };
}

export type TokenPkceVerdict =
  | { ok: true }
  | { ok: false; description: string };

/**
 * Token 端点 PKCE 校验：
 * - 若授权码记录了 PKCE challenge，无论客户端当前模式如何都必须提供并验证 `code_verifier`（禁止降级）；
 * - 若授权码未记录 PKCE challenge，则仅当客户端为 Confidential + `standard` 且已通过客户端密钥认证时放行，
 *   并拒绝意外传入的 `code_verifier`。
 */
export function evaluateTokenPkce(input: {
  client: PkcePolicyClient;
  clientAuthenticatedWithSecret: boolean;
  storedChallenge: string | null;
  storedChallengeMethod: string | null;
  codeVerifier: string | null;
}): TokenPkceVerdict {
  const hasStoredChallenge =
    typeof input.storedChallenge === "string" &&
    input.storedChallenge.length > 0;
  const hasStoredMethod =
    typeof input.storedChallengeMethod === "string" &&
    input.storedChallengeMethod.length > 0;

  if (hasStoredChallenge || hasStoredMethod) {
    if (
      !hasStoredChallenge ||
      !hasStoredMethod ||
      !input.codeVerifier ||
      !verifyPkce(
        input.codeVerifier,
        input.storedChallenge!,
        input.storedChallengeMethod!,
      )
    ) {
      return { ok: false, description: "PKCE 校验未通过。" };
    }
    return { ok: true };
  }

  // 无 PKCE 授权码：必须同时满足 Confidential + standard + 已完成密钥认证
  if (
    isPkceRequiredForClient(input.client) ||
    !input.clientAuthenticatedWithSecret
  ) {
    return { ok: false, description: "PKCE 校验未通过。" };
  }

  if (input.codeVerifier !== null && input.codeVerifier.length > 0) {
    return {
      ok: false,
      description: "非 PKCE 授权码不得携带 code_verifier。",
    };
  }

  return { ok: true };
}
