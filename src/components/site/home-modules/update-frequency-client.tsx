"use client";

import { CalendarClockIcon } from "lucide-react";
import * as React from "react";

import type { PageUpdateFrequencyStyle } from "@/lib/apps/page-blocks/contract";
import { cn } from "@/lib/utils";

export type UpdateFrequencyMonthPoint = {
  month: string;
  label: string;
  articles: number;
  essays: number;
  moments: number;
};

export type UpdateFrequencyDayPoint = {
  date: string;
  count: number;
  articles: number;
  essays: number;
  moments: number;
};

export type UpdateFrequencyClientProps = {
  title?: string;
  style?: PageUpdateFrequencyStyle;
  total: number;
  split: { articles: number; essays: number; moments: number };
  months: readonly UpdateFrequencyMonthPoint[];
  days?: readonly UpdateFrequencyDayPoint[];
  latest: { kind: string; date: string } | null;
  className?: string;
};

type TooltipState = {
  x: number;
  y: number;
  heading: string;
  count: number;
  detail: string;
};

function splitDetail(a: number, e: number, m: number): string {
  const parts: string[] = [];
  if (a > 0) parts.push(`文章 ${a}`);
  if (e > 0) parts.push(`随笔 ${e}`);
  if (m > 0) parts.push(`瞬息 ${m}`);
  return parts.length > 0 ? parts.join(" · ") : "无更新";
}

/** 根据当日数量返回不同透明度的站点品牌色等级。 */
function heatmapCellClass(count: number): string {
  if (count <= 0) return "bg-muted/60";
  if (count === 1) return "bg-primary/25";
  if (count === 2) return "bg-primary/50";
  if (count <= 4) return "bg-primary/75";
  return "bg-primary";
}

