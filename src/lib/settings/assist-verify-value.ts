import "server-only";

import { getCommittedSettingValue } from "@/lib/services/settings";

import {
  ASSIST_VERIFY_DEFAULTS,
  ASSIST_VERIFY_SETTING_KEYS,
} from "./assist-verify";

/**
 * 读「信息辅助验证」失败提示语。
 *
 * 读哪一份：已应用副本
 *
 * 用 `getCommittedSettingValue`，与页头、维护模式、外链检测等前台可见设置同一口径：
 * 站主保存并应用之后前台才变，草稿态不影响访客。同类的「站主可改的前台文案」都走
 * 本读法，流程页不例外。
 *
 * 空串回退到出厂值
 *
 * 该句是「信息辅助验证」失败后唯一的提示：空着的话用户只看到一片空白，不知道下一步
 * 该选别的验证方式。注册表该项设了 `required`，正常路径存不进空串；手工改库写进空串
 * 时在此处回退，表现与未配置一致。
 */
export async function getAssistVerifyFailureMessage(): Promise<string> {
  const message = await getCommittedSettingValue<string>(
    ASSIST_VERIFY_SETTING_KEYS.failureMessage,
    ASSIST_VERIFY_DEFAULTS.failureMessage,
  );

  return message.trim() === ""
    ? ASSIST_VERIFY_DEFAULTS.failureMessage
    : message;
}
