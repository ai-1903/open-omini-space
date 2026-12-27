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
import { deleteEssayAction, setEssayStatusAction } from "@/lib/actions/essays";
import type { EssayStatus } from "@/lib/db/schema";

/**
 * 随笔列表行的操作菜单。
 *
 * 与文章那一份形状一致（`article-row-actions.tsx`），但编辑链接指向
 * `/dashboard/essays/<id>/edit` —— 随笔与文章是两条独立的路由，不共用编辑器的地址。
 *
 * 删除走确认弹窗：这是不可撤销的硬删除。发布与转草稿同样确认 —— 前者让这篇对所有人
 * 可见，后者把它从公开页面撤下。
 *
 * 按钮只是界面表现，每个操作都会在服务端重新鉴权；这里隐藏按钮从来不是安全边界。
 */
export function EssayRowActions({
  id,
  title,
  status,
  slug,
  likeCount,
}: {
  id: string;
  title: string;
  status: EssayStatus;
  slug: string;
  likeCount: number;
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
      title: publishing ? "发布此随笔？" : "转为草稿？",
      description: publishing ? undefined : "转为草稿后，发布时间将被清空。",
      primaryLabel: publishing ? "确认发布" : "转为草稿",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await setEssayStatusAction(
        id,
        publishing ? "published" : "draft",
      );

      if (!result.ok) {
        toast.error("操作失败", result.message);
        return;
      }

      toast.success(publishing ? "随笔已发布" : "已转为草稿");
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: "删除此随笔？",
      description: "此操作不可撤销。",
      content: (
        <div className="space-y-2">
          <p className="font-medium text-foreground">《{title}》</p>
        </div>
      ),
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      await deleteEssayAction(id);
      // 成功后 action 会重定向，重定向信号以异常形式抛出，属于正常路径。
    } catch {
      // 交给重定向处理。
    } finally {
      setPending(false);
    }
  }

  return (
    <ListRowMenu label={`《${title}》的操作`} disabled={pending}>
      <DropdownMenuItem
        render={<Link href={`/dashboard/essays/${id}/edit`} />}
      >
        <PencilIcon />
        编辑
      </DropdownMenuItem>

      {isPublished ? (
        <DropdownMenuItem
          render={
            <a
              href={`/essays/${slug}`}
              target="_blank"
              rel="noreferrer noopener"
            />
          }
        >
          <ExternalLinkIcon />
          查看公开页面
        </DropdownMenuItem>
      ) : null}

      <DropdownMenuSeparator />

      <DropdownMenuItem onClick={() => void toggleStatus()}>
        {isPublished ? (
          <>
            <UndoIcon />
            转为草稿
          </>
        ) : (
          <>
            <SendIcon />
            发布
          </>
        )}
      </DropdownMenuItem>

      <DropdownMenuSeparator />

      {/*
        ⚠️ 随笔**只有点赞数**这一格 —— 它没有 `view_count` 列（见
        `services/content-counts.ts`）。弹窗那边少渲染一格，而不是给一个改了不生效的
        输入框。
      */}
      <DropdownMenuItem
        onClick={() =>
          void adjustContentCounts({
            modal,
            toast,
            kind: "essay",
            id,
            likeCount,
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
