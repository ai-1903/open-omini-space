import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

/**
 * 控制台列表的翻页。
 *
 * ── 为什么是链接而不是按钮 ──────────────────────────────────────────────
 * 「第 2 页」是一个**地址**（`?page=2`）。做成按钮的话，它就不能被收藏、被中键
 * 新开、被浏览器后退回来 —— 而这三件事在后台列表里都有人做。筛选条件同理，
 * 所以它们要一起带进翻页链接里，翻到第二页时筛选不该被丢掉。
 *
 * 📌 **两边共用**：雪梨与桃子各有一半的控制台列表。各写一份的话，两页的翻页迟早会
 * 长得不一样（一个带筛选、一个丢筛选；一个在第一页禁用、一个不渲染），而那种不一致
 * 读起来像两个不同的功能。要改样式改这里一处。
 */

export function IdentityPager({
  basePath,
  query = {},
  page,
  pageSize,
  total,
}: {
  /** 这一页的路由，不带查询串。 */
  basePath: string;
  /** 当前地址上**其它**的查询参数（筛选条件），翻页时要原样带上。 */
  query?: Record<string, string>;
  page: number;
  pageSize: number;
  total: number;
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  // 只有一页时什么都不渲染 —— 一个「1 / 1」的翻页条只会占一行地方。
  if (pageCount <= 1) return null;

  /*
    第 1 页不写 `?page=1`：让第一页的地址与不带参数时的那一个地址是同一条。
    否则「这个列表的第 1 页」会有两个 URL，而它们在前台看起来完全一样。
  */
  function hrefFor(target: number): string {
    const search = new URLSearchParams(query);
    if (target > 1) search.set("page", String(target));
    else search.delete("page");

    const suffix = search.toString();
    return suffix === "" ? basePath : `${basePath}?${suffix}`;
  }

  const atStart = page <= 1;
  const atEnd = page >= pageCount;

  return (
    <nav className="flex items-center justify-between gap-3" aria-label="翻页">
      <p className="text-xs text-muted-foreground tabular-nums">
        共 {total} 条 · 第 {page} / {pageCount} 页
      </p>

      <div className="flex gap-2">
        {/*
          ⚠️ 到头的那一侧渲染成**真的 `<button disabled>`**，而不是「禁用状态的链接」。
          `<a>` 没有 `disabled` —— 一个 `disabled` 的 Button 渲染成 Link 时，它看起来
          是灰的、但仍然点得动，于是「上一页」会把人送到 `?page=0`。
        */}
        {atStart ? (
          <Button size="sm" variant="outline" disabled>
            <ChevronLeftIcon data-icon="inline-start" />
            上一页
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={
              <Link href={hrefFor(page - 1)}>
                <ChevronLeftIcon data-icon="inline-start" />
                上一页
              </Link>
            }
          />
        )}

        {atEnd ? (
          <Button size="sm" variant="outline" disabled>
            下一页
            <ChevronRightIcon data-icon="inline-end" />
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={
              <Link href={hrefFor(page + 1)}>
                下一页
                <ChevronRightIcon data-icon="inline-end" />
              </Link>
            }
          />
        )}
      </div>
    </nav>
  );
}
