import { redirect } from "next/navigation";

/**
 * Live Text 的旧概览地址。
 *
 * 概览页已取消，入口直接落在一言列表页。保留本地址并重定向，既有链接与书签仍可
 * 访问；侧边栏的落地页配置见 `lib/app-shell.ts` 的 LIVE_TEXT 声明。
 */
export default function LiveTextIndexPage() {
  redirect("/dashboard/live-text/texts");
}
