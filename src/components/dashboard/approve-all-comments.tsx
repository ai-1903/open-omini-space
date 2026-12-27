"use client";

import { CheckCheckIcon } from "lucide-react";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { approveAllPendingCommentsAction } from "@/lib/actions/comments";

/**
 * 一键通过全部待审评论。
 *
 * ── 为什么它值得一个专门的按钮 ──────────────────────────────────────────
 * 一个开「先审后发」的站点，某天可能积下几十条待审。逐条点「通过」不是审核，是体力活，
 * 而体力活的结局通常是站主把审核策略改成「不审核」—— 那是把一个真实的安全损失，换来的
 * 只是少点几十次。这个按钮让「先审后发」在积压时仍然可用。
 *
 * ── 它要确认，而且说清楚通过了几条 ──────────────────────────────────────
 * 它一次放行一批内容，是页面上影响面最大的动作。确认框里写明条数，而不是含糊的「确定
 * 要通过全部吗」—— 数量本身就是这次决定里最关键的信息（3 条和 300 条是两件事）。
 *
 * 待审为 0 时**不渲染**，而不是渲染一个禁用状态的按钮：一个永远点不动的按钮只会让人
 * 想问「它为什么点不动」。
 */
export function ApproveAllComments({ pendingCount }: { pendingCount: number }) {
  const toast = useToast();
  const modal = useModal();
  const [pending, setPending] = React.useState(false);

  if (pendingCount === 0) return null;

  async function approveAll() {
    const confirmed = await modal.confirm({
      size: "sm",
      variant: "confirm",
      title: "通过全部待审评论？",
      description: `${pendingCount} 条评论将立即对读者可见。`,
      primaryLabel: `通过 ${pendingCount} 条`,
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await approveAllPendingCommentsAction();

      if (!result.ok) {
        toast.error("操作失败", result.message);
        return;
      }

      toast.success(
        result.data.count === 0
          ? "没有需要通过的评论"
          : `已通过 ${result.data.count} 条评论`,
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => void approveAll()}
    >
      <CheckCheckIcon data-icon="inline-start" />
      通过全部待审（{pendingCount}）
    </Button>
  );
}
