"use client";

import { ListActionHeading, ListRow, ListSurface, ListTable } from "@/components/dashboard/content-list";
import { CornerDownRightIcon, PlusIcon } from "lucide-react";
import * as React from "react";

import { CategoryRowActions } from "@/components/dashboard/category-row-actions";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { saveCategoryAction } from "@/lib/actions/categories";
import type { CategoryNode } from "@/lib/services/categories";

/**
 * 分类列表，以及它的编辑弹窗。
 *
 * ── 为什么是展平的带缩进列表，而不是嵌套的树 ────────────────────────────
 * 树形控件在网页上要么是折叠展开（分类少的时候反而更难点），要么是拖拽排序（触屏不
 * 触发，而且分类的顺序对读者毫无意义）。一张「父在前、子紧跟其后、按深度缩进」的表
 * 既能一眼看清结构，又能直接按列对齐比较 slug 与描述 —— 那才是打开这一页真正想做的事。
 *
 * 缩进用的是 `padding-left` 而不是全角空格：空格对齐在换行时会崩，而 padding 不会。
 */
export function CategoryList({ nodes }: { nodes: readonly CategoryNode[] }) {
  const toast = useToast();
  const modal = useModal();

  /**
   * 打开新建或编辑弹窗。
   *
   * 传 `null` 是新建。整个流程走同一个函数，因为两者的字段完全一样，只有标题、默认值
   * 和「有没有第二个按钮」不同。
   */
  async function openEditor(node: CategoryNode | null) {
    const editing = node !== null;

    const result = await modal.open({
      size: "md",
      variant: "form",
      title: editing ? "编辑分类" : "新建分类",
      fields: [
        {
          type: "text",
          name: "name",
          label: "分类名",
          defaultValue: node?.name ?? "",
          placeholder: "分类名称",
          required: true,
        },
        {
          type: "text",
          name: "slug",
          label: "链接标识",
          defaultValue: node?.slug ?? "",
          placeholder: "留空则按分类名生成",
          description: editing
            ? "留空表示不作改动。"
            : "中文分类名无法生成拼音。",
        },
        {
          type: "textarea",
          name: "description",
          label: "描述",
          defaultValue: node?.description ?? "",
          rows: 2,
          placeholder: "本分类收录何种文章。",
        },
        {
          type: "select",
          name: "parentId",
          label: "父分类",
          defaultValue: node?.parentId ?? "",
          options: parentOptions(nodes, node?.id ?? null),
          description: "一个分类不可挂载至其自身的后代之下。",
        },
      ],
      primaryLabel: "保存",
    });

    if (result.action !== "primary") return;

    const saved = await saveCategoryAction({
      id: node?.id,
      name: result.values?.name ?? "",
      slug: result.values?.slug ?? "",
      description: result.values?.description ?? "",
      parentId: result.values?.parentId ?? "",
    });

    if (saved.ok) {
      toast.success(editing ? "分类已更新" : "分类已创建");
    } else {
      toast.error("保存失败", saved.message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          共 {nodes.length} 个分类。
        </p>
        <Button type="button" size="sm" onClick={() => void openEditor(null)}>
          <PlusIcon data-icon="inline-start" />
          新建分类
        </Button>
      </div>

      {nodes.length === 0 ? (
        <div className="bg-card rounded-xl border border-dashed border-border/70 px-6 py-16 text-center text-sm text-muted-foreground">
          尚无分类。
        </div>
      ) : (
        <ListSurface>
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead>分类名</TableHead>
                <TableHead className="hidden sm:table-cell">链接标识</TableHead>
                <TableHead className="hidden md:table-cell">描述</TableHead>
                <TableHead className="w-20 text-right">子分类</TableHead>
                <ListActionHeading />
              </TableRow>
            </TableHeader>
            <TableBody>
              {nodes.map((node) => (
                <ListRow key={node.id}>
                  <TableCell>
                    <span
                      className="flex items-center gap-1.5"
                      // 缩进只在这一格上。整行一起缩会让 slug 与描述也对不齐，而它们
                      // 恰恰是拿来跨行比较的。
                      style={{ paddingLeft: `${node.depth * 1.25}rem` }}
                    >
                      {node.depth > 0 ? (
                        <CornerDownRightIcon
                          aria-hidden
                          className="size-3.5 shrink-0 text-muted-foreground/60"
                        />
                      ) : null}
                      <span className="truncate font-medium">{node.name}</span>
                      {/*
                        「系统」这个标记不是装饰：它解释了为什么这一行的菜单里没有
                        「删除」，也说明了这里的名字与说明由代码负责、改了会被对账回来。
                        没有它，站主只会觉得是自己权限不够或者界面坏了。
                      */}
                      {node.isSystem ? (
                        <Badge variant="secondary" className="shrink-0">
                          系统
                        </Badge>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                      {node.id}
                    </span>
                  </TableCell>

                  <TableCell className="hidden font-mono text-xs sm:table-cell">
                    {node.slug}
                  </TableCell>

                  <TableCell className="hidden max-w-xs md:table-cell">
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {node.description || "—"}
                    </span>
                  </TableCell>

                  <TableCell className="text-right text-xs text-muted-foreground">
                    {node.childCount}
                  </TableCell>

                  <TableCell className="text-right">
                    <CategoryRowActions
                      id={node.id}
                      name={node.name}
                      slug={node.slug}
                      isSystem={node.isSystem}
                      childCount={node.childCount}
                      onEdit={() => void openEditor(node)}
                    />
                  </TableCell>
                </ListRow>
              ))}
            </TableBody>
          </ListTable>
        </ListSurface>
      )}
    </div>
  );
}

/**
 * 父分类下拉的选项。
 *
 * ── 为什么要把自己和后代排除掉 ──────────────────────────────────────────
 * 服务层会拒绝成环的保存，但那是保存之后的事 —— 让一个必然失败的选项出现在下拉里，
 * 用户只会以为是自己填错了别的地方。选项列表本身就是第一道提示。
 *
 * 展平后的列表是**先序**的，所以「某个节点的后代」就是紧随其后的、深度比它大的那一串，
 * 直到遇上一个深度小于等于它的节点为止。
 */
function parentOptions(
  nodes: readonly CategoryNode[],
  excludeId: string | null,
): { value: string; label: string }[] {
  const excluded = new Set<string>();

  if (excludeId !== null) {
    excluded.add(excludeId);

    const start = nodes.findIndex((node) => node.id === excludeId);
    if (start !== -1) {
      const rootDepth = nodes[start]?.depth ?? 0;
      for (let i = start + 1; i < nodes.length; i += 1) {
        const candidate = nodes[i];
        if (!candidate || candidate.depth <= rootDepth) break;
        excluded.add(candidate.id);
      }
    }
  }

  return [
    { value: "", label: "（顶层分类）" },
    ...nodes
      .filter((node) => !excluded.has(node.id))
      // 用全角空格做缩进是这里唯一的选择：`<option>` 里塞不进 padding，而缩进恰恰是
      // 这一列唯一能表达层级的手段。
      .map((node) => ({
        value: node.id,
        label: `${"　".repeat(node.depth)}${node.name}`,
      })),
  ];
}
