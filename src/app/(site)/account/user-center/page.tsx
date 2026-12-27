import { redirect } from "next/navigation";

/**
 * 用户中心的入口 —— 它是一跳，不是一页。
 *
 * 落到「个人信息」而不是别的：四个子页里它是最常来的那一处（改昵称、改签名都在
 * 这里）。做一个「请选择」的中间页没有意义，而它还会多出一个长得不一样的入口。
 */
export default function UserCenterIndexPage() {
  redirect("/account/user-center/profile");
}
