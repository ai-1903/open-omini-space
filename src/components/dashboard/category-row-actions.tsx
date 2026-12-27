"use client";

import {
  ExternalLinkIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { ListRowMenu } from "@/components/dashboard/content-list";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { deleteCategoryAction } from "@/lib/actions/categories";

/**
 * 分类列表行的操作菜单。
 *
 * 结构照 `article-row-actions.tsx` —— 两处列表的行操作长得一样，用户只需要学一次。
 *
 * ── 删除为什么从编辑弹窗里搬到这里 ──────────────────────────────────────
 * 它原来挂在编辑弹窗的次要按钮上。那意味着「删除」藏在「编辑」后面：想删一个分类，
 * 得先打开一个标题写着「编辑分类」的弹窗。菜单是这一页所有行的操作的固定位置。
 *
 * ── 「编辑」为什么是回调而不是链接 ──────────────────────────────────────
 * 分类的编辑弹窗（字段、父分类选项）需要整个列表的数据，那状态在 `CategoryList` 里，
 * 这个组件只有一行的那几个属性。把它改成链接意味着要新建一个 `/categories/<id>/edit`
 * 路由 —— 为一个四个字段的表单加一个路由不值得。
 *
 * ── 界面上隐藏删除不是安全边界 ──────────────────────────────────────────
 * 系统分类不渲染「删除」，但真正的拦截在服务端（`deleteCategory` 会拒绝），因为请求
 * 完全可以绕过界面直接发出。
 */
export function CategoryRowActions({
  id,
  name,
  slug,
  isSystem,
  childCount,
  onEdit,
}: {
  id: string;
  name: string;
  slug: string;
  isSystem: boolean;
  /** 子分类数量。删除确认里要说明它们会被提升为顶层。 */
  childCount: number;
  onEdit: () => void;
}) {
  const toast = useToast();
  const modal = useModal();

  const [pending, setPending] = React.useState(false);

  async function remove() {
    const confirmed = await modal.confirm({
      variant: "warning",
      title: `删除「${name}」？`,
      description:
        childCount > 0
          ? `其下 ${childCount} 个子分类将提升为顶层分类。`
          : "此操作不可撤销。",
      content: (
        <div className="space-y-2">
          {/*
            这一句是这一页最容易让人意外的地方，所以说出来：分类是一个筛选视图，
            删掉它不会删掉任何文章，但只挂在这一个分类下的文章会被收回默认分类。
          */}
          <p className="text-muted-foreground">
            文章不会被删除。仅属于此分类的文章将归入默认分类。
          </p>
        </div>
      ),
      primaryLabel: "删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await deleteCategoryAction(id);

      if (result.ok) toast.success("分类已删除", name);
      else toast.error("删除失败", result.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <ListRowMenu label={`「${name}」的操作`} disabled={pending}>
      <DropdownMenuItem onClick={onEdit}>
        <PencilIcon />
        编辑
      </DropdownMenuItem>

      {/*
        分类没有草稿状态，所以这一项**常显** —— 任何分类都有公开页，还没有文章的
        分类打开是一个空列表，那是正常的。
        与文章那条「仅已发布时显示」的差别就在这里：那边是「有没有一个公开地址」，
        这边是「地址里暂时有没有东西」。
      */}
      <DropdownMenuItem
        render={
          <a
            href={`/categories/${slug}`}
            target="_blank"
            rel="noreferrer noopener"
          />
        }
      >
        <ExternalLinkIcon />
        查看公开页面
      </DropdownMenuItem>

      {/*
        系统分类没有「删除」这一项。它是无主文章的兜底归属，删掉之后那批文章不会
        报错，只会静静地失去按分类浏览的入口 —— 一个不该被误触的结果。
      */}
      {isSystem ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => void remove()}
          >
            <Trash2Icon />
            删除
          </DropdownMenuItem>
        </>
      )}
    </ListRowMenu>
  );
}
