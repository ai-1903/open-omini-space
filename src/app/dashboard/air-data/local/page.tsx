import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { STORAGE_NAME } from "@/lib/brand";

/**
 * 旧地址：本机存储。
 *
 * 页面内容（本机存储的说明段）随 Air Data 一起搬进了
 * `/dashboard/settings/files/storage`，在存储目标列表下方。与上一页同一条判据：
 * 保留一次跳转，不渲染界面、不读数据。
 */
export const metadata: Metadata = { title: `本机存储 · ${STORAGE_NAME}` };

export default async function LocalStoragePage() {
  redirect("/dashboard/settings/files/storage");
}
