import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/*
  统一身份中心的密码学原语。

  ── 为什么不引第三方包 ─────────────────────────────────────────────────────
  与 `lib/auth/password.ts` 选内置 scrypt 而非 bcrypt 是同一个理由：本项目在容器里
  构建，不为了这些能力再引入一套原生模块的编译依赖。这里用到的每一个东西
  （SHA-256 / 安全随机数 / 常量时间比对）都是 node:crypto 内置的。

  ── 这个文件里只有纯函数 ───────────────────────────────────────────────────
  **一个都不碰 SYSTEM_KEY、不碰数据库、不碰请求上下文。** 因此
  `scripts/probe-identity-crypto.ts` 可以逐条断言它们。

  从前这里还有一个 `deriveKey`（HKDF 从 SYSTEM_KEY 派生子密钥），它要读主密钥。
  它已经删掉了 —— 原因见文件尾部。
*/

/* -------------------------------------------------------------------------- */
/* 随机与摘要                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * 高熵随机令牌，base64url 编码。
 *
 * 默认 32 字节 = 256 位熵。**令牌的强度全部来自这里** —— 它会被直接交给用户
 * （授权码、access token、refresh token），所以除了「够长」没有别的补救手段。
 */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/**
 * 随机标识符，带可读前缀。
 *
 * 前缀是给人看的：日志里一眼能分辨这是 client_id 还是 interkey，
 * 而不用去查它出现在哪张表。**前缀不参与任何校验**，不要从它推断类型。
 */
export function randomId(prefix: string, bytes = 16): string {
  return `${prefix}_${randomBytes(bytes).toString("base64url")}`;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/**
 * 敏感值的摘要。**数据库里只存它，永不存明文。**
 *
 * 与 `lib/auth/session.ts` 里会话令牌的处理方式一致 —— 那里也是
 * 「随机 32B → SHA-256 入库」。同一套范式在这个项目里已经跑熟了。
 */
export function hashSecret(secret: string): string {
  return sha256Hex(secret);
}

/**
 * 常量时间比对。
 *
 * ⚠️ 长度不等时直接返回 false，**不要**走到 `timingSafeEqual` —— 它对长度不等
 * 的输入会**抛异常**。`lib/auth/password.ts` 里也做过同样的守卫，那里防的是
 * 「损坏的记录变成万能钥匙」，这里防的是「比对抛错变成 500」。
 */
export function verifySecret(secret: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashSecret(secret), "utf8");
  const expected = Buffer.from(expectedHash, "utf8");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/*
  ══════════════════════════════════════════════════════════════════════════
    ⚠️ 这个文件里删掉两样东西 —— 都说清楚为什么
  ══════════════════════════════════════════════════════════════════════════

  ── 一、`encryptString` / `decryptString` / `looksEncrypted` ──────────────
  它们**直接拿 SYSTEM_KEY 派生的密钥当数据密钥用**，没有信封、没有 `keyId`。
  三处（联邦凭据、本站自身的互联凭据、TOTP 密钥）确实一直是用它们加密的 ——
  能跑，但代价是**换主密钥就必须把库里所有密文重加密一遍**，而那正是
  密钥环这次要拆掉的东西。

  现在那些值走 `@/lib/keyring` 的 `sealValue("data", ...)` / `openValue(...)`：
  密文自带「是哪一代钥匙」（`enc:v2:data:N:`），于是轮换只是**密钥环里多一行**，
  数据一个字节都不动。

  ⚠️ **没有留兼容读取**：站主 2026-09-12 澄清「数据不保留、没有真正的 release」，
  所以旧格式（`enc:v1:`）的值会被**明确拒绝**并说明原因，而不是安静地解不开。
  （理由写在 `lib/keyring/seal.ts` 的 `readKeyId` 上。）

  ── 二、`deriveKey` ───────────────────────────────────────────────────────
  它从 SYSTEM_KEY 用 HKDF 派生一把用途专用的子密钥。最后一个生产调用方是
  ID Token 的签名钥匙（用途串 `identity:id-token-signing:v1`），而那把钥匙
  现在住在密钥环里 —— 于是这个函数没有调用方了。

  ⚠️ **删掉它是一件有意义的事，不是清理垃圾。** 「从主密钥派生任何东西」这个
  能力的存在本身，就是签名钥匙当初耦合上主密钥的那条路（换主密钥 → 签名身份
  跟着变 → 所有接入方手上的 JWKS 全部作废）。留着它，下一个人会再走一遍。

  删掉之后，**`SYSTEM_KEY` 的用途只剩「包住密钥环」一件事** —— 那正是这次
  重构的目标状态。从它派生出来的两把 KEK（`keyring:wrap:system:v1` /
  `keyring:wrap:recovery:v1`）在 `lib/keyring/keys.ts` 里，用途串写死；
  覆盖在 `scripts/probe-keyring.ts`。
*/
