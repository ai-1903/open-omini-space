"use client";

import { ArrowUpRightIcon, CompassIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";

import type { TravelBoundContent } from "./travel-ticket-model";

/**
 * 旅迹详情里「按设置绑定的文章与随笔」列表。
 *
 * 绑定关系由服务端按设置里的文章分类与随笔专辑过滤好，前端只负责显示；列表标题
 * 用英文小标签，与票面标签保持同一套排版。
 */

export function TravelBoundContentList({
  title,
  items,
}: {
  title: string;
  items: readonly TravelBoundContent[];
}) {
  if (items.length === 0) return null;

  return (
    <section className="space-y-3">
      <h2 className="travel-ticket-label">{title}</h2>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={`${item.kind}-${item.id}`}>
            <Link
              href={item.href}
              className="flex items-center gap-3 rounded-xl border border-border/60 bg-card/60 p-2.5 transition-colors hover:bg-card"
            >
              <BoundCover cover={item.cover} />

              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{item.title}</span>
                {item.summary === null ? null : (
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {item.summary}
                  </span>
                )}
              </span>

              {item.publishedLabel === null ? null : (
                <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                  {item.publishedLabel}
                </span>
              )}
              <ArrowUpRightIcon
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 绑定内容的封面；加载失败时退回图标，不显示浏览器破图占位。 */
function BoundCover({ cover }: { cover: string | null }) {
  const [failed, setFailed] = React.useState(false);
  const showImage = cover !== null && !failed;

  return (
    <span className="relative size-14 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-muted/40">
      {showImage ? (
        /* eslint-disable-next-line @next/next/no-img-element -- 封面由站主在图片管理器选择，可能是任意上传源。 */
        <img
          src={cover}
          alt=""
          aria-hidden="true"
          className="size-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="grid size-full place-items-center text-muted-foreground">
          <CompassIcon className="size-4" aria-hidden="true" />
        </span>
      )}
    </span>
  );
}
