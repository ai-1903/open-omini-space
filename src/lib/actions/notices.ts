"use server";

import { requireDashboardEditorAction } from "@/lib/auth/guard";
import { logOperation } from "@/lib/logs/write";
import { refreshNotices, type NoticesFeed } from "@/lib/notices/feed";

/**
 * 手动刷新项目动态。
 *
 * `requireDashboardEditorAction()` 限制后台主动刷新。
 * 公告本身是公开消息；这里挡的是**这条网络请求**：一次手动刷新会真的打一次激活
 * 服务器，而那个入口不该让未登录的人按。
 *
 * 📌 与检查更新那一条不同，它**不记账**。公告的额度与「一小时三十次」是两套
 * （理由写在 `lib/notices/feed.ts`），而手动刷新本来就是人按的、频率天然有限。
 */
export async function refreshNoticesAction(): Promise<NoticesFeed> {
  const auth = await requireDashboardEditorAction();

  if (!auth.ok) {
    return { ok: false, message: auth.message };
  }

  const feed = await refreshNotices();

  /*
    手动刷新会真的打一次激活服务器，所以「谁在什么时候按的」值得留一条。
    级别按结果取：拉到了是 success，没拉到是 warning —— 后者站长需要知道。
  */
  await logOperation(auth.data.id, {
    level: feed.ok ? "success" : "warning",
    event: "notices.refreshed",
    message: feed.ok ? "手动刷新了项目动态。" : "手动刷新项目动态未拉到内容。",
    detail: { ok: feed.ok, count: feed.ok ? feed.notices.length : 0 },
  });

  return feed;
}
