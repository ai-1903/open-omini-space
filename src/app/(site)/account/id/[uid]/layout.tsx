import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AccountShell } from "@/components/account/account-shell";
import { getAccountProfile } from "@/lib/account/profile";

/**
 * 用户中心的外壳层。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一层只做两件事：把人找出来、把壳装上
 * ══════════════════════════════════════════════════════════════════════════
 * 「这个人是谁」在**这一层**解析一次，所以下面每一页都不必再解析一遍 uid ——
 * 那种重复迟早会出现两页对同一个地址给出不同结论的情况（一页说 `notFound`、
 * 另一页渲染出空字段）。
 *
 * ⚠️ **它不做鉴权。** 「谁能看什么」是各页自己的事：公开档案页对所有人开放，
 * 账户设置页只对本人与管理员 —— 两者的判据不同，放在这一层只能取更严的那个，
 * 而那会把公开档案页一起关掉。与 `(site)/layout.tsx`、`dashboard/layout.tsx`
 * 的分工是同一条：壳负责壳，把关负责把关。
 *
 * ⚠️ Next 16：`params` 是 Promise。`notFound()` 靠抛异常，**禁止 try/catch**。
 */
export const metadata: Metadata = { title: "用户中心" };

export default async function AccountLayout(
  props: LayoutProps<"/account/id/[uid]">,
) {
  const { uid: raw } = await props.params;

  // 地址里的号码不是数字、或者查无此人 —— 都走同一个 404。
  // 不区分「格式错」与「没这个人」：对访问者来说两者一样，而分开会让这个地址变成一个
  // **用户是否存在**的探测器。
  const uid = Number(raw);
  const profile = await getAccountProfile(uid);

  if (!profile) notFound();

  return (
    <AccountShell basePath={`/account/id/${profile.uid}`}>
      {props.children}
    </AccountShell>
  );
}
