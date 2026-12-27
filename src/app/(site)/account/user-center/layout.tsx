import type { Metadata } from "next";
import type { ReactNode } from "react";

import { AccountSignInGate } from "@/components/account/account-sign-in-gate";
import { UserCenterRail } from "@/components/account/user-center-rail";
import { getAccountViewer } from "@/lib/account/profile";

/**
 * 用户中心的外壳：左栏 + 右栏。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它与 `/account/id/[uid]` 那一层**不是**同一个东西，别再合并
 * ══════════════════════════════════════════════════════════════════════════
 * 那个地址族装的是**某个人的公开主页**，长着一副「简历」的样子。这一层装的才是
 * 用户中心：一条左栏、四个子页、当前项高亮。地址里**没有 uid** ——「谁的用户中心」
 * 由会话决定。
 *
 * ── 版式照站主 2026-09-19 给的参考图（Apple 账户那一页）───────────────
 * 左栏窄（桌面约三分之一）、右栏宽。左栏那一条（返回入口、头像与名字、导航）四个
 * 子页**共用**，所以它在布局里、不在各页里 —— 各页写一遍的话，改一次要改四处，
 * 而漏掉的那一处只在进那一页时才看得出来。
 *
 * ⚠️ 它因此**不再用 `AccountShell`**：那个壳是给公开主页那一族用的（它的导航在
 * 公开主页上已经撤掉了，见那边的说明）。两族的左栏内容不同，共用一个壳只会让
 * 「谁该显示什么」重新变成一个开关。
 *
 * ── 鉴权放在这一层 ──────────────────────────────────────────────────────
 * 此前这条注释说「把关交给各子页」。现在反过来：用户中心**整体**都要求登录，
 * 没有哪一页是例外，而各页各判一次的话 —— 新加一页忘了写就是「未登录也能看」，
 * 而那一页大概正是最不该漏的。未登录时就地渲染登录表单，不跳走。
 */
export const metadata: Metadata = { title: "用户中心" };

export default async function UserCenterLayout({
  children,
}: {
  children: ReactNode;
}) {
  const viewer = await getAccountViewer();

  if (viewer === null) return <AccountSignInGate />;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <div className="gap-10 lg:flex">
        <div className="lg:w-56 lg:shrink-0">
          <UserCenterRail />
        </div>

        <div className="mt-10 min-w-0 flex-1 lg:mt-0">{children}</div>
      </div>
    </div>
  );
}
