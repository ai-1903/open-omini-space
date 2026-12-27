import type { Metadata } from "next";

import { SettingsHandoff } from "@/components/dashboard/settings-handoff";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `外观设计 · ${IDENTITY_NAME}` };

/**
 * 外观设计 —— **仅入口**，表单在设置里。
 *
 * 与「基础文本」同一处理，理由见那个文件与 `SettingsHandoff`。
 *
 * 📌 骨架页原先还写着「页面顶部的实时预览」与「预览按钮新窗口打开
 * `/dashboard/identity/preview/authorize`」。**那个预览页还在**
 * （`app/dashboard/identity/preview/authorize/page.tsx`），只是不再挂在这一页上 ——
 * 这里现在只剩一个去设置里的入口。要不要从设置那一页给个预览入口，是冰糖那边的
 * 界面，不在这一笔里。
 */
export default async function IdentityAppearancePage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  return <SettingsHandoff group="identity" section="appearance" />;
}
