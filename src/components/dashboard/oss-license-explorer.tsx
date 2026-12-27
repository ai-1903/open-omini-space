"use client";

import { SearchIcon, XIcon } from "lucide-react";
import * as React from "react";

import { OssLicenseButton } from "@/components/dashboard/oss-license-button";
import { OSS_PILL_CLASS } from "@/components/dashboard/oss-pill";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * 开放源代码许可说明的交互层。
 *
 * 服务端把清单收成一份可序列化的投影（名称、版本、简介、协议、地址、协议原文
 * 只在需要本地弹窗时才带），本组件负责协议筛选、搜索与分批呈现。
 *
 * 分页放在客户端：清单是构建时生成的静态数据，不来自网络请求；「一次最多 20 条」
 * 要减少的是首次渲染的 DOM 与滚动成本，而不是请求数。分批展开不需要往返服务端。
 *
 * 两种缺失分开统计：协议名缺失意味着清单不合规，必须人工核对；原文缺失只影响
 * 「本地读全文」路径，公开协议本来就走官方站点。
 */

const PAGE_SIZE = 20;

export type OssPackageMeta = {
  name: string;
  version: string;
  description: string;
  /** 协议名；`null` = 未标注。 */
  license: string | null;
  homepage: string;
  /** 公开协议官方站点；`null` = 需要本地弹窗读原文。 */
  licenseUrl: string | null;
  /** 协议原文。只对需要本地弹窗的条目有值，其余为空串。 */
  text: string;
};

export type OssSummaryEntry = {
  /** 空串表示未标注。 */
  license: string;
  count: number;
};

export type OssStats = {
  total: number;
  licenseMissing: number;
  textMissing: number;
};

