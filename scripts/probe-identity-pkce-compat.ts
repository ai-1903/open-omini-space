/**
 * OAuth 2.0 / OIDC 授权安全模式与 PKCE 兼容策略纯函数探针。
 *
 * 环境：无数据库、无网络、无副作用（纯函数直接调用 `src/lib/identity/oauth/pkce.ts`）。
 * 覆盖：Public Client 强制 S256、Confidential 增强模式默认强制 PKCE、
 *       Confidential 常规兼容模式（无 PKCE + 客户端认证）、半残参数拦截、
 *       PKCE 降级/绕过拦截以及多余 code_verifier 拦截。
 */

import {
  challengeFromVerifier,
  evaluateAuthorizationPkce,
  evaluateTokenPkce,
  isPkceRequiredForClient,
  PKCE_METHOD,
  type PkcePolicyClient,
} from "@/lib/identity/oauth/pkce";

const VALID_VERIFIER = "a".repeat(48);
const WRONG_VERIFIER = "b".repeat(48);
const VALID_CHALLENGE = challengeFromVerifier(VALID_VERIFIER);

const PUBLIC_ENHANCED: PkcePolicyClient = {
  clientType: "public",
  authorizationSecurityMode: "enhanced",
};

const PUBLIC_MISCONFIGURED: PkcePolicyClient = {
  clientType: "public",
  authorizationSecurityMode: "standard",
};

const CONF_ENHANCED: PkcePolicyClient = {
  clientType: "confidential",
  authorizationSecurityMode: "enhanced",
};

const CONF_STANDARD: PkcePolicyClient = {
  clientType: "confidential",
  authorizationSecurityMode: "standard",
};

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` (${detail})` : ""}`);
  }
}

console.log("PKCE 与授权安全模式探针（纯函数，无副作用）");

// 1. 策略判定
check(
  "Public + enhanced 必须使用 PKCE",
  isPkceRequiredForClient(PUBLIC_ENHANCED) === true,
);
check(
  "Public 即使误配 standard 仍必须使用 PKCE",
  isPkceRequiredForClient(PUBLIC_MISCONFIGURED) === true,
);
check(
  "Confidential + enhanced 默认必须使用 PKCE",
  isPkceRequiredForClient(CONF_ENHANCED) === true,
);
check(
  "Confidential + standard 允许非 PKCE 兼容",
  isPkceRequiredForClient(CONF_STANDARD) === false,
);

// 2. Authorize 端点判定
const pubNoPkce = evaluateAuthorizationPkce(PUBLIC_ENHANCED, null, null);
check(
  "Public 无 PKCE 被拒绝且保持原有错误文案",
  !pubNoPkce.ok &&
    pubNoPkce.description ===
      "Missing PKCE parameters (code_challenge / code_challenge_method).",
);

const confEnhNoPkce = evaluateAuthorizationPkce(CONF_ENHANCED, null, null);
check("Confidential 增强模式无 PKCE 被拒绝", !confEnhNoPkce.ok);

const confStdNoPkce = evaluateAuthorizationPkce(CONF_STANDARD, null, null);
check(
  "Confidential 常规模式无 PKCE 放行并输出 null challenge（Cloudreve 场景）",
  confStdNoPkce.ok &&
    confStdNoPkce.codeChallenge === null &&
    confStdNoPkce.codeChallengeMethod === null,
);

const confStdHalf1 = evaluateAuthorizationPkce(
  CONF_STANDARD,
  VALID_CHALLENGE,
  null,
);
const confStdHalf2 = evaluateAuthorizationPkce(CONF_STANDARD, null, PKCE_METHOD);
check(
  "Confidential 常规模式仅传半个 PKCE 参数被拒绝",
  !confStdHalf1.ok && !confStdHalf2.ok,
);

const confStdPlain = evaluateAuthorizationPkce(
  CONF_STANDARD,
  VALID_CHALLENGE,
  "plain",
);
check("Confidential 常规模式传 plain 仍被拒绝（仅允许 S256）", !confStdPlain.ok);

const confStdWithPkce = evaluateAuthorizationPkce(
  CONF_STANDARD,
  VALID_CHALLENGE,
  PKCE_METHOD,
);
check(
  "Confidential 常规模式携带合法 S256 PKCE 正常绑定 challenge",
  confStdWithPkce.ok &&
    confStdWithPkce.codeChallenge === VALID_CHALLENGE &&
    confStdWithPkce.codeChallengeMethod === PKCE_METHOD,
);

// 3. Token 端点判定
const tokStdNoPkceAuthed = evaluateTokenPkce({
  client: CONF_STANDARD,
  clientAuthenticatedWithSecret: true,
  storedChallenge: null,
  storedChallengeMethod: null,
  codeVerifier: null,
});
check(
  "Token 端：Confidential 常规模式 + 密钥认证通过 + 无 PKCE 码放行",
  tokStdNoPkceAuthed.ok,
);

const tokStdNoPkceUnauthed = evaluateTokenPkce({
  client: CONF_STANDARD,
  clientAuthenticatedWithSecret: false,
  storedChallenge: null,
  storedChallengeMethod: null,
  codeVerifier: null,
});
check(
  "Token 端：未通过客户端密钥认证时拒绝无 PKCE 兑换",
  !tokStdNoPkceUnauthed.ok,
);

const tokDowngradeMissing = evaluateTokenPkce({
  client: CONF_STANDARD,
  clientAuthenticatedWithSecret: true,
  storedChallenge: VALID_CHALLENGE,
  storedChallengeMethod: PKCE_METHOD,
  codeVerifier: null,
});
check(
  "Token 端：授权时带了 PKCE，常规模式下不传 verifier 被拒绝（防降级）",
  !tokDowngradeMissing.ok,
);

const tokDowngradeWrong = evaluateTokenPkce({
  client: CONF_STANDARD,
  clientAuthenticatedWithSecret: true,
  storedChallenge: VALID_CHALLENGE,
  storedChallengeMethod: PKCE_METHOD,
  codeVerifier: WRONG_VERIFIER,
});
check(
  "Token 端：授权时带了 PKCE，传错 verifier 被拒绝",
  !tokDowngradeWrong.ok,
);

const tokStdWithValidPkce = evaluateTokenPkce({
  client: CONF_STANDARD,
  clientAuthenticatedWithSecret: true,
  storedChallenge: VALID_CHALLENGE,
  storedChallengeMethod: PKCE_METHOD,
  codeVerifier: VALID_VERIFIER,
});
check(
  "Token 端：常规模式下带 PKCE 授权 + 正确 verifier 放行",
  tokStdWithValidPkce.ok,
);

const tokUnexpectedVerifier = evaluateTokenPkce({
  client: CONF_STANDARD,
  clientAuthenticatedWithSecret: true,
  storedChallenge: null,
  storedChallengeMethod: null,
  codeVerifier: VALID_VERIFIER,
});
check(
  "Token 端：无 PKCE 授权码意外携带 code_verifier 被拒绝",
  !tokUnexpectedVerifier.ok,
);

const tokSwitchedBackToEnhanced = evaluateTokenPkce({
  client: CONF_ENHANCED,
  clientAuthenticatedWithSecret: true,
  storedChallenge: null,
  storedChallengeMethod: null,
  codeVerifier: null,
});
check(
  "Token 端：应用切回增强模式后，旧的无 PKCE 授权码被拒绝",
  !tokSwitchedBackToEnhanced.ok,
);

console.log(`\n结果：${passed} 通过，${failed} 失败`);
if (failed > 0) {
  process.exit(1);
}
