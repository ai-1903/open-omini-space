import { ExternalLinkIcon, PlusIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { ArticleRowActions } from "@/components/dashboard/article-row-actions";
import { ListSearchForm } from "@/components/dashboard/list-search-form";
import { MediaThumb } from "@/components/media/media-thumb";
import { ListActionHeading, ListRow, ListStatus, ListSurface, ListTable } from "@/components/dashboard/content-list";
import { contentListCover, contentListSearch, contentListToolbar } from "@/components/dashboard/content-list-styles";
import { Button } from "@/components/ui/button";
import { SegmentedLinkTabs } from "@/components/ui/segmented-picker";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { listAllArticlesWithCovers, type ArticleWithCover } from "@/lib/services/articles";
import { getTimeContext } from "@/lib/site-settings";
import { formatPostDate } from "@/lib/time";

export const metadata: Metadata = { title: "文章" };

const STATUS_LABEL = { published: "已发布", draft: "草稿" } as const;

export default async function ArticlesPage(
  props: PageProps<"/dashboard/articles">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const params = await props.searchParams;
  const requested = params.status;
  const status =
    requested === "published" || requested === "draft" ? requested : "all";
  const query = typeof params.q === "string" ? params.q.trim() : "";

  /*
    列表地址：状态与搜索词一起进查询参数，刷新、分享与前进后退都保持当前结果。
    空条件不写参数，地址保持最短。
  */
  const listHref = (next: { status?: string; q?: string }) => {
    const search = new URLSearchParams();

    if (next.status !== undefined && next.status !== "all") {
      search.set("status", next.status);
    }
    if (next.q !== undefined && next.q.trim() !== "") {
      search.set("q", next.q.trim());
    }

    const text = search.toString();
    return text === "" ? "/dashboard/articles" : `/dashboard/articles?${text}`;
  };

  const [all, time] = await Promise.all([
    /*
      带封面的那个查询（它 leftJoin 了 media）。列表左侧要显示封面，而在页面里对每一行
      再查一次媒体就是 N+1。
    */
    listAllArticlesWithCovers(),
    getTimeContext(),
  ]);

  const articles = all
    .filter((row) => status === "all" || row.status === status)
    .filter((row) => {
      if (query === "") return true;
      const needle = query.toLowerCase();
      return (
        row.title.toLowerCase().includes(needle) ||
        row.slug.toLowerCase().includes(needle)
      );
    });

  // 一次算好「现在」，让整张表基于同一个时刻判定。理由见 `(site)/posts/page.tsx`。
  const now = new Date();

  /** 列里显示的那个时间。空值给一个占位破折号，别留一片空白。 */
  const show = (value: Date | null) =>
    value ? formatPostDate(value, time, now) : "—";

  const emptyMessage = query
    ? `无匹配「${query}」的文章。`
    : status === "published"
      ? "暂无已发布的文章。"
      : status === "draft"
        ? "暂无草稿。"
        : "尚无文章。";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">文章</h1>
          {articles.length > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              {query ? `「${query}」匹配 ${articles.length} 篇。` : `共计 ${articles.length} 篇。`}
            </p>
          )}
        </div>
        <Button
          nativeButton={false}
          render={
            <Link href="/dashboard/editor/new" prefetch={false}>
              <PlusIcon data-icon="inline-start" />
              写文章
            </Link>
          }
        />
      </div>

      <div className={contentListToolbar}>
        <SegmentedLinkTabs
          ariaLabel="文章状态"
          items={[
            {
              href: listHref({ status: "all", q: query }),
              label: "全部",
              active: status === "all",
            },
            {
              href: listHref({ status: "published", q: query }),
              label: "已发布",
              active: status === "published",
            },
            {
              href: listHref({ status: "draft", q: query }),
              label: "草稿",
              active: status === "draft",
            },
          ]}
        />

        <ListSearchForm
          action="/dashboard/articles"
          query={query}
          hidden={{ status: status === "all" ? undefined : status }}
          clearHref={listHref({ status })}
          placeholder="搜索标题或地址"
          className={contentListSearch}
        />
      </div>

      <ListSurface>
        {articles.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm text-muted-foreground">
              {emptyMessage}
            </p>
            {query === "" && status === "all" ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-4"
                nativeButton={false}
                render={<Link href="/dashboard/editor/new" prefetch={false}>写下第一篇</Link>}
              />
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="mt-4"
                nativeButton={false}
                render={<Link href="/dashboard/articles">查看全部文章</Link>}
              />
            )}
          </div>
        ) : (
          <>
            <div className="hidden lg:block">
              <ListTable className="table-fixed">
                <colgroup><col className="w-21" /><col /><col /><col /><col /><col /><col /></colgroup>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead scope="col" colSpan={2}>标题</TableHead>
                    <TableHead scope="col" className="w-21 border-b border-border/70 text-xs text-muted-foreground">状态</TableHead>
                    <TableHead scope="col" className="w-15 border-b border-border/70 text-right text-xs text-muted-foreground">观看</TableHead>
                    <TableHead scope="col" className="w-22 border-b border-border/70 text-xs text-muted-foreground xl:w-29">发布时间</TableHead>
                    <TableHead scope="col" className="w-22 border-b border-border/70 text-xs text-muted-foreground xl:w-29">更新时间</TableHead>
                    <ListActionHeading />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {articles.map((article) => (
                    <ListRow key={article.id}>
                      <TableCell data-list-cover="" className="py-3 pr-4 pl-0">
                        <MediaThumb media={article.cover} className={`w-17 ${contentListCover}`} />
                      </TableCell>
                      <TableCell className="py-3 pl-0">
                        <ArticleTitle id={article.id} title={article.title} slug={article.slug} />
                      </TableCell>
                      <TableCell><ArticleStatus status={article.status} /></TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                        {article.viewCount}
                      </TableCell>
                      <TableCell className="whitespace-normal text-xs text-muted-foreground">
                        {show(article.publishedAt)}
                      </TableCell>
                      <TableCell className="whitespace-normal text-xs text-muted-foreground">
                        {show(article.updatedAt)}
                      </TableCell>
                      <TableCell className="pr-0"><ArticleActions article={article} /></TableCell>
                    </ListRow>
                  ))}
                </TableBody>
              </ListTable>
            </div>

            <ul className="lg:hidden">
              {articles.map((article) => (
                <ListRow as="li" key={article.id} className="group/row flex items-start gap-3">
                  <MediaThumb media={article.cover} className={`mt-3 w-14 sm:w-17 ${contentListCover}`} />
                  <div className="flex min-w-0 flex-1 items-start gap-2 border-b border-border/70 py-3 group-last/row:border-0">
                    <div className="min-w-0 flex-1">
                      <ArticleTitle id={article.id} title={article.title} slug={article.slug} />
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <ArticleStatus status={article.status} />
                        <span>{show(article.updatedAt)}</span>
                        <span className="tabular-nums">观看 {article.viewCount}</span>
                        {article.status === "published" && (
                          <Link href={`/posts/${article.slug}`} className="inline-flex items-center gap-1 hover:underline">
                            查看 <ExternalLinkIcon className="size-3" aria-hidden />
                          </Link>
                        )}
                      </div>
                    </div>
                    <ArticleActions article={article} />
                  </div>
                </ListRow>
              ))}
            </ul>
          </>
        )}
      </ListSurface>
    </div>
  );
}

function ArticleTitle({ id, title, slug }: { id: string; title: string; slug: string }) {
  return (
    <>
      <Link
        href={`/dashboard/editor/${id}`}
        className="block truncate font-medium hover:underline hover:underline-offset-4"
        title={title}
      >
        {title}
      </Link>
      <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">/{slug}</span>
    </>
  );
}

function ArticleStatus({ status }: { status: keyof typeof STATUS_LABEL }) {
  return (
    <ListStatus tone={status === "published" ? "success" : "secondary"}>
      {STATUS_LABEL[status]}
    </ListStatus>
  );
}

function ArticleActions({ article }: { article: ArticleWithCover }) {
  return (
    <ArticleRowActions
      id={article.id}
      title={article.title}
      status={article.status}
      slug={article.slug}
      likeCount={article.likeCount}
      viewCount={article.viewCount}
    />
  );
}
