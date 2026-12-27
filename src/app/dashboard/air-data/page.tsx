import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { STORAGE_NAME } from "@/lib/brand";

/**
 * 旧地址：存储目标。
 *
 * 用户 2026-10-15 要求把 Air Data 从控制台的「文件」分组搬进设置的文件分组，页面
 * 落在 `/dashboard/settings/files/storage`。
 *
 * 本页保留一次跳转而不是直接删掉：书签、文档与别处的链接都还指着旧地址，404 会让
 * 人以为功能没了。判据是本页只做跳转 —— 不渲染界面，也不读任何数据（鉴权由目标页
 * 再判一次，入口在侧边栏）。
 */
export const metadata: Metadata = { title: STORAGE_NAME };

export default async function AirDataPage() {
  redirect("/dashboard/settings/files/storage");
}
