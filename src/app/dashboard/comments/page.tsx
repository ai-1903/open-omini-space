import { MessageSquareIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { ApproveAllComments } from "@/components/dashboard/approve-all-comments";
import { CommentRowActions } from "@/components/dashboard/comment-row-actions";
import { SegmentedLinkTabs } from "@/components/ui/segmented-picker";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { commentTargetHref, commentTargetLabel } from "@/lib/comment-target";
import type { CommentStatus } from "@/lib/db/schema";
import {
  COMMENT_STATUSES,
  commentStatusIds,
  commentStatusValue,
} from "@/lib/settings/comments";
import {
  countCommentsByStatus,
  listCommentsForModeration,
} from "@/lib/services/comments";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "评论" };

/**
 * 后台的评论审核。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是「先审后发」真正生效的地方
 * ══════════════════════════════════════════════════════════════════════════
 * 三档审核策略在前台的差别是可见性，而在后台它们都表现为「这里有一批东西要看」：
 *
 *   先审后发：新评论**没有发布**，只有这里点「通过」之后才会出现在文章页。
 *             所以这个页面是那条链路上唯一能放行的地方。
 *   先发后审：评论已经公开了，这里处理的是「站长还没亲自看过」的那批。
 *             处理与不处理都不影响读者看到什么。
 *   不审核：  新评论直接是「已通过」，队列通常是空的 —— 只有站长手动改过状态的才会出现。
 *
 * 页面本身不区分这三档：它只是把每条评论的状态如实显示出来，让站长决定。把它做成分档
 * 不同的界面会让「我现在看到的这条到底公没公开」变成一个要看设置才知道的问题。
 *
 * ── 为什么是卡片列表而不是表格 ──────────────────────────────────────────
 * 评论的内容长短差得很远，还要显示配图。表格的行高会被最长的那条拉到很高，而短内容
 * 那一行里其余几列就空着 —— 卡片列表让每条按自己的内容占地方。
 */

const STATUS_LABEL = Object.fromEntries(
  COMMENT_STATUSES.map((status) => [status.id, status.label]),
) as Record<CommentStatus, string>;

const STATUS_VARIANT = {
  pending: "outline",
  approved: "default",
  whisper: "secondary",
  locked: "destructive",
} as const satisfies Record<CommentStatus, string>;

/** 选项卡。`all` 放在最前面，因为它是最常用的入口。 */
const TABS = [
  { id: "all", label: "全部" },
  ...COMMENT_STATUSES.map((status) => ({
    id: status.id,
    label: status.label,
  })),
] as const;

export default async function CommentsPage(props: PageProps<"/dashboard/comments">) {
  const requested = (await props.searchParams).status;
  const status: CommentStatus | "all" =
    typeof requested === "string" &&
    (commentStatusIds as readonly string[]).includes(requested)
      ? commentStatusValue(requested)
      : "all";

  const [{ rows, total }, counts, time] = await Promise.all([
    listCommentsForModeration({ status }),
    countCommentsByStatus(),
    getTimeContext(),
  ]);

  const moderationPending = counts.pending;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">评论</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {total === 0
              ? "当前筛选下暂无评论。"
              : `当前筛选下共 ${total} 条。`}
          </p>
        </div>

        <ApproveAllComments pendingCount={moderationPending} />
      </div>

      {/*
        五档筛选带计数，窄屏按等分压缩会把标签截成省略号；改为按内容取宽并在
        容器内横向滚动，标签完整显示。
      */}
      <SegmentedLinkTabs
        ariaLabel="评论状态"
        scrollable
        minSegmentWidth="3.25rem"
        items={TABS.map((tab) => {
          const count = tab.id === "all" ? null : counts[tab.id];

          return {
            href:
              tab.id === "all"
                ? "/dashboard/comments"
                : `/dashboard/comments?status=${tab.id}`,
            label: count === null ? tab.label : `${tab.label} ${count}`,
            active: status === tab.id,
          };
        })}
      />

      {rows.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
            <MessageSquareIcon
              className="size-10 text-muted-foreground/35"
              strokeWidth={1.25}
              aria-hidden
            />
            <p className="text-sm text-muted-foreground">
              当前没有待处理的评论。
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id}>
              <Card>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">
                      {row.authorName}
                    </span>

                    {/*
                      访客邮箱是这条评论**唯一**不公开的信息，而它是后台能看到它的全部
                      理由（回信）。所以它在审核列表里就显示出来，而不是藏进详情页 ——
                      处理一条评论时正好是想回信的那一刻。
                    */}
                    {row.authorEmail ? (
                      <a
                        href={`mailto:${row.authorEmail}`}
                        className="text-xs text-muted-foreground hover:text-foreground"
                      >
                        {row.authorEmail}
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        （登录用户，无邮箱）
                      </span>
                    )}

                    <Badge
                      variant={STATUS_VARIANT[row.status]}
                      className="h-4 px-1.5 text-[10px]"
                    >
                      {STATUS_LABEL[row.status]}
                    </Badge>

                    {row.parentId ? (
                      <span className="text-xs text-muted-foreground">
                        回复 · {row.depth} 层
                      </span>
                    ) : null}

                    <span className="ml-auto text-xs text-muted-foreground">
                      {formatDateTime(row.createdAt, time)}
                    </span>

                    <CommentRowActions
                      id={row.id}
                      status={row.status}
                      authorName={row.authorName}
                      target={row.target}
                      replyCount={0}
                    />
                  </div>

                  <p className="text-sm leading-6 whitespace-pre-wrap text-foreground/90">
                    {row.content}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {row.target ? (
                      <Link
                        href={commentTargetHref(row.target)}
                        className="hover:text-foreground"
                      >
                        {commentTargetLabel(row.target)}
                      </Link>
                    ) : (
                      <span>（原文已不存在）</span>
                    )}

                    {row.moderatorNote ? (
                      <span className="rounded bg-muted px-1.5 py-0.5">
                        备注：{row.moderatorNote}
                      </span>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
