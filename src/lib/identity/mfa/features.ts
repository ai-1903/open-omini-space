import "server-only";

import { getMfaStatus } from "@/lib/identity/mfa";
import { getCommittedSettingValue } from "@/lib/services/settings";

/**
 * 第二因素的**两个总开关** —— 全站范围，与「某个人开没开」是两件事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  语义（站主 2026-09-13 定，别自己发挥）
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   > **关闭 = 全站不再要求这一枚第二因素，含已经开了的人。**
 *
 * 凭据**保留**（重新打开就恢复），只是不再被要求、也不能新开。
 *
 * ⚠️ 所以关掉它的那一刻，所有开着 2FA 的账号都退回「只靠口令」。
 * **这是站主明确选的**，不是实现顺手做的 —— 那一页上必须把这件事说清楚，
 * 否则他关掉之后会以为「只是不让新人开了」。
 *
 * ── 缺省为什么是「开」────────────────────────────────────────────────────
 * 这个功能今天就在跑（前台「账户安全」页可以开启 TOTP 与 Passkey）。
 * 缺省成 `false` 会在升级的那一刻把所有人的第二因素悄悄停掉 ——
 * 而那种故障**不会有任何报错**，只是登录时不再问那一步。
 */
export type MfaFeatures = {
  /** 双重验证（TOTP）是否在全站启用。 */
  totp: boolean;
  /** Passkey 是否在全站启用。 */
  passkey: boolean;
};

/**
 * 两个总开关此刻的值。
 *
 * 📌 读的是**已发布版本**（`getCommittedSettingValue` 内部走快照）——
 * 这是运行时判定，「开发模式里还没应用」的改动不该影响正在登录的人。
 */
export async function getMfaFeatures(): Promise<MfaFeatures> {
  const [totp, passkey] = await Promise.all([
    getCommittedSettingValue<boolean>("identity.mfa.totpEnabled", true),
    getCommittedSettingValue<boolean>("identity.mfa.passkeyEnabled", true),
  ]);

  /*
    ⚠️ 读回来再判一次类型，而不是直接信。

    与 `binding.ts` 的 `resolveGraceDays()` 同一条理由：注册表管得住「从设置页存进来的」，
    管不住手工改库与更早的历史数据。一个非布尔的真值（字符串 `"false"`）在 `if` 里是
    **真**的 —— 站长明明关掉了，登录时还在问验证码。
  */
  return {
    totp: typeof totp === "boolean" ? totp : true,
    passkey: typeof passkey === "boolean" ? passkey : true,
  };
}

/**
 * 这个人此刻**实际生效**的第二因素 —— 已经算上全站的两个开关。
 *
 * ⚠️ **登录与提权都必须走这一个**，而不是直接看 `getMfaStatus()`。
 * 直接看的话，「全站关掉了双重验证」这件事对登录流程毫无影响 ——
 * 那就成了一个没人读的开关，而这一页会承诺一件它做不到的事。
 *
 * 📌 两个条件是与的关系：他有那种凭据，**且**那种凭据在全站启用着。
 */
export async function getActiveSecondFactors(userId: string): Promise<{
  totp: boolean;
  passkey: boolean;
}> {
  const [features, status] = await Promise.all([
    getMfaFeatures(),
    getMfaStatus(userId),
  ]);

  return {
    totp: features.totp && status.totp.enabled,
    passkey: features.passkey && status.passkeys > 0,
  };
}
