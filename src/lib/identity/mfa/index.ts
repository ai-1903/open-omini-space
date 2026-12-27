import "server-only";

/*
  第二因素（Passkey 与双重验证）对外的**唯一入口**。

  ══════════════════════════════════════════════════════════════════════════
  为什么要有这个文件 —— 它是一个**约定**，不是一个便利
  ══════════════════════════════════════════════════════════════════════════
  `/api/identity/mfa/**` 那些路由处理器、以及将来接进登录流程的那一段，
  都应当只从这里 import。下面几件事因此有了唯一的落点：

  - **加密与解密只在 `credentials.ts` 里发生。** 调用方永远拿不到
    `secret_encrypted` 那一列的内容，也永远不碰 SYSTEM_KEY ——
    它们只看到「一串 base32」或者「一个布尔」。
  - **挑战的签发与消费只在 `challenges.ts` 里发生。** 谁都不该自己去
    `insert` 一行挑战，那太容易漏掉「先落库再返回」那条顺序。
  - **`users` 表从头到尾没被这一层查过**（要用户资料经 `directory.ts` 转手）。
    这条由 `pnpm check:identity` 强制，而这个文件是那条边界的门面。

  ⚠️ **`totp.ts` 与 `recovery.ts` 里那些纯函数也一并导出**，
  但它们**不构成对外接口** —— 它们是给探针喂官方向量用的。
  业务调用方要的是 `credentials.ts` 里那些按用户维度的动作；
  直接去调 `totpCode()` 拼一个校验流程，等于把「防重放怎么办」
  「未确认的凭据算不算数」这些判断重新做一遍，而每一条都可能做错。
*/

/* ---- 类型与错误 ---------------------------------------------------------- */

export { IdentityMfaError, type IdentityMfaErrorCode } from "./errors";

export type { RelyingParty } from "./relying-party";
export {
  isRelyingPartyConfigured,
  readRelyingParty,
  resolveRelyingParty,
  resolveRelyingPartyForHost,
} from "./relying-party";

/* 找回密码：用已注册的 Passkey 做一次断言 */

export {
  finishRecoveryIdentityKey,
  startRecoveryIdentityKey,
  startRecoveryIdentityKeyFor,
  type RecoveryIdentityKeyOutcome,
  type RecoveryIdentityKeyStart,
} from "./recovery-assertion";

export type {
  MfaStatus,
  PasskeySummary,
  StepUpProof,
  TotpEnrollment,
} from "./credentials";

export type {
  PasskeyDescriptor,
  RegisteredPasskey,
  StoredPasskey,
  VerifiedAssertion,
} from "./webauthn";

/* ---- 状态 ---------------------------------------------------------------- */

export { getMfaStatus } from "./credentials";

/* ---- 双重验证（TOTP + 恢复码） -------------------------------------------- */

export {
  startTotpEnrollment,
  beginTotpEnrollment,
  confirmTotpEnrollment,
  verifySecondFactor,
  disableTotp,
  regenerateRecoveryCodes,
  consumeRecoveryCode,
  assertStepUp,
} from "./credentials";

/* ---- Passkey ------------------------------------------------------------- */

export {
  listPasskeys,
  passkeyDescriptorsFor,
  startPasskeyRegistration,
  finishPasskeyRegistration,
  startPasskeyAuthentication,
  finishPasskeyAuthentication,
  removePasskey,
  renamePasskey,
} from "./credentials";

/* ---- 管理员路径：清掉**别人**的凭据 --------------------------------------- */

/*
  ⚠️ 这三个是唯一**不做现场证明**的第二因素入口，所以它们也在这个文件里被单独隔开。

  上面那一整段（`disableTotp` / `removePasskey` …）的调用者是**用户自己**，
  「你要先证明你是你」是它们守的东西；而管理员拿不出对方的验证器，要清的往往
  正是「最后一道」—— 那是丢设备的人唯一的退路。

  权限判断**不在这里**（服务层不做鉴权）：每个调用点都必须先过 `requireEditor("admin")`，
  或者跑在宿主机脚本里。详见 `./admin.ts` 头部那段。
*/
export {
  clearPasskeysFor,
  clearSecondFactorFor,
  disableTotpFor,
} from "./admin";

/* ---- 挑战 ----------------------------------------------------------------- */

/*
  ⚠️ `issueChallenge` / `consumeChallenge` 一并导出，但**业务调用方不要直接用**。

  正常的用法是上面那几个以 `start` 开头、以 `finish` 收尾的成对函数 ——
  它们已经把「先落库再返回」「校验之前先消费」这些顺序写死了。
  直接调这两个的话，那些顺序要靠调用方自己记，
  而漏掉任何一条都不会报错，只会让挑战变成可以重用的。

  导出它们是为了**探针**能单独测「消费是不是一次性的」这件事。
*/
export {
  issueChallenge,
  consumeChallenge,
  pruneExpiredChallenges,
  CHALLENGE_TTL_MS,
} from "./challenges";

/* ---- 纯函数：**给探针用**，业务调用方不要直接拿它拼流程 ------------------- */

export {
  DEFAULT_TOTP_PARAMETERS,
  DEFAULT_TOTP_WINDOW,
  base32Decode,
  base32Encode,
  formatTotpSecret,
  generateTotpSecret,
  normalizeTotpCode,
  otpauthUri,
  timeStepFor,
  totpCode,
  verifyTotpCode,
  type TotpAlgorithm,
  type TotpParameters,
} from "./totp";

export {
  RECOVERY_CODE_COUNT,
  formatRecoveryCode,
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
} from "./recovery";

export { userHandleFor, assertionCredential } from "./webauthn";
