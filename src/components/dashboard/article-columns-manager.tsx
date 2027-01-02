"use client";

import { LayersIcon, Loader2Icon, PencilIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { ArticleColumnEditor } from "@/components/dashboard/article-column-editor";
import {
  ListActionHeading,
  ListRow,
  ListRowMenu,
  ListStatus,
  ListSurface,
  ListTable,
} from "@/components/dashboard/content-list";
import { contentListCover } from "@/components/dashboard/content-list-styles";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { SideDrawer } from "@/components/ui/side-drawer";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchArticleColumnWithOffers } from "@/lib/actions/article-columns";
import type {
  ArticleColumnEditorDetail,
  ArticleColumnForEditor,
} from "@/lib/validation/article-columns";

type LoadedColumn = {
  column: ArticleColumnEditorDetail;
  offers: Array<{
    id: string;
    durationDays: number | null;
    amountMinor: number;
    currency: string;
    enabled: boolean;
  }>;
};

type DrawerState =
  | null
  | { mode: "create" }
  | { mode: "edit"; id: string; title: string; loading: boolean; data: LoadedColumn | null };

export function ArticleColumnsManager({
  items,
  page,
  hasMore,
}: {
  items: readonly ArticleColumnForEditor[];
  page: number;
  hasMore: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [drawer, setDrawer] = React.useState<DrawerState>(null);

  function openCreate() {
    setDrawer({ mode: "create" });
  }

  async function openEdit(col: ArticleColumnForEditor) {
    setDrawer({ mode: "edit", id: col.id, title: col.title, loading: true, data: null });
    const res = await fetchArticleColumnWithOffers({ for: col.id });
    if (!res.ok) {
      toast.error("读取专栏失败", res.message);
      setDrawer(null);
      return;
    }
    setDrawer((prev) =>
      prev && prev.mode === "edit" && prev.id === col.id
        ? { ...prev, loading: false, data: res.data }
        : prev,
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-medium">专栏管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            管理文章专栏、编排阅读顺序，并为每个专栏独立设置订阅周期与定价。
          </p>
        </div>

        <Button type="button" size="sm" onClick={openCreate}>
          <PlusIcon className="size-4" aria-hidden />
          新建专栏
        </Button>
      </div>

      <ListSurface>
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="inline-flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <LayersIcon className="size-5" aria-hidden />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">
              尚未创建专栏
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              新建专栏后可按顺序组织系列文章，并配置独立付费订阅周期。
            </p>
            <Button type="button" size="sm" className="mt-4" onClick={openCreate}>
              新建专栏
            </Button>
          </div>
        ) : (
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead colSpan={2} scope="col">专栏名称</TableHead>
                <TableHead scope="col">访问地址</TableHead>
                <TableHead scope="col">状态</TableHead>
                <ListActionHeading />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((col) => (
                <ListRow key={col.id}>
                  <TableCell data-list-cover="" className="w-18 pr-4">
                    {col.coverUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 封面地址由运行时选择产生
                      <img
                        src={col.coverUrl}
                        alt=""
                        className={`h-9 w-14 border border-border object-cover ${contentListCover}`}
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-9 w-14 items-center justify-center border border-border bg-muted text-muted-foreground ${contentListCover}`}
                      >
                        <LayersIcon className="size-4" />
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="min-w-32 pl-0 whitespace-normal">
                    <button
                      type="button"
                      onClick={() => void openEdit(col)}
                      className="text-left font-medium hover:underline"
                    >
                      {col.title}
                    </button>
                    {col.description ? (
                      <p className="mt-0.5 line-clamp-2 max-w-md text-xs text-muted-foreground">
                        {col.description}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    /columns/{col.slug}
                  </TableCell>
                  <TableCell>
                    <ListStatus tone={col.status === "published" ? "success" : "secondary"}>
                      {col.status === "published" ? "已发布" : "草稿"}
                    </ListStatus>
                  </TableCell>
                  <TableCell>
                    <ListRowMenu label={`《${col.title}》的操作`}>
                      <DropdownMenuItem onClick={() => void openEdit(col)}>
                        <PencilIcon />
                        编辑
                      </DropdownMenuItem>
                    </ListRowMenu>
                  </TableCell>
                </ListRow>
              ))}
            </TableBody>
          </ListTable>
        )}

        {(page > 1 || hasMore) && (
          <div className="flex items-center justify-between border-t border-border py-3 text-xs text-muted-foreground">
            <span className="tabular-nums">第 {page} 页</span>
            <div className="flex items-center gap-2">
              {page > 1 && (
                <Button
                  nativeButton={false}
                  render={<Link href={`/dashboard/articles/columns?page=${page - 1}`} />}
                  variant="outline"
                  size="sm"
                >
                  上一页
                </Button>
              )}
              {hasMore && (
                <Button
                  nativeButton={false}
                  render={<Link href={`/dashboard/articles/columns?page=${page + 1}`} />}
                  variant="outline"
                  size="sm"
                >
                  下一页
                </Button>
              )}
            </div>
          </div>
        )}
      </ListSurface>

      <SideDrawer
        open={drawer !== null}
        onOpenChange={(open) => {
          if (!open) setDrawer(null);
        }}
        title={
          drawer?.mode === "edit" ? `编辑专栏 · ${drawer.title}` : "新建专栏"
        }
        description="编辑基本信息、编排关联文章，并配置专栏独立订阅方案。"
        className="max-w-2xl!"
      >
        {drawer?.mode === "create" ? (
          <ArticleColumnEditor
            key="new-column"
            embedded
            initial={null}
            initialOffers={[]}
            onSaved={() => router.refresh()}
          />
        ) : drawer?.mode === "edit" ? (
          drawer.loading || !drawer.data ? (
            <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              正在加载专栏信息…
            </div>
          ) : (
            <ArticleColumnEditor
              key={drawer.data.column.id}
              embedded
              initial={drawer.data.column}
              initialOffers={drawer.data.offers}
              onSaved={() => router.refresh()}
            />
          )
        ) : null}
      </SideDrawer>
    </div>
  );
}
