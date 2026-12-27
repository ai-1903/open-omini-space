import type { Metadata } from "next";

import { AccountSettingsView } from "@/components/account/account-settings-view";

/**
 * 管理员查看**他人**的账户设置。
 *
 * ⚠️ 这一条路径是**唯一的例外**：自己的账户设置在用户中心
 * （`/account/user-center/settings`，地址里没有 uid）。这一条留着是因为「管理员
 * 能看别人的设置」是既有能力，清单没有要求去掉 —— 而它需要一个带 uid 的地址。
 *
 * 正文与用户中心那一页**共用一份**（`AccountSettingsView`），所以两处不会分叉。
 */
export const metadata: Metadata = { title: "账户设置 · 用户中心" };

export default async function AccountSettingsForUserPage(
  props: PageProps<"/account/id/[uid]/settings">,
) {
  const { uid } = await props.params;

  return <AccountSettingsView uid={Number(uid)} />;
}