export function OssLicenseExplorer({
  packages,
  summary,
  stats,
}: {
  packages: readonly OssPackageMeta[];
  summary: readonly OssSummaryEntry[];
  stats: OssStats;
}) {
  const [selectedLicense, setSelectedLicense] = React.useState<string | null>(
    null,
  );
  const [query, setQuery] = React.useState("");
  const [pages, setPages] = React.useState<Record<string, number>>({});

  const keyword = query.trim().toLowerCase();
  const filterKey = `${selectedLicense ?? "*"}::${keyword}`;
  const visiblePages = pages[filterKey] ?? 1;

  const filtered = React.useMemo(() => {
    const matched = packages.filter((item) => {
      if (selectedLicense !== null) {
        const itemLicense = item.license ?? "";
        if (itemLicense !== selectedLicense) return false;
      }

      if (keyword === "") return true;

      const haystack = `${item.name} ${item.version} ${item.description} ${
        item.license ?? ""
      }`.toLowerCase();

      return haystack.includes(keyword);
    });

    return matched;
  }, [packages, selectedLicense, keyword]);

  const visibleCount = visiblePages * PAGE_SIZE;
  const visible = filtered.slice(0, visibleCount);
  const hasMore = filtered.length > visible.length;

  const loadMore = React.useCallback(() => {
    setPages((previous) => ({
      ...previous,
      [filterKey]: (previous[filterKey] ?? 1) + 1,
    }));
  }, [filterKey]);

  const sentinelRef = React.useRef<HTMLDivElement | null>(null);

  /*
    滚动到接近底部时自动追加。IntersectionObserver 的回调在绘制之后触发，状态
    更新因此不在渲染路径上；`rootMargin` 留一屏的提前量，读的人不会看到空档。
    回调依赖 `loadMore`（随筛选条件重建），不把函数存进 ref 在渲染期间写。
  */
  React.useEffect(() => {
    const element = sentinelRef.current;
    if (element === null) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore();
        }
      },
      { rootMargin: "240px 0px" },
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, [loadMore, hasMore]);

  const activeSummary = summary.map((entry) => ({
    ...entry,
    active: selectedLicense !== null && selectedLicense === entry.license,
  }));

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-4 py-6">
          <div className="space-y-1">
            <p className="text-sm leading-relaxed">
              下面列出本站使用的全部第三方模块，按包名排序。
            </p>
            <p className="text-xs text-muted-foreground">
              清单由构建时的依赖生成，共 {stats.total} 个包。
            </p>
          </div>

          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs">
            <span className="text-muted-foreground">
              协议名缺失
              <span
                className={cn(
                  "ml-1 tabular-nums",
                  stats.licenseMissing > 0 ? "text-caution" : "text-foreground",
                )}
              >
                {stats.licenseMissing}
              </span>
            </span>
            <span className="text-muted-foreground">
              原文缺失
              <span
                className={cn(
                  "ml-1 tabular-nums",
                  stats.textMissing > 0 ? "text-caution" : "text-foreground",
                )}
              >
                {stats.textMissing}
              </span>
            </span>
            <span className="text-muted-foreground">
              当前筛选
              <span className="ml-1 tabular-nums text-foreground">
                {filtered.length}
              </span>
            </span>
          </div>

          {stats.licenseMissing > 0 ? (
            <p className="rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
              有 {stats.licenseMissing} 个包没有标注协议名，已在下面逐条标出。
              该项需要人工核对一次，不要在核对之前当作已经确认。
            </p>
          ) : null}

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">按协议筛选</p>

            <div className="flex flex-wrap gap-1.5">
              {activeSummary.map((entry) => {
                const label = entry.license === "" ? "未标注" : entry.license;
                const active = entry.active;

                return (
                  <button
                    key={entry.license === "" ? "__none__" : entry.license}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setSelectedLicense((current) =>
                        current === entry.license ? null : entry.license,
                      )
                    }
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] transition-colors",
                      active
                        ? "bg-foreground text-background"
                        : "bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <span className="font-mono">{label}</span>
                    <span className="tabular-nums opacity-70">
                      {entry.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {selectedLicense === null ? null : (
              <button
                type="button"
                onClick={() => setSelectedLicense(null)}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                <XIcon aria-hidden className="size-3" />
                清除协议筛选
              </button>
            )}
          </div>

          <div className="relative">
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索包名、版本或协议"
              aria-label="搜索包名、版本或协议"
              className="pl-9"
            />
            {query === "" ? null : (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => setQuery("")}
                className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <XIcon aria-hidden className="size-3.5" />
              </button>
            )}
          </div>
        </CardContent>
      </Card>

      {visible.length === 0 ? (
        <Card>
          <p className="py-16 text-center text-sm text-muted-foreground">
            {query === "" && selectedLicense === null
              ? "尚无许可清单。"
              : "无匹配的包。清除筛选或换一个关键词。"}
          </p>
        </Card>
      ) : (
        <ul className="divide-y divide-border rounded-xl bg-card px-4">
          {visible.map((item) => {
            const label = item.license ?? "未标注";

            return (
              <li key={`${item.name}@${item.version}`} className="py-4">
                <p className="font-mono text-xs break-all">
                  {item.name}
                  <span className="ml-1.5 text-muted-foreground">
                    {item.version}
                  </span>
                </p>

                {item.description === "" ? null : (
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>
                )}

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {item.licenseUrl === null ? (
                    <OssLicenseButton
                      license={label}
                      text={item.text}
                      packageName={item.name}
                    />
                  ) : (
                    <a
                      href={item.licenseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${item.name} 的协议：${label}`}
                      className={OSS_PILL_CLASS}
                    >
                      {label}
                    </a>
                  )}

                  {item.homepage === "" ? null : (
                    <a
                      href={item.homepage}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${item.name} 的项目地址`}
                      className={OSS_PILL_CLASS}
                    >
                      项目地址
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {hasMore ? (
        <div className="flex flex-col items-center gap-2">
          <div ref={sentinelRef} aria-hidden className="h-px w-full" />
          <Button type="button" size="sm" variant="outline" onClick={loadMore}>
            加载更多
          </Button>
          <p className="text-xs text-muted-foreground">
            已显示 {visible.length} / {filtered.length} 条
          </p>
        </div>
      ) : (
        <p className="text-center text-xs text-muted-foreground">
          已显示全部 {filtered.length} 条。
        </p>
      )}
    </div>
  );
}
