"use client";

import { ListActionHeading, ListRow, ListRowMenu, ListSurface, ListTable } from "@/components/dashboard/content-list";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  deleteLinkerCategoryAction,
  saveLinkerCategoryAction,
} from "@/lib/actions/linker";

/**
 * 分类管理。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页就是「分类名可自定义」那句话的落地
 * ══════════════════════════════════════════════════════════════════════════
 * 参考实现把分类写死成三个整数（`0=本星域` / `1=联通百界` / `3=泛星域`），
 * 照搬的话这里根本不该有这一页 —— 而管理员要的正是**能加、能删、能改名**。
 *
 * ⚠️ **删分类不会删链接。** 里面的链接落进「未分类」（外键是 `set null`，见
 * `lib/db/schema.ts`）。所以确认弹窗里说的是「它们会变成未分类」，
 * **不是**「它们会被一起删掉」—— 说错这一句会让人不敢删，或者更糟：
 * 以为删了就没了，而其实还在。
 */

type Category = {
  id: string;
  name: string;
  slug: string;
  description: string;
  sortOrder: number;
};

export function LinkerCategoryList({
  categories,
  counts,
}: {
  categories: readonly Category[];
  /** 分类 id → 里面有多少条链接。空的没有键。 */
  counts: Readonly<Record<string, number>>;
}) {
  const toast = useToast();
  const modal = useModal();
  const [busy, setBusy] = React.useState(false);

  async function openEditor(category: Category | null) {
    const editing = category !== null;

    const result = await modal.open({
      size: "md",
      variant: "form",
      title: editing ? "编辑分类" : "新建分类",
      fields: [
        {
          type: "text",
          name: "name",
          label: "分类名",
          defaultValue: category?.name ?? "",
          placeholder: "分类名称",
          required: true,
        },
        {
          type: "text",
          name: "slug",
          label: "标识",
          defaultValue: category?.slug ?? "",
          description: "留空则按分类名生成。修改后已有链接将失效。",
        },
        {
          type: "textarea",
          name: "description",
          label: "描述",
          defaultValue: category?.description ?? "",
          rows: 2,
        },
        {
          type: "number",
          name: "sortOrder",
          label: "排序",
          defaultValue: String(category?.sortOrder ?? 0),
          description: "数字小的排在前面。",
        },
      ],
      primaryLabel: "保存",
    });

    if (result.action !== "primary") return;

    setBusy(true);
    try {
      const saved = await saveLinkerCategoryAction({
        id: category?.id,
        name: result.values?.name ?? "",
        slug: result.values?.slug ?? "",
        description: result.values?.description ?? "",
        sortOrder: Number(result.values?.sortOrder ?? 0),
      });

      if (saved.ok) toast.success(editing ? "分类已更新" : "分类已创建");
      else toast.error("保存失败", saved.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(category: Category) {
    const inside = counts[category.id] ?? 0;

    const result = await modal.open({
      variant: "confirm",
      title: `删除分类「${category.name}」`,
      /*
        ⚠️ 这一句必须说实话：里面的链接**不会**被删掉，它们落进未分类。
        写「链接也会被一起删除」会让人不敢删；写「链接不受影响」也不准确 ——
        它们确实从这一组里掉出去了。
      */
      description:
        inside > 0
          ? `本分类下有 ${inside} 条链接，将变为「未分类」，不会被删除。`
          : "本分类下没有链接。",
      primaryLabel: "删除",
    });

    if (result.action !== "primary") return;

    setBusy(true);
    try {
      const done = await deleteLinkerCategoryAction(category.id);

      if (done.ok) {
        toast.success(
          done.data.orphaned > 0
            ? `分类已删除，${done.data.orphaned} 条链接变成未分类`
            : "分类已删除",
        );
      } else {
        toast.error("删除失败", done.message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          共 {categories.length} 个分类。
        </p>
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={() => void openEditor(null)}
        >
          <PlusIcon data-icon="inline-start" />
          新建分类
        </Button>
      </div>

      {categories.length === 0 ? (
        <div className="bg-card rounded-xl border border-dashed border-border/70 px-6 py-16 text-center text-sm text-muted-foreground">
          尚无分类。不建分类也可使用，链接将归入「未分类」。
        </div>
      ) : (
        <ListSurface>
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead>分类名</TableHead>
                <TableHead>标识</TableHead>
                <TableHead>链接数</TableHead>
                <ListActionHeading />
              </TableRow>
            </TableHeader>

            <TableBody>
              {categories.map((category) => (
                <ListRow key={category.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{category.name}</span>
                      {category.description ? (
                        <span className="text-xs text-muted-foreground">
                          {category.description}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>

                  <TableCell>
                    <code className="text-xs text-muted-foreground">
                      {category.slug}
                    </code>
                  </TableCell>

                  <TableCell className="text-sm tabular-nums text-muted-foreground">
                    {counts[category.id] ?? 0}
                  </TableCell>

                  <TableCell>
                    <ListRowMenu label={`「${category.name}」的操作`} disabled={busy}>
                      <DropdownMenuItem onClick={() => void openEditor(category)}><PencilIcon />编辑</DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onClick={() => void remove(category)}><Trash2Icon />删除</DropdownMenuItem>
                    </ListRowMenu>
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
