import { ExternalLinkIcon, PlusIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { EssayRowActions } from "@/components/dashboard/essay-row-actions";
import { ListSearchForm } from "@/components/dashboard/list-search-form";
import { ListActionHeading, ListRow, ListStatus, ListSurface, ListTable } from "@/components/dashboard/content-list";
import { contentListSearch, contentListToolbar } from "@/components/dashboard/content-list-styles";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SegmentedLinkTabs } from "@/components/ui/segmented-picker";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { listAllEssaysWithTopics } from "@/lib/services/essays";
import { getTimeContext } from "@/lib/site-settings";
import { formatPostDate } from "@/lib/time";

export const metadata: Metadata = { title: "随笔" };

const STATUS_LABEL = { published: "已发布", draft: "草稿" } as const;

/**
 * 后台的随笔列表。
 *
 * ⚠️ 这一页读的是 `lib/services/essays.ts`，**不是**契约层 —— 草稿也要看得到，
 * `status` 与 `topicId` 也要拿得到。契约层的 `ESSAY` 那两条集合带着行级可见性，
 * 它们服务的是前台与将来的插件，不是后台。
 */
export default async function EssaysPage(
  props: PageProps<"/dashboard/essays">,
) {
  const params = await props.searchParams;
  const requested = params.status;
  const status =
    requested === "published" || requested === "draft" ? requested : "all";
  const query = typeof params.q === "string" ? params.q.trim() : "";

  const listHref = (next: { status?: string; q?: string }) => {
    const search = new URLSearchParams();

    if (next.status !== undefined && next.status !== "all") {
      search.set("status", next.status);
    }
    if (next.q !== undefined && next.q.trim() !== "") {
      search.set("q", next.q.trim());
    }

    const text = search.toString();
    return text === "" ? "/dashboard/essays" : `/dashboard/essays?${text}`;
  };

  /*
    带专题的那个查询（它 leftJoin 了 essay_topics）。在页面里对每一行再查一次专题
    就是 N+1，而这正是列表页最容易变成慢查询的地方。
  */
  const [all, time] = await Promise.all([
    listAllEssaysWithTopics(),
    getTimeContext(),
  ]);

  const essays = all
    .filter((row) => status === "all" || row.status === status)
    .filter((row) => {
      if (query === "") return true;
      return row.title.toLowerCase().includes(query.toLowerCase());
    });

  // 一次算好「现在」，让整张表基于同一个时刻判定。理由见 `(site)/posts/page.tsx`。
  const now = new Date();

  /** 列里显示的那个时间。空值给一个占位，不留一片空白。 */
  const show = (value: Date | null) =>
    value ? formatPostDate(value, time, now) : "—";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">随笔</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {query === ""
              ? essays.length === 0
                ? "尚无随笔。"
                : `共计 ${essays.length} 篇。`
              : essays.length === 0
                ? `无匹配「${query}」的随笔。`
                : `「${query}」匹配 ${essays.length} 篇。`}
          </p>
        </div>
        <Button
          nativeButton={false}
          render={
            <Link href="/dashboard/essays/new" prefetch={false}>
              <PlusIcon data-icon="inline-start" />
              写随笔
            </Link>
          }
        />
      </div>

      <div className={contentListToolbar}>
        <SegmentedLinkTabs
          ariaLabel="随笔状态"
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
          action="/dashboard/essays"
          query={query}
          hidden={{ status: status === "all" ? undefined : status }}
          clearHref={listHref({ status })}
          placeholder="搜索标题"
          className={contentListSearch}
        />
      </div>

      {essays.length === 0 ? (
        <Card className="border-dashed bg-card">
          <CardContent className="py-16 text-center">
            <p className="text-sm text-muted-foreground">
              {query === "" ? "尚无随笔。" : `无匹配「${query}」的随笔。`}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              nativeButton={false}
              render={
                <Link href="/dashboard/essays/new" prefetch={false}>
                  写下第一篇
                </Link>
              }
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* 宽屏用表格 */}
          <ListSurface className="hidden lg:block">
            <ListTable>
              <TableHeader>
                <TableRow>
                  <TableHead>标题</TableHead>
                  <TableHead className="w-24">状态</TableHead>
                  <TableHead className="w-32">专题</TableHead>
                  <TableHead className="w-30">发布时间</TableHead>
                  <TableHead className="w-30">更新时间</TableHead>
                  <ListActionHeading />
                </TableRow>
              </TableHeader>
              <TableBody>
                {essays.map((essay) => (
                  <ListRow key={essay.id}>
                    <TableCell className="max-w-0">
                      <Link
                        href={`/dashboard/essays/${essay.id}/edit`}
                        className="block truncate font-medium hover:underline hover:underline-offset-4"
                      >
                        {essay.title}
                      </Link>
                      <span className="block truncate font-mono text-[11px] text-muted-foreground">
                        /{essay.slug}
                      </span>
                    </TableCell>
                    <TableCell>
                      <ListStatus tone={essay.status === "published" ? "success" : "secondary"}>
                        {STATUS_LABEL[essay.status]}
                      </ListStatus>
                    </TableCell>
                    <TableCell className="truncate text-sm text-muted-foreground">
                      {/* 没有专题时给一个占位符，让这一列读下来是齐的。 */}
                      {essay.topic?.name ?? "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {show(essay.publishedAt)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {show(essay.updatedAt)}
                    </TableCell>
                    <TableCell>
                      <EssayRowActions
                        id={essay.id}
                        title={essay.title}
                        status={essay.status}
                        slug={essay.slug}
                        likeCount={essay.likeCount}
                      />
                    </TableCell>
                  </ListRow>
                ))}
              </TableBody>
            </ListTable>
          </ListSurface>

          <ListSurface className="lg:hidden">
            <ul className="divide-y divide-border/70">
              {essays.map((essay) => (
                <ListRow as="li" key={essay.id} className="flex items-start gap-2 py-3">
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/dashboard/essays/${essay.id}/edit`}
                      className="block truncate font-medium hover:underline hover:underline-offset-4"
                    >
                      {essay.title}
                    </Link>
                    <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">/{essay.slug}</span>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <ListStatus tone={essay.status === "published" ? "success" : "secondary"}>
                        {STATUS_LABEL[essay.status]}
                      </ListStatus>
                      <span>{show(essay.updatedAt)}</span>
                      {essay.topic && <span>{essay.topic.name}</span>}
                      {essay.status === "published" && (
                        <Link href={`/essays/${essay.slug}`} className="inline-flex items-center gap-1 hover:underline">
                          查看 <ExternalLinkIcon className="size-3" aria-hidden />
                        </Link>
                      )}
                    </div>
                  </div>
                  <EssayRowActions
                    id={essay.id}
                    title={essay.title}
                    status={essay.status}
                    slug={essay.slug}
                    likeCount={essay.likeCount}
                  />
                </ListRow>
              ))}
            </ul>
          </ListSurface>
        </>
      )}
    </div>
  );
}
