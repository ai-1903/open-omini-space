import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Button } from "@/components/ui/button";
import { getPublishedArticleColumn } from "@/lib/services/article-columns";

export async function generateMetadata(
  props: PageProps<"/columns/[slug]">,
): Promise<Metadata> {
  const { slug } = await props.params;
  const detail = await getPublishedArticleColumn(slug, 1);
  if (!detail) return { title: "未找到专栏" };
  return {
    title: detail.column.title,
    description: detail.column.description || undefined,
  };
}

export default async function PublicColumnDetailPage(
  props: PageProps<"/columns/[slug]">,
) {
  const { slug } = await props.params;
  const search = await props.searchParams;
  const rawPage = Number(search.page);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const detail = await getPublishedArticleColumn(slug, page);
  if (!detail) notFound();

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-6">
        <Link
          href="/columns"
          className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3.5 py-1.5 text-xs font-medium text-foreground/80 transition-colors hover:bg-muted/80 hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5" aria-hidden />
          全部专栏
        </Link>
      </div>

      <div className="grid gap-8">
        <div className="space-y-6">
          <header className="space-y-4 border-b border-border pb-6">
            {detail.column.coverUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- 公开专栏封面
              <img
                src={detail.column.coverUrl}
                alt=""
                className="aspect-video w-full rounded-2xl border border-border object-cover"
              />
            )}
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">
              {detail.column.title}
            </h1>
            {detail.column.description && (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {detail.column.description}
              </p>
            )}
          </header>

          {detail.articles.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
              本专栏暂未发布文章。
            </div>
          ) : (
            <div className="space-y-3">
              {detail.articles.map((article, idx) => (
                <Link
                  key={article.id}
                  href={`/posts/${article.slug}`}
                  className="block rounded-2xl border border-border bg-card p-5 transition-colors hover:border-foreground/30"
                >
                  <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                    <span>{String((page - 1) * 20 + idx + 1).padStart(2, "0")}</span>
                    {article.publishedAt && (
                      <>
                        <span>·</span>
                        <span>{article.publishedAt.slice(0, 10)}</span>
                      </>
                    )}
                  </div>
                  <h2 className="mt-1.5 text-base font-semibold text-foreground">
                    {article.title}
                  </h2>
                  {article.excerpt && (
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      {article.excerpt}
                    </p>
                  )}
                </Link>
              ))}
            </div>
          )}

          {(page > 1 || detail.hasMore) && (
            <div className="flex items-center justify-center gap-3 pt-2">
              {page > 1 && (
                <Button
                  nativeButton={false}
                  render={<Link href={`/columns/${slug}?page=${page - 1}`} />}
                  variant="outline"
                  size="sm"
                >
                  上一页
                </Button>
              )}
              {detail.hasMore && (
                <Button
                  nativeButton={false}
                  render={<Link href={`/columns/${slug}?page=${page + 1}`} />}
                  variant="outline"
                  size="sm"
                >
                  下一页
                </Button>
              )}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
