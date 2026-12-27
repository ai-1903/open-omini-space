import { LayersIcon, PlusIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { ListActionHeading, ListRow, ListRowMenu, ListStatus, ListSurface, ListTable } from "@/components/dashboard/content-list";
import { contentListCover } from "@/components/dashboard/content-list-styles";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { listArticleColumnsForEditor } from "@/lib/services/article-columns";

export const metadata: Metadata = { title: "专栏管理" };

export default async function DashboardArticleColumnsPage(
  props: PageProps<"/dashboard/articles/columns">,
) {
  const search = await props.searchParams;
  const rawPage = Number(search.page);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const data = await listArticleColumnsForEditor(page);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-medium">专栏管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            管理文章专栏、编排阅读顺序，并为每个专栏独立设置订阅周期与定价。
          </p>
        </div>

        <Button
          nativeButton={false}
          render={<Link href="/dashboard/articles/columns/new" />}
          size="sm"
        >
          <PlusIcon className="size-4" aria-hidden />
          新建专栏
        </Button>
      </div>

      <ListSurface>
        {data.items.length === 0 ? (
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
            <Button
              nativeButton={false}
              render={<Link href="/dashboard/articles/columns/new" />}
              size="sm"
              className="mt-4"
            >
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
              {data.items.map((col) => (
                <ListRow key={col.id}>
                  <TableCell data-list-cover="" className="w-18 pr-4">
                    {col.coverUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 封面地址由运行时选择产生
                      <img src={col.coverUrl} alt="" className={`h-9 w-14 border border-border object-cover ${contentListCover}`} />
                    ) : (
                      <span aria-hidden="true" className={`inline-flex h-9 w-14 items-center justify-center border border-border bg-muted text-muted-foreground ${contentListCover}`}>
                        <LayersIcon className="size-4" />
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="min-w-32 pl-0 whitespace-normal">
                    <Link href={`/dashboard/articles/columns/${col.id}`} className="font-medium hover:underline">
                      {col.title}
                    </Link>
                    {col.description && <p className="mt-0.5 line-clamp-2 max-w-md text-xs text-muted-foreground">{col.description}</p>}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">/columns/{col.slug}</TableCell>
                  <TableCell>
                    <ListStatus tone={col.status === "published" ? "success" : "secondary"}>
                      {col.status === "published" ? "已发布" : "草稿"}
                    </ListStatus>
                  </TableCell>
                  <TableCell>
                    <ListRowMenu label={`《${col.title}》的操作`}>
                      <DropdownMenuItem render={<Link href={`/dashboard/articles/columns/${col.id}`} />}>编辑</DropdownMenuItem>
                    </ListRowMenu>
                  </TableCell>
                </ListRow>
              ))}
            </TableBody>
          </ListTable>
        )}

        {(page > 1 || data.hasMore) && (
          <div className="flex items-center justify-between border-t border-border py-3 text-xs text-muted-foreground">
            <span className="tabular-nums">第 {page} 页</span>
            <div className="flex items-center gap-2">
              {page > 1 && (
                <Button
                  nativeButton={false}
                  render={
                    <Link
                      href={`/dashboard/articles/columns?page=${page - 1}`}
                    />
                  }
                  variant="outline"
                  size="sm"
                >
                  上一页
                </Button>
              )}
              {data.hasMore && (
                <Button
                  nativeButton={false}
                  render={
                    <Link
                      href={`/dashboard/articles/columns?page=${page + 1}`}
                    />
                  }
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
    </div>
  );
}
