import type { Metadata } from "next";

import { AccountSettingsView } from "@/components/account/account-settings-view";
import { AccountSignInGate } from "@/components/account/account-sign-in-gate";
import { getAccountViewer } from "@/lib/account/profile";

/**
 * 登录与安全性。
 *
 * ⚠️ 这一页眼下复用着原来那份「账户设置」正文（`AccountSettingsView`）——
 * 它里面装的正是邮箱、统一身份绑定、第二因素、Passkey 与账户注销，都属于「登录与
 * 安全性」这一栏。拆成更细的子块是后面的事；先把入口与版式落到四个子页上。
 *
 * 📌 它与 `AccountSettingsView` 的关系是「一页引用一块」，不是「一份拷贝两处」——
 * 所以改那一块只有一处要改。
 */
export const metadata: Metadata = { title: "登录与安全性 · 用户中心" };

export default async function UserCenterSecurityPage() {
  const viewer = await getAccountViewer();

  if (viewer === null) return <AccountSignInGate />;

  return <AccountSettingsView uid={viewer.uid} />;
}
