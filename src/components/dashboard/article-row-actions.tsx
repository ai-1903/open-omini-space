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
  deleteArticleAction,
  setArticleStatusAction,
} from "@/lib/actions/articles";
import type { ArticleStatus } from "@/lib/db/schema";

/**
 * 列表行的操作菜单。
 *
 * 删除走确认弹窗 —— 这是不可撤销的硬删除，一次误点不该毁掉一篇文章。
 * 发布与降级同样确认：前者让文章对所有人可见，后者把它从公开页面撤下。
 *
 * 按钮只是界面表现，每个操作都会在服务端重新校验权限；这里隐藏按钮只是
 * 顺手，从来不是安全边界。
 */
export function ArticleRowActions({
  id,
  title,
  status,
  slug,
  likeCount,
  viewCount,
}: {
  id: string;
  title: string;
  status: ArticleStatus;
  slug: string;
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
      title: publishing ? "发布此文章？" : "降级为草稿？",
      description: publishing ? undefined : "降级后发布时间将被清空。",
      primaryLabel: publishing ? "确认发布" : "降级为草稿",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await setArticleStatusAction(
        id,
        publishing ? "published" : "draft",
      );

      if (!result.ok) {
        toast.error("操作失败", result.message);
        return;
      }

      toast.success(publishing ? "文章已发布" : "已降级为草稿");
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: "删除此文章？",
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
      await deleteArticleAction(id);
      // 成功后 action 会重定向，重定向信号以异常形式抛出，属于正常路径。
    } catch {
      // 交给重定向处理。
    } finally {
      setPending(false);
    }
  }

  return (
    <ListRowMenu label={`《${title}》的操作`} disabled={pending}>
      {/*
        编辑器在 `/dashboard/editor/<id>` —— 标题链接用的就是它。
        这里曾经写的是 `/dashboard/articles/<id>/edit`，那个路由不存在，点了就是
        404（而列表页标题点进去却是好的，所以一直没人发现）。
      */}
      <DropdownMenuItem
        render={<Link href={`/dashboard/editor/${id}`} />}
      >
        <PencilIcon />
        编辑
      </DropdownMenuItem>

      {isPublished ? (
        <DropdownMenuItem
          render={
            <a
              href={`/posts/${slug}`}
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
            降级为草稿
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
        计数**不是**只能由行为累加出来的量 —— 站主可以在这里直接摆弄它们（迁移过来的
        老站要接上原有的阅读量、一次误刷要抹掉）。理由见 `services/content-counts.ts`。
      */}
      <DropdownMenuItem
        onClick={() =>
          void adjustContentCounts({
            modal,
            toast,
            kind: "article",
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
