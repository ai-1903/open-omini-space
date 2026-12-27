import {
  ArrowRightIcon,
  FilmIcon,
  HeartIcon,
  LockIcon,
} from "lucide-react";
import Link from "next/link";

import {
  listAggregateEntries,
  type AggregateEntry,
} from "@/lib/services/page-aggregate";
import { getTimeContext } from "@/lib/site-settings";
import { formatPostDate, type TimeContext } from "@/lib/time";

import type { PageAggregateBlock } from "./contract";

/**
 * 内容列表块的前台视图（服务端）。
 *
 * 按块值查询已发布的文章或随笔：手动选择按选择顺序，按分类或专题选择按排序。
 * 视图负责列表与卡片两种版式、逐项显示开关与可选的查看更多链接。
 *
 * 查询失败时隐藏该块并打一条可定位日志：公开页面不因为一次取数失败返回 500，
 * 而「页面静默少一节」与「查询坏了」在日志里必须分得开。空结果同样隐藏，不留空白区。
 *
 * 前台不渲染块标题与说明：契约未包含对应字段。
 */

function Cover({
  entry,
  className,
}: {
  entry: AggregateEntry;
  className: string;
}) {
  if (!entry.cover) return null;

  if (entry.cover.isVideo) {
    return (
      <span
        aria-hidden
        className={`${className} grid place-items-center border border-border/60 bg-muted/40 text-muted-foreground`}
      >
        <FilmIcon className="size-4" />
      </span>
    );
  }

  return (
    // 地址来自媒体库或外站，不列举进 next/image 的远端清单。
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={entry.cover.url}
      alt=""
      loading="lazy"
      className={`${className} border border-border/60 object-cover`}
    />
  );
}

function Meta({
  entry,
  block,
  time,
  now,
}: {
  entry: AggregateEntry;
  block: PageAggregateBlock;
  time: TimeContext;
  now: Date;
}) {
  const publishedAt = entry.publishedAt ? new Date(entry.publishedAt) : null;
  const labels = entry.labels.slice(0, 2);

  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {block.show.date && publishedAt ? (
        <time
          dateTime={entry.publishedAt ?? undefined}
          className="text-[11px] whitespace-nowrap"
        >
          {formatPostDate(publishedAt, time, now)}
        </time>
      ) : null}

      {block.show.category && labels.length > 0 ? (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {labels.map((label) => (
            <Link
              key={label.id}
              href={label.href}
              className="relative z-10 whitespace-nowrap underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              {label.name}
            </Link>
          ))}
        </span>
      ) : null}

      {entry.isPrivate ? (
        <span className="inline-flex items-center gap-1">
          <LockIcon className="size-3.5" aria-hidden />
          私密
        </span>
      ) : null}

      {block.show.likes ? (
        <span className="inline-flex items-center gap-1">
          <HeartIcon className="size-3.5" aria-hidden />
          <span className="tabular-nums">{entry.likeCount}</span>
          <span className="sr-only">个赞</span>
        </span>
      ) : null}
    </div>
  );
}

function ListRow({
  entry,
  block,
  time,
  now,
}: {
  entry: AggregateEntry;
  block: PageAggregateBlock;
  time: TimeContext;
  now: Date;
}) {
  return (
    <li className="group relative flex gap-4 border-b border-border/60 py-4 last:border-b-0">
      {block.show.cover ? (
        <Cover
          entry={entry}
          className="aspect-4/3 w-20 shrink-0 rounded-lg sm:w-24"
        />
      ) : null}

      <div className="min-w-0 flex-1">
        <h3 className="text-base leading-snug font-medium tracking-tight">
          <Link
            href={entry.href}
            className="line-clamp-2 outline-none after:absolute after:inset-0 group-hover:underline group-hover:underline-offset-4 focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {entry.title === "" ? "无标题" : entry.title}
          </Link>
        </h3>

        {block.show.excerpt && entry.excerpt ? (
          <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
            {entry.excerpt}
          </p>
        ) : null}

        <Meta entry={entry} block={block} time={time} now={now} />
      </div>
    </li>
  );
}

function GridCard({
  entry,
  block,
  time,
  now,
}: {
  entry: AggregateEntry;
  block: PageAggregateBlock;
  time: TimeContext;
  now: Date;
}) {
  return (
    <li className="group relative flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card">
      {block.show.cover ? (
        <Cover entry={entry} className="aspect-video w-full" />
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col p-4">
        <h3 className="text-[15px] leading-snug font-medium tracking-tight">
          <Link
            href={entry.href}
            className="line-clamp-2 outline-none after:absolute after:inset-0 group-hover:underline group-hover:underline-offset-4 focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {entry.title === "" ? "无标题" : entry.title}
          </Link>
        </h3>

        {block.show.excerpt && entry.excerpt ? (
          <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
            {entry.excerpt}
          </p>
        ) : null}

        <div className="mt-auto">
          <Meta entry={entry} block={block} time={time} now={now} />
        </div>
      </div>
    </li>
  );
}

/** 查看更多。站内地址走 Link，外站地址新开一层并带 noopener。 */
function MoreLink({ href }: { href: string }) {
  const className =
    "inline-flex items-center gap-1 text-sm font-medium underline-offset-4 transition-colors hover:underline";

  if (href.startsWith("/")) {
    return (
      <Link href={href} className={className}>
        查看更多
        <ArrowRightIcon className="size-3.5" aria-hidden />
      </Link>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      查看更多
      <ArrowRightIcon className="size-3.5" aria-hidden />
    </a>
  );
}

export async function AggregateBlockView({
  block,
}: {
  block: PageAggregateBlock;
}) {
  if (block.source === "bookshelf") return null;

  let entries: AggregateEntry[];
  let time: TimeContext;

  try {
    [entries, time] = await Promise.all([
      listAggregateEntries({
        source: block.source,
        mode: block.mode,
        itemIds: block.itemIds,
        categoryIds: block.categoryIds,
        sort: block.sort,
        limit: block.limit,
      }),
      getTimeContext(),
    ]);
  } catch (error) {
    console.error("[page-blocks] 内容列表查询失败", {
      blockId: block.id,
      source: block.source,
      error,
    });

    return null;
  }

  if (entries.length === 0) return null;

  const now = new Date();

  return (
    <section aria-label="内容列表" className="flex flex-col gap-4">
      {block.layout === "card" ? (
        <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2">
          {entries.map((entry) => (
            <GridCard
              key={entry.id}
              entry={entry}
              block={block}
              time={time}
              now={now}
            />
          ))}
        </ul>
      ) : block.layout === "home-list" ? (
        <ul className="m-0 list-none divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 p-0">
          {entries.map((entry) => (
            <li key={entry.id} className="px-4">
              <ListRow entry={entry} block={block} time={time} now={now} />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="m-0 list-none border-t border-border/60 p-0">
          {entries.map((entry) => (
            <ListRow
              key={entry.id}
              entry={entry}
              block={block}
              time={time}
              now={now}
            />
          ))}
        </ul>
      )}

      {block.moreHref === "" ? null : (
        <div className="flex justify-end">
          <MoreLink href={block.moreHref} />
        </div>
      )}
    </section>
  );
}
