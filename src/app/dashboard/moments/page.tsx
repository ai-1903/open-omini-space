import { ImageIcon, PlusIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { ListActionHeading, ListRow, ListStatus, ListSurface, ListTable } from "@/components/dashboard/content-list";
import { contentListCover, contentListSearch, contentListToolbar } from "@/components/dashboard/content-list-styles";
import { ListSearchForm } from "@/components/dashboard/list-search-form";
import { MomentRowActions } from "@/components/dashboard/moment-row-actions";
import { MediaThumb } from "@/components/media/media-thumb";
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
import { listAllMoments, type MomentWithRelations } from "@/lib/services/moments";
import { getTimeContext } from "@/lib/site-settings";
import { formatPostDate } from "@/lib/time";

export const metadata: Metadata = { title: "瞬息" };

const STATUS_LABEL = { published: "已发布", draft: "草稿" } as const;

/**
 * 摘要：正文压成一行。
 *
 * ── 为什么要在服务端算，而不是让组件自己去 slice ────────────────────────
 * 它有两个用处，而且都要**同一份**文字：列表里那一行，以及删除确认框里「你删的是
 * 哪一条」。瞬息没有标题，除了正文的头几个字之外没有任何东西能让人认出它来。
 *
 * 按字符数截而不是按 CSS 截：`truncate` 只在视觉上截断，读屏软件与确认框拿到的仍是
 * 全文，而删除确认框里塞一整篇正文并不是想要的。
 */
function excerptOf(content: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  return flat.length > 60 ? `${flat.slice(0, 60)}…` : flat;
}

/** 列表里那个小标记：有几个附件。 */
function Markers({ moment }: { moment: MomentWithRelations }) {
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground">
      {moment.attachments.length > 0 ? (
        <span className="flex items-center gap-1">
          <ImageIcon className="size-3" />
          {moment.attachments.length}
        </span>
      ) : null}
    </span>
  );
}

export default async function MomentsPage(
  props: PageProps<"/dashboard/moments">,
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
    return text === "" ? "/dashboard/moments" : `/dashboard/moments?${text}`;
  };

  const [all, time] = await Promise.all([listAllMoments(), getTimeContext()]);

  const moments = all
    .filter((row) => status === "all" || row.status === status)
    .filter((row) => {
      if (query === "") return true;
      return row.content.toLowerCase().includes(query.toLowerCase());
    });

  // 一次算好「现在」，让整张表基于同一个时刻判定。理由见 `(site)/posts/page.tsx`。
  const now = new Date();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">瞬息</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {query === ""
              ? moments.length === 0
                ? "尚无瞬息。"
                : `共计 ${moments.length} 条。`
              : moments.length === 0
                ? `无匹配「${query}」的瞬息。`
                : `「${query}」匹配 ${moments.length} 条。`}
          </p>
        </div>
        <Button
          nativeButton={false}
          render={
            <Link href="/dashboard/moments/new">
              <PlusIcon data-icon="inline-start" />
              写一条
            </Link>
          }
        />
      </div>

      <div className={contentListToolbar}>
        <SegmentedLinkTabs
          ariaLabel="瞬息状态"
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
          action="/dashboard/moments"
          query={query}
          hidden={{ status: status === "all" ? undefined : status }}
          clearHref={listHref({ status })}
          placeholder="搜索正文"
          className={contentListSearch}
        />
      </div>

      {moments.length === 0 ? (
        <Card className="border-dashed bg-card">
          <CardContent className="py-16 text-center">
            <p className="text-sm text-muted-foreground">
              {query === "" ? "尚无瞬息。" : `无匹配「${query}」的瞬息。`}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              nativeButton={false}
              render={<Link href="/dashboard/moments/new">写下第一条</Link>}
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* 宽屏用表格 */}
          <ListSurface className="hidden md:block">
            <ListTable>
              <TableHeader>
                <TableRow>
                  <TableHead colSpan={2}>内容</TableHead>
                  <TableHead className="w-24">状态</TableHead>
                  <TableHead className="w-30">更新时间</TableHead>
                  <ListActionHeading />
                </TableRow>
              </TableHeader>
              <TableBody>
                {moments.map((moment) => (
                  <ListRow key={moment.id}>
                    <TableCell data-list-cover="" className="w-20 pr-4">
                      <MediaThumb media={moment.attachments[0] ?? null} className={`w-16 ${contentListCover}`} />
                    </TableCell>
                    <TableCell className="max-w-0 pl-0">
                      <Link
                        href={`/dashboard/moments/${moment.id}/edit`}
                        className="block truncate font-medium hover:underline hover:underline-offset-4"
                      >
                        {excerptOf(moment.content)}
                      </Link>
                      <div className="mt-1"><Markers moment={moment} /></div>
                    </TableCell>
                    <TableCell>
                      <ListStatus tone={moment.status === "published" ? "success" : "secondary"}>
                        {STATUS_LABEL[moment.status]}
                      </ListStatus>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatPostDate(moment.updatedAt, time, now)}
                    </TableCell>
                    <TableCell>
                      <MomentRowActions
                        id={moment.id}
                        status={moment.status}
                        excerpt={excerptOf(moment.content)}
                        likeCount={moment.likeCount}
                        viewCount={moment.viewCount}
                      />
                    </TableCell>
                  </ListRow>
                ))}
              </TableBody>
            </ListTable>
          </ListSurface>

          <ListSurface className="md:hidden">
            <ul>
              {moments.map((moment) => (
                <ListRow as="li" key={moment.id} className="group/moment flex items-start gap-3">
                  <MediaThumb media={moment.attachments[0] ?? null} className={`mt-3 w-14 ${contentListCover}`} />
                  <div className="flex min-w-0 flex-1 items-start gap-2 border-b border-border/70 py-3 group-last/moment:border-0">
                    <div className="min-w-0 flex-1">
                      <Link href={`/dashboard/moments/${moment.id}/edit`} className="block truncate font-medium hover:underline">
                        {excerptOf(moment.content)}
                      </Link>
                      <div className="mt-1"><Markers moment={moment} /></div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <ListStatus tone={moment.status === "published" ? "success" : "secondary"}>{STATUS_LABEL[moment.status]}</ListStatus>
                        <span>{formatPostDate(moment.updatedAt, time, now)}</span>
                      </div>
                    </div>
                    <MomentRowActions id={moment.id} status={moment.status} excerpt={excerptOf(moment.content)} likeCount={moment.likeCount} viewCount={moment.viewCount} />
                  </div>
                </ListRow>
              ))}
            </ul>
          </ListSurface>
        </>
      )}
    </div>
  );
}
