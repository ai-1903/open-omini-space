import "server-only";

import { getMfaFeatures, type MfaFeatures } from "@/lib/identity/mfa/features";
import { getDescriptor } from "@/lib/settings/registry";
import { valueSchemaFor } from "@/lib/settings/schema";
import { recordEvent } from "@/lib/services/security-events";
import { upsertSetting } from "@/lib/services/settings";

import { IdentityConsoleError } from "./shared";

/**
 * 第二因素的**两个总开关** —— 后台控制台的写入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  关掉它到底做了什么（站主 2026-09-13 定的语义）
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   > **关闭 = 全站不再要求这一枚第二因素，含已经开了的人。**
 *
 * 三件事同时发生，缺一不可（缺了就会出现「开关看起来在工作、实际没有」）：
 *
 *   1. **登录时不再问** —— `beginLogin()` 走 `getActiveSecondFactors()`，
 *      它已经把这个开关算进去了；
 *   2. **提权时也不再问** —— `signInWithSiteSession()` 用的是同一个函数；
 *   3. **不能再新开** —— 前台的开启动作会拒（见 `lib/account/mfa-api` 那一侧）。
 *
 * ⚠️ 凭据**保留**。重新打开就恢复，不需要任何人重新登记。
 * 这与「清掉凭据」是两件完全不同的事，别顺手做后者。
 *
 * 📌 所以这是一个**降低全站安全等级**的动作，而它是站主明确选的。
 * 留痕（`identity.mfaFeatureChanged`）的理由就在这里：事后只有那条日志能回答
 * 「什么时候、谁、把哪一枚关掉了」。
 */

/** 功能 id → 设置键。⚠️ 键名是接口，改了等于把已经存进去的值作废。 */
export const MFA_FEATURE_KEYS = {
  totp: "identity.mfa.totpEnabled",
  passkey: "identity.mfa.passkeyEnabled",
} as const;

export type MfaFeatureId = keyof typeof MFA_FEATURE_KEYS;

/** 给人看的名字。⚠️ 与注册表里的 `label` 保持一致（探针会对账）。 */
export const MFA_FEATURE_LABELS: Record<MfaFeatureId, string> = {
  totp: "双重验证",
  passkey: "Passkey",
};

/**
 * 打开或关掉其中一个总开关，返回**两个**开关的新值。
 *
 * ⚠️ 返回两个而不是一个：界面上它们各自一页，但下一次读要拿到完整状态
 * （`router.refresh()` 之后那一页要重新渲染）。返回一个只会让调用方再查一次。
 */
export async function setMfaFeature(input: {
  feature: MfaFeatureId;
  enabled: boolean;
}): Promise<MfaFeatures> {
  const key = MFA_FEATURE_KEYS[input.feature];

  /*
    ⚠️ 注册表里没有这一项就**抛**，不兜默认值。

    与 `console/mode.ts` 同一条理由：那是「这一层的契约被上游改掉了」的信号，
    而不是用户输入错误 —— 兜过去的话，开关会**静默地存不进任何地方**，
    而界面上一切正常（保存成功、toast 也弹了）。
  */
  const descriptor = getDescriptor(key);

  if (!descriptor) {
    throw new IdentityConsoleError(
      "invalid_input",
      `设置注册表里没有 "${key}"。第二因素开关无处可写。`,
    );
  }

  /*
    ⚠️ 值仍然过一遍注册表的 schema。这里传进来的只有布尔，看着多余 ——
    但它是「这一项的值该怎么校验」的**唯一**来源，绕过它等于在别处再定一份规则。
  */
  const parsed = valueSchemaFor(descriptor).safeParse(input.enabled);

  if (!parsed.success) {
    throw new IdentityConsoleError(
      "invalid_input",
      `「${descriptor.label}」的值不合法。`,
    );
  }

  const result = await upsertSetting({
    key,
    value: parsed.data,
    category: descriptor.group,
    description: descriptor.description,
    exposure: descriptor.exposure,
  });

  if (!result.ok) {
    throw new IdentityConsoleError("invalid_input", result.message);
  }

  /*
    ⚠️ **先写、后记**。反过来的话，一次失败的写入会留下一条「开关变了」的日志，
    而它没有发生 —— 审计里一条不实的记录比缺一条更坏。
  */
  await recordEvent({
    type: "identity.mfaFeatureChanged",
    metadata: { feature: input.feature, enabled: input.enabled },
  });

  return getMfaFeatures();
}
