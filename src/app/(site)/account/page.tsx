import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AccountSignInGate } from "@/components/account/account-sign-in-gate";
import { USER_CENTER_ROOT } from "@/lib/account-nav";
import { getCurrentUser } from "@/lib/auth/session";

/**
 * `/account` —— 用户中心的入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是一跳，不是一页
 * ══════════════════════════════════════════════════════════════════════════
 * 用户中心真正的地址是 `/account/id/<uid>`（uid 是那个对外数字）。
 * 这一层只回答「你是谁」：
 *
 *   - 已登录 → 跳去你自己的那一页，**不留在这里**。留一个「请选一个用户」的中间页
 *     没有意义，而它还会多出一个「从 `/account` 进」与「从 `/account/id/1` 进」
 *     长得不一样的入口 —— 那种不一致正是这一跳要消掉的。
 *   - 未登录 → 就地弹登录框，登录后 `router.refresh()` 会重新走一遍这个判断。
 *
 * ⚠️ **它不 `notFound()`、也不跳首页。** 未登录不是一个错误，是「还没告诉我是谁」，
 * 所以给的是一个能立刻解决它的界面。
 */
export const metadata: Metadata = { title: "用户中心" };

export default async function AccountEntryPage() {
  const user = await getCurrentUser("site");

  if (user) redirect(USER_CENTER_ROOT);

  return <AccountSignInGate />;
}
