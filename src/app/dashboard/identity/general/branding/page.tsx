import type { Metadata } from "next";

import { SettingsHandoff } from "@/components/dashboard/settings-handoff";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `基础文本 · ${IDENTITY_NAME}` };

/**
 * 基础文本 —— **仅入口**，表单在设置里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这一页不是一张表单
 * ══════════════════════════════════════════════════════════════════════════
 * 这一页原先是骨架页，计划做成「显示名 / 图标 / 描述 / 条款链接」的编辑界面。
 * 冰糖把这几项注册进设置系统之后，**同一批字段在两边各有一格**了：设置里那张
 * 表单已经能改它们，这里再来一张就是第二份真相。
 *
 * 站主 2026-09-12 定：**不删这一格**（站在身份中心里的人不该被要求先去设置里找），
 * 但这里只留一个指路卡片。理由与实现见 `SettingsHandoff`。
 *
 * ⚠️ 导航里这一条、以及 `IDENTITY_NAV` 里的那一格都**保留**。删掉会让
 * 「身份中心 → 全局设置」这一组只剩两项，看起来像是漏了什么。
 */
export default async function IdentityBrandingPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  return <SettingsHandoff group="identity" section="branding" />;
}
