"use client";

import {
  CheckIcon,
  ExternalLinkIcon,
  LockIcon,
  LockOpenIcon,
  MoreHorizontalIcon,
  Trash2Icon,
} from "lucide-react";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  deleteCommentAction,
  moderateCommentAction,
} from "@/lib/actions/comments";
import { commentTargetHref, type CommentTarget } from "@/lib/comment-target";
import type { CommentStatus } from "@/lib/db/schema";

/**
 * 一条评论的审核操作。
 *
 * ── 删除要确认，其它三档不确认 ──────────────────────────────────────────
 * 「通过」「锁定」「悄悄话」都是**可逆**的：再点一次另一个就能改回来，而审核本来就是
 * 反复看的过程 —— 每一步都弹一次确认会让人开始盲点「确定」，那反而毁掉了确认框的意义。
 *
 * 删除不可逆（硬删除，连子树与配图一起走），所以它单独走确认，并且把「连带删掉几条回复」
 * 写在确认框里 —— 那是这个动作最容易被人低估的地方。
 *
 * 按钮只是界面表现，每个操作都会在服务端重新校验权限；这里隐藏按钮从来不是安全边界。
 */
export function CommentRowActions({
  id,
  status,
  authorName,
  target,
  replyCount,
}: {
  id: string;
  status: CommentStatus;
  authorName: string;
  /** 这条评论挂在什么上面。目标没了是 null —— 那时菜单里不出现「查看原文」。 */
  target: CommentTarget | null;
  /** 连带会删掉的回复条数，用来在确认框里说清楚后果。 */
  replyCount: number;
}) {
  const toast = useToast();
  const modal = useModal();
  const [pending, setPending] = React.useState(false);

  async function setStatus(next: CommentStatus, label: string) {
    setPending(true);
    try {
      const result = await moderateCommentAction(id, next);
      if (!result.ok) {
        toast.error("操作失败", result.message);
        return;
      }
      toast.success(label);
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: "删除这条评论？",
      description: "此操作不可撤销。",
      content: (
        <div className="space-y-2">
          <p className="font-medium text-foreground">{authorName} 的评论</p>
          {replyCount > 0 ? (
            <p>其下 {replyCount} 条回复将一并删除，配图一并从媒体库删除。</p>
          ) : (
            <p>配图将一并从媒体库删除。</p>
          )}
        </div>
      ),
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await deleteCommentAction(id);
      if (!result.ok) {
        toast.error("删除失败", result.message);
        return;
      }
      toast.success("评论已删除");
    } finally {
      setPending(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={pending}
            aria-label={`${authorName} 的评论操作`}
          >
            <MoreHorizontalIcon />
          </Button>
        }
      />

      <DropdownMenuContent align="end" className="min-w-40">
        {/*
          当前状态那一项不显示：菜单里列出「设为它已经是的状态」等于提供一个点了没反应
          的按钮，而人会以为是点了没生效。
        */}
        {status !== "approved" ? (
          <DropdownMenuItem
            onClick={() => void setStatus("approved", "已通过")}
          >
            <CheckIcon />
            通过
          </DropdownMenuItem>
        ) : null}

        {status === "locked" ? (
          <DropdownMenuItem
            onClick={() => void setStatus("approved", "已解除锁定")}
          >
            <LockOpenIcon />
            解除锁定
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            onClick={() => void setStatus("locked", "已锁定（等同垃圾评论）")}
          >
            <LockIcon />
            锁定
          </DropdownMenuItem>
        )}

        {status !== "whisper" ? (
          <DropdownMenuItem
            onClick={() => void setStatus("whisper", "已改为悄悄话")}
          >
            转为悄悄话
          </DropdownMenuItem>
        ) : null}

        {target ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              render={
                <a
                  href={commentTargetHref(target)}
                  target="_blank"
                  rel="noreferrer noopener"
                />
              }
            >
              <ExternalLinkIcon />
              查看原文
            </DropdownMenuItem>
          </>
        ) : null}

        <DropdownMenuSeparator />

        <DropdownMenuItem variant="destructive" onClick={() => void remove()}>
          <Trash2Icon />
          删除
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
