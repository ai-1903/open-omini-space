"use client";

import {
  ExternalLinkIcon,
  HashIcon,
  PencilIcon,
  SendIcon,
  Trash2Icon,
  UndoIcon,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { adjustContentCounts } from "@/components/dashboard/adjust-counts";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { ListRowMenu } from "@/components/dashboard/content-list";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  deleteMomentAction,
  setMomentStatusAction,
} from "@/lib/actions/moments";
import type { MomentStatus } from "@/lib/db/schema";

/**
 * 瞬息列表行的操作菜单。
 *
 * 与 `article-row-actions.tsx` 是同一套：删除与状态变更都走确认弹窗，而每个操作在
 * 服务端**重新校验权限** —— 这里隐藏按钮只是顺手，从来不是安全边界。
 *
 * ── 为什么「查看公开页面」只在已发布时出现 ──────────────────────────────
 * 前台地址是 `/trice/<id>`，不是 `/moments/<id>` —— 地址与表名不是一回事，这个项目里
 * 一贯如此（文章的表叫 `articles`，地址却是 `/posts/<slug>`）。
 *
 * 草稿**不显示**这个入口：前台口径的读取只认已发布，草稿在那条地址上是 404。
 * 「摆一个点了 404 的入口比没有更糟」正是它当初整个缺席的原因，现在前台有了，
 * 这条判断就只剩下「草稿不给入口」这一半。
 *
 * 摘要取的是正文头几十个字，由列表页算好传进来 —— 确认框里要让人认得出**是哪一条**，
 * 而瞬息没有标题，「第 3 条」这种说法对不上任何东西。
 */
export function MomentRowActions({
  id,
  status,
  excerpt,
  likeCount,
  viewCount,
}: {
  id: string;
  status: MomentStatus;
  excerpt: string;
  likeCount: number;
  viewCount: number;
}) {
  const toast = useToast();
  const modal = useModal();

  const [pending, setPending] = React.useState(false);

  const isPublished = status === "published";

  async function toggleStatus() {
    const publishing = !isPublished;

    const confirmed = await modal.confirm({
      size: "sm",
      variant: publishing ? "confirm" : "warning",
      title: publishing ? "发布这条瞬息？" : "撤回为草稿？",
      description: publishing
        ? undefined
        : "撤回后发布时间将被清空；重新发布会得到一个新的时间。",
      primaryLabel: publishing ? "确认发布" : "撤回为草稿",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await setMomentStatusAction(
        id,
        publishing ? "published" : "draft",
      );

      if (!result.ok) {
        toast.error("操作失败", result.message);
        return;
      }

      toast.success(publishing ? "已发布" : "已撤回为草稿");
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: "删除这条瞬息？",
      description: "此操作不可撤销，所附图片与视频将一并从媒体库删除。",
      content: (
        <p className="text-muted-foreground">{excerpt}</p>
      ),
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      await deleteMomentAction(id);
      /*
        成功之后 action 会重定向。重定向信号在 Next 里以异常的形式抛出，属于正常
        路径 —— 这里必须接住它，否则会冒到错误边界上去。
      */
    } catch {
      // 交给重定向处理。
    } finally {
      setPending(false);
    }
  }

  return (
    <ListRowMenu label="当前瞬息的更多操作" disabled={pending}>
      <DropdownMenuItem render={<Link href={`/dashboard/moments/${id}/edit`} />}>
        <PencilIcon />
        编辑
      </DropdownMenuItem>

      {isPublished ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            render={
              <a
                href={`/trice/${id}`}
                target="_blank"
                rel="noreferrer noopener"
              />
            }
          >
            <ExternalLinkIcon />
            查看公开页面
          </DropdownMenuItem>
        </>
      ) : null}

      <DropdownMenuSeparator />

      <DropdownMenuItem onClick={() => void toggleStatus()}>
        {isPublished ? (
          <>
            <UndoIcon />
            撤回为草稿
          </>
        ) : (
          <>
            <SendIcon />
            发布
          </>
        )}
      </DropdownMenuItem>

      <DropdownMenuSeparator />

      <DropdownMenuItem
        onClick={() =>
          void adjustContentCounts({
            modal,
            toast,
            kind: "moment",
            id,
            likeCount,
            viewCount,
          })
        }
      >
        <HashIcon />
        调整计数
      </DropdownMenuItem>

      <DropdownMenuSeparator />

      <DropdownMenuItem variant="destructive" onClick={() => void remove()}>
        <Trash2Icon />
        删除
      </DropdownMenuItem>
    </ListRowMenu>
  );
}
