import "server-only";

import { cache } from "react";

import { getCommittedSettingValues } from "@/lib/services/settings";
import {
  PROTECTED_FEATURES,
  riskThresholdValue,
  type ProtectedFeatureId,
} from "./features";
import { providerQueue, type ProviderId } from "./providers";
import { SECURITY_DEFAULTS, SECURITY_SETTING_KEYS } from "./settings";

/**
 * 安全相关的设置，一次读成一个运行时对象。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要有这一层，而不是让各处直接读设置
 * ══════════════════════════════════════════════════════════════════════════
 * 有两件事必须只做一次：
 *
 *   1. **收敛**。库里的值是 JSONB，可能是旧版本写的、被手工改坏的、或者根本不存在。
 *      「一个认不出的值该兜到哪里」属于这一层的知识（出厂值是关着还是开着、阈值越界
 *      怎么处理），散到调用点就会各处不同。
 *   2. **读哪一份**。前台判定要读**已发布**的那一份（开发模式时是快照），这条规则在
 *      `getCommittedSettingValues` 里。各处自己读的话，迟早有一处漏掉。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一次查询，不是十四次
 * ══════════════════════════════════════════════════════════════════════════
 * 这份策略要读 6 个总开关 + 每个受保护功能 2 项（开关与阈值），四档就是 14 个键。
 * 逐个 `getCommittedSettingValue` 会是 14 次查询，而这个函数在**每一次受保护的提交**
 * 上都要跑。所以用批量读取（`getCommittedSettingValues`）把它压成一条 `IN (...)`。
 *
 * 外面还包了一层 `cache()`：同一个请求里如果既渲染了页面又执行了 action，只读一次。
 */

export type SecurityPolicy = {
  /** 人机验证的总开关。关着时下面那些「哪个入口要验证」全都不生效。 */
  captchaEnabled: boolean;
  /** 降级链全断时是放行还是拦下。出厂拦下。 */
  allowWhenUnavailable: boolean;
  /** 有静默档的提供方默认走静默。 */
  silent: boolean;
  /** 风险评分的总开关。站主原话里的「智能强制验证」。 */
  riskEnabled: boolean;
  /** 行为日志的总开关。关掉之后一条事件都不写（评分也就没有依据了）。 */
  logEnabled: boolean;
  /** 已启用的提供方，**顺序即优先级**，第一项是默认首选。可能是空数组。 */
  providers: readonly ProviderId[];
  /** 每个受保护功能自己的开关。 */
  features: Record<ProtectedFeatureId, boolean>;
  /** 每个受保护功能的风险阈值。 */
  thresholds: Record<ProtectedFeatureId, number>;
};

async function readPolicy(): Promise<SecurityPolicy> {
  const keys = [
    SECURITY_SETTING_KEYS.captchaEnabled,
    SECURITY_SETTING_KEYS.providers,
    SECURITY_SETTING_KEYS.allowWhenUnavailable,
    SECURITY_SETTING_KEYS.silent,
    SECURITY_SETTING_KEYS.riskEnabled,
    SECURITY_SETTING_KEYS.logEnabled,
    ...PROTECTED_FEATURES.map((feature) => feature.enabledSetting),
    ...PROTECTED_FEATURES.map((feature) => feature.thresholdSetting),
  ];

  const values = await getCommittedSettingValues(keys);

  /*
    开关一律判 `=== true`。

    库里存的可能不是布尔（被手改过、旧版本写的字符串 "true"）。判 `=== true` 让所有
    「不是真正的 true」都落到关着那一档 —— 对一个**安全功能**来说这是唯一说得通的方向：
    设坏了应当是「不启用」，而不是「启用了一个行为不明的状态」。
  */
  const flag = (key: string, fallback: boolean): boolean => {
    const raw = values.get(key);
    return raw === undefined ? fallback : raw === true;
  };

  const features = {} as Record<ProtectedFeatureId, boolean>;
  const thresholds = {} as Record<ProtectedFeatureId, number>;

  for (const feature of PROTECTED_FEATURES) {
    features[feature.id] = flag(
      feature.enabledSetting,
      // 出厂「每个入口要不要验证」是关着的 —— 与总开关一致，理由见 settings.ts。
      false,
    );
    thresholds[feature.id] = riskThresholdValue(
      values.get(feature.thresholdSetting),
      feature,
    );
  }

  return {
    captchaEnabled: flag(
      SECURITY_SETTING_KEYS.captchaEnabled,
      SECURITY_DEFAULTS.captchaEnabled,
    ),
    allowWhenUnavailable: flag(
      SECURITY_SETTING_KEYS.allowWhenUnavailable,
      SECURITY_DEFAULTS.allowWhenUnavailable,
    ),
    silent: flag(SECURITY_SETTING_KEYS.silent, SECURITY_DEFAULTS.silent),
    riskEnabled: flag(
      SECURITY_SETTING_KEYS.riskEnabled,
      SECURITY_DEFAULTS.riskEnabled,
    ),
    logEnabled: flag(SECURITY_SETTING_KEYS.logEnabled, SECURITY_DEFAULTS.logEnabled),
    /*
      认不出的项在这里被丢掉、重复的项被去重、顺序原样保留 —— 见 `providerQueue`。
      空数组是一个**正常**状态（出厂就是这样），不是异常。
    */
    providers: providerQueue(values.get(SECURITY_SETTING_KEYS.providers)),
    features,
    thresholds,
  };
}

/**
 * 读当前策略。同一个请求内只读一次。
 *
 * `cache()` 是 React 的按请求去重（不是跨请求缓存），所以改了设置立刻生效 ——
 * 设置保存时会 `revalidatePath("/", "layout")`。
 */
export const getSecurityPolicy = cache(readPolicy);

/**
 * 这个入口**本身**被点名要求验证吗？
 *
 * 注意它**不含**风险评分那一条 —— 「分数低于阈值也要验证」是独立的一档，由
 * `challenge-runner` 与风险快照一起判。把两者混进一个函数会让「为什么这个人被要求验证」
 * 变得不可分解。
 */
export function featureAsksForCaptcha(
  policy: SecurityPolicy,
  feature: ProtectedFeatureId,
): boolean {
  return policy.captchaEnabled && policy.features[feature];
}
