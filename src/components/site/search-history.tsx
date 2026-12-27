"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { searchHref } from "@/lib/search/href";
import {
  clearHistory,
  getServerSnapshot,
  getSnapshot,
  pushHistory,
  subscribe,
} from "@/lib/search/history";

/**
 * 最近搜过的词，以及记下这一次。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个组件做两件事，因为它们必须同时发生
 * ══════════════════════════════════════════════════════════════════════════
 *   1. **记**：把当前这次搜索写进本地历史。
 *   2. **呈现**：把历史画成一行可以再点一次的标签。
 *
 * 分开写的话，写进去的那一刻列表还是旧的 —— 而这一页正是唯一能看见它的地方，
 * 于是「刚搜完的那个词要刷新一下才出现」。
 *
 * ⚠️ 存储与订阅的实现在 `lib/search/history.ts`，那里解释了为什么走
 * `useSyncExternalStore` 而不是一个普通的读写函数。
 */
export function SearchHistory({
  query,
  enabled,
  limit,
}: {
  /** 本次搜索的词。空串表示这是搜索首页。 */
  query: string;
  /** 站主有没有开着这个功能。关掉时不仅不记，已有的也要清掉。 */
  enabled: boolean;
  /** 最多呈现几条。 */
  limit: number;
}) {
  const router = useRouter();

  const stored = React.useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  /*
    关掉时清掉旧记录。

    这是一个「与外部系统同步」的 effect —— 它不设置任何 React 状态，只是把
    `localStorage` 与设置对齐；列表本身会通过订阅自己更新。
  */
  React.useEffect(() => {
    if (!enabled) clearHistory();
  }, [enabled]);

  // 记下这一次。依赖里的 `query` 变了才会再跑一次。
  React.useEffect(() => {
    if (!enabled) return;
    pushHistory(query, limit);
  }, [query, enabled, limit]);

  if (!enabled) return null;

  const terms = stored.slice(0, limit);
  if (terms.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-center gap-1.5">
      <span className="mr-1 text-xs text-muted-foreground">最近搜索</span>

      {terms.map((term) => (
        <button
          key={term}
          type="button"
          onClick={() => router.push(searchHref({ q: term }))}
          className="max-w-[12rem] truncate rounded-full border border-border/70 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {term}
        </button>
      ))}

      <button
        type="button"
        onClick={() => clearHistory()}
        className="ml-1 rounded-full px-2 py-1 text-xs text-muted-foreground/70 transition-colors hover:text-foreground"
      >
        清除
      </button>
    </div>
  );
}