export function UpdateFrequencyClient({
  title,
  style = "bars",
  total,
  split,
  months,
  days = [],
  latest,
  className,
}: UpdateFrequencyClientProps) {
  const containerRef = React.useRef<HTMLElement>(null);
  const [tooltip, setTooltip] = React.useState<TooltipState | null>(null);

  const hasAny = total > 0;
  const maxMonth = Math.max(
    1,
    ...months.map((point) => point.articles + point.essays + point.moments),
  );

  const first = months[0] ?? null;
  const middle = months[Math.floor(months.length / 2)] ?? null;
  const last = months[months.length - 1] ?? null;
  const firstLabel =
    first === null ? null : `${first.month.slice(0, 4)}年${first.label}`;

  const latestLine =
    latest === null ? null : `最近更新：${latest.kind} ${latest.date}`;

  // 将按天数组按 7 天一列分组为 GitHub 风格热力图（周日到周六对齐）
  const heatmapWeeks = React.useMemo(() => {
    if (days.length === 0) return [];
    const firstDate = new Date(`${days[0].date}T00:00:00Z`);
    const padStart = Number.isNaN(firstDate.getTime()) ? 0 : firstDate.getUTCDay();
    const padded: Array<UpdateFrequencyDayPoint | null> = [
      ...Array.from({ length: padStart }, () => null),
      ...days,
    ];
    const weeks: Array<Array<UpdateFrequencyDayPoint | null>> = [];
    for (let i = 0; i < padded.length; i += 7) {
      const slice = padded.slice(i, i + 7);
      while (slice.length < 7) slice.push(null);
      weeks.push(slice);
    }
    return weeks;
  }, [days]);

  function showTip(
    target: HTMLElement,
    heading: string,
    count: number,
    detail: string,
  ): void {
    const host = containerRef.current;
    if (!host) return;
    const hostRect = host.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    setTooltip({
      x: rect.left - hostRect.left + rect.width / 2,
      y: rect.top - hostRect.top,
      heading,
      count,
      detail,
    });
  }

  return (
    <section
      ref={containerRef}
      onMouseLeave={() => setTooltip(null)}
      className={cn(
        "relative rounded-2xl border border-border/70 bg-card/60 p-5 sm:p-6",
        className,
      )}
    >
      {/* 悬停数字气泡 Tooltip */}
      {tooltip !== null ? (
        <div
          role="tooltip"
          style={{
            left: `${tooltip.x}px`,
            top: `${tooltip.y}px`,
          }}
          className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-[calc(100%+8px)] whitespace-nowrap rounded-lg border border-border/80 bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
        >
          <div className="flex items-baseline gap-2">
            <span className="font-medium">{tooltip.heading}</span>
            <span className="font-semibold tabular-nums text-primary">
              {tooltip.count} 篇
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {tooltip.detail}
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-heading text-base font-medium tracking-tight">
            {title?.trim() || "更新频率"}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {style === "heatmap" ? "近一年每日写作频率" : "近十二个月写作量"}
          </p>
        </div>

        <p className="flex items-baseline gap-1">
          <span className="text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">
            {total}
          </span>
          <span className="text-xs text-muted-foreground">篇</span>
        </p>
      </div>

      {hasAny || (style === "heatmap" && heatmapWeeks.length > 0) ? (
        style === "heatmap" && heatmapWeeks.length > 0 ? (
          <div className="mt-5 space-y-2">
            <div className="overflow-x-auto pb-1">
              <div
                className="inline-grid grid-flow-col gap-1"
                style={{ gridTemplateRows: "repeat(7, minmax(0, 1fr))" }}
              >
                {heatmapWeeks.flatMap((week, wIdx) =>
                  week.map((day, dIdx) => {
                    if (!day) {
                      return (
                        <span
                          key={`pad-${wIdx}-${dIdx}`}
                          aria-hidden
                          className="size-2.5 rounded-[2px] sm:size-3"
                        />
                      );
                    }
                    const detail = splitDetail(
                      day.articles,
                      day.essays,
                      day.moments,
                    );
                    return (
                      <button
                        key={day.date}
                        type="button"
                        aria-label={`${day.date}：${day.count} 篇（${detail}）`}
                        onMouseEnter={(e) =>
                          showTip(e.currentTarget, day.date, day.count, detail)
                        }
                        onFocus={(e) =>
                          showTip(e.currentTarget, day.date, day.count, detail)
                        }
                        onBlur={() => setTooltip(null)}
                        className={cn(
                          "size-2.5 rounded-[2px] transition-transform duration-150 hover:scale-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:size-3",
                          heatmapCellClass(day.count),
                        )}
                      />
                    );
                  }),
                )}
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{days[0]?.date ?? ""}</span>
              <div className="flex items-center gap-1" aria-hidden>
                <span>少</span>
                <span className="size-2.5 rounded-[2px] bg-muted/60" />
                <span className="size-2.5 rounded-[2px] bg-primary/25" />
                <span className="size-2.5 rounded-[2px] bg-primary/50" />
                <span className="size-2.5 rounded-[2px] bg-primary/75" />
                <span className="size-2.5 rounded-[2px] bg-primary" />
                <span>多</span>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-5 flex h-16 items-end gap-0.5 sm:h-20 sm:gap-1">
              {months.map((point) => {
                const value = point.articles + point.essays + point.moments;
                const percent = Math.round((value / maxMonth) * 100);
                const heading = `${point.month.slice(0, 4)}年${point.label}`;
                const detail = splitDetail(
                  point.articles,
                  point.essays,
                  point.moments,
                );

                return (
                  <button
                    key={point.month}
                    type="button"
                    aria-label={`${heading}：${value} 篇（${detail}）`}
                    onMouseEnter={(e) =>
                      showTip(e.currentTarget, heading, value, detail)
                    }
                    onFocus={(e) =>
                      showTip(e.currentTarget, heading, value, detail)
                    }
                    onBlur={() => setTooltip(null)}
                    className="group relative h-full flex-1 overflow-hidden rounded-sm bg-muted/50 transition-colors hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      aria-hidden
                      className="absolute inset-x-0 bottom-0 rounded-sm bg-primary/70 transition-colors group-hover:bg-primary"
                      style={{ height: `${percent}%` }}
                    />
                  </button>
                );
              })}
            </div>

            <div
              className="mt-1.5 flex justify-between text-[10px] text-muted-foreground"
              aria-hidden
            >
              <span>{firstLabel}</span>
              <span>{middle?.label}</span>
              <span>{last?.label}</span>
            </div>
          </>
        )
      ) : (
        <p className="mt-5 rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-sm text-muted-foreground">
          近十二个月暂无写作记录。
        </p>
      )}

      <p className="sr-only">
        近十二个月共 {total} 篇，其中文章 {split.articles} 篇、随笔{" "}
        {split.essays} 篇、瞬息 {split.moments} 篇。
      </p>

      {latestLine === null ? null : (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClockIcon className="size-3.5 shrink-0" aria-hidden />
          {latestLine}
        </p>
      )}
    </section>
  );
}
