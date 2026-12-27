import type { Metadata } from "next";

import { UsersPlaceholderPage } from "@/components/dashboard/users-placeholder";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";

/**
 * 消息管理 —— 站点对用户发出的消息，以及他们之间的私信。
 *
 * ⚠️ **这一页是空的**（站主 2026-09-12 明说「后两个页面暂时留空」）。
 * 它存在、能点进来，并且说清将来做什么 —— 理由写在
 * `components/dashboard/users-placeholder.tsx` 的文件头。
 *
 * 📌 做之前要先定一件事：**本站现在没有任何消息模型** —— 没有表、没有服务层、
 * 没有「谁能给谁发」的规则。这一页的难度不在界面，在那个模型。

 * ── 将来要做的事 ──────────────────────────────────────────────────
 * 原本渲染在界面上，改成注记在这里 —— 那是给动手的人看的备忘，不是给站主看的说明。
 *   - 系统通知的投递记录（「你的文章被通过了」这类自动消息）
 *   - 用户之间的私信，以及审核与举报入口
 *   - 把某个人拉黑 / 限制发送，与前台的举报流程对接
 */
export const metadata: Metadata = { title: "消息管理" };

export default async function UsersMessagesPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  return (
    <UsersPlaceholderPage
      title="消息管理"
      summary="站内消息与通知的收发记录。"
    />
  );
}
