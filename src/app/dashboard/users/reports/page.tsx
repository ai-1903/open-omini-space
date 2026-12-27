import type { Metadata } from "next";

import { UsersPlaceholderPage } from "@/components/dashboard/users-placeholder";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";

/**
 * 举报和申诉 —— 读者递上来的两件事，以及站长对它们的处置。
 *
 * ⚠️ **这一页是空的**（站主 2026-09-12 明说「后两个页面暂时留空」）。
 * 它存在、能点进来，并且说清将来做什么 —— 理由写在
 * `components/dashboard/users-placeholder.tsx` 的文件头。
 *
 * ── 为什么「举报」和「申诉」是**同一页** ────────────────────────────────
 * 它们看起来一个在告别人、一个在替自己说话，但在这个后台里是同一件事：
 * **一条等待处置的申诉材料**。处理的人、要做的判断（成立 / 不成立 / 需要补充）、
 * 处置之后要留的痕都是同一套。拆成两页的话，「我被封了但不服」和「这个人该被封」
 * 会变成两条各自演化的流程，而它们本来就该在同一个地方收口。
 *
 * 📌 做之前要先定的是**封禁本身**：`users.status` 里那个 `suspended` 至今
 * 全仓没有任何写入方（见 `lib/services/users.ts` 的 `updateUserProfile()`）。
 * 申诉是「对某个处置不服」，所以得先有那个处置。

 * ── 将来要做的事 ──────────────────────────────────────────────────
 * 原本渲染在界面上，改成注记在这里 —— 那是给动手的人看的备忘，不是给站主看的说明。
 *   - 前台的举报入口，以及它递到这里的队列
 *   - 对举报的处置：驳回 / 警告 / 限制 / 停用（会第一次真正用到 users.status）
 *   - 被处置者的申诉，以及撤销上一次处置的那一步
 */
export const metadata: Metadata = { title: "举报和申诉" };

export default async function UsersReportsPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  return (
    <UsersPlaceholderPage
      title="举报和申诉"
      summary="访客提交的举报，以及被停用账号的申诉。"
    />
  );
}
