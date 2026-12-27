import { LayersIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { listPublishedArticleColumns } from "@/lib/services/article-columns";

export const metadata: Metadata = {
  title: "专栏",
  description: "浏览站点已发布的系列文章专栏。",
};

export default async function PublicColumnsPage(
  props: PageProps<"/columns">,
) {
  const search = await props.searchParams;
  const rawPage = Number(search.page);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const data = await listPublishedArticleColumns(page);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <header className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          专栏
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          按主题编排的系列文章与专题内容。
        </p>
      </header>

      {data.items.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card px-6 py-16 text-center">
          <span className="inline-flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <LayersIcon className="size-5" aria-hidden />
          </span>
          <p className="mt-3 text-sm font-medium text-foreground">
            暂无已发布专栏
          </p>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {data.items.map((col) => (
            <Link
              key={col.id}
              href={`/columns/${col.slug}`}
              className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-card transition-colors hover:border-foreground/30"
            >
              {col.coverUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- 公开专栏封面地址
                <img
                  src={col.coverUrl}
                  alt=""
                  className="aspect-video w-full border-b border-border object-cover"
                />
              ) : (
                <div className="flex aspect-video w-full items-center justify-center border-b border-border bg-muted/50 text-muted-foreground">
                  <LayersIcon className="size-7" aria-hidden />
                </div>
              )}
              <div className="flex flex-1 flex-col p-5">
                <h2 className="text-base font-semibold text-foreground group-hover:text-primary">
                  {col.title}
                </h2>
                {col.description && (
                  <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                    {col.description}
                  </p>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}

      {(page > 1 || data.hasMore) && (
        <div className="mt-8 flex items-center justify-center gap-3">
          {page > 1 && (
            <Button
              nativeButton={false}
              render={<Link href={`/columns?page=${page - 1}`} />}
              variant="outline"
              size="sm"
            >
              上一页
            </Button>
          )}
          {data.hasMore && (
            <Button
              nativeButton={false}
              render={<Link href={`/columns?page=${page + 1}`} />}
              variant="outline"
              size="sm"
            >
              下一页
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
