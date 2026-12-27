"use client";

import { Loader2Icon } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { SegmentedPicker } from "@/components/ui/segmented-picker";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker"
import { Label } from "@/components/ui/label";
import {
  fetchTopPages,
  fetchTopReferrers,
  fetchTrafficOverview,
  fetchTrafficTimeseries,
} from "@/lib/actions/traffic";
import type {
  TrafficOverview,
  TrafficPoint,
  TrafficRow,
} from "@/lib/services/traffic";

/**
 * 推流优化的仪表盘。
 *
 * 四项数据分别来自已登记的四条读取动作：汇总、时间序列、热门页面、来源根域名。
 * `uniqueVisitors` 的服务端语义是「不统计独立访客」（恒为 null），界面据此显示
 * 「暂无」，而不是显示 0 或将其视为失败。
 *
 * 图表使用轻量 SVG，不引入图表库：本组件只需要折线、柱形与环形三种形状，各几十行。
 */

const RANGE_OPTIONS = [
  { days: 7, label: "近 7 天" },
  { days: 30, label: "近 30 天" },
  { days: 90, label: "近 90 天" },
] as const;

/** 按小时查看时允许的最大跨度，与服务层限制一致。 */
const MAX_HOUR_DAYS = 90;

/** 由 `YYYY-MM-DD` 回退若干天，返回同样的字符串形状。 */
function daysBefore(day: string, amount: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const point = new Date(Date.UTC(year, month - 1, date));
  point.setUTCDate(point.getUTCDate() - amount);

  return point.toISOString().slice(0, 10);
}

function formatCount(value: number): string {
  return new Intl.NumberFormat("zh-CN").format(value);
}

function metricLabel(value: number | null): string {
  return value === null ? "暂无" : formatCount(value);
}

/** 折线图。两条序列共用一根纵轴，取值为每日入站与阅读。 */
function LineChart({
  points,
  by,
}: {
  points: TrafficPoint[];
  by: "day" | "hour";
}) {
  if (points.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        所选区间内无数据。
      </p>
    );
  }

  const width = 720;
  const height = 220;
  const padding = { top: 12, right: 12, bottom: 28, left: 40 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;
  const max = Math.max(
    1,
    ...points.map((point) => Math.max(point.inboundVisits, point.reads)),
  );

  const xAt = (index: number) =>
    padding.left +
    (points.length === 1 ? innerWidth / 2 : (index / (points.length - 1)) * innerWidth);
  const yAt = (value: number) => padding.top + innerHeight - (value / max) * innerHeight;

  const path = (key: "inboundVisits" | "reads") =>
    points
      .map((point, index) => `${index === 0 ? "M" : "L"} ${xAt(index)} ${yAt(point[key])}`)
      .join(" ");

  /*
    面积衬底与概览的折线图取同一套视觉：柔和色线条 + 低透明度渐变。颜色走主题
    令牌，深浅主题各自解析；此前用 primary / success 会得到黑色与绿色。
  */
  const areaPath = (key: "inboundVisits" | "reads") => {
    const line = path(key);
    if (line === "") return "";

    const baseline = padding.top + innerHeight;
    const first = xAt(0);
    const last = xAt(points.length - 1);

    return `${line} L ${last} ${baseline} L ${first} ${baseline} Z`;
  };

  const labelStep = Math.max(1, Math.ceil(points.length / 6));

  return (
    <svg
      role="img"
      aria-label="入站与阅读趋势"
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full"
    >
      {[0, 0.25, 0.5, 0.75, 1].map((ratio) => (
        <g key={ratio}>
          <line
            x1={padding.left}
            x2={width - padding.right}
            y1={padding.top + innerHeight * ratio}
            y2={padding.top + innerHeight * ratio}
            className="stroke-border"
            strokeWidth="1"
          />
          <text
            x={padding.left - 6}
            y={padding.top + innerHeight * ratio + 4}
            textAnchor="end"
            className="fill-muted-foreground text-[10px]"
          >
            {formatCount(Math.round(max * (1 - ratio)))}
          </text>
        </g>
      ))}

      <defs>
        <linearGradient id="traffic-inbound-gauge" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--palette-blue)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--palette-blue)" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="traffic-reads-gauge" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--palette-orange)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--palette-orange)" stopOpacity="0" />
        </linearGradient>
      </defs>

      <path d={areaPath("inboundVisits")} fill="url(#traffic-inbound-gauge)" />
      <path d={areaPath("reads")} fill="url(#traffic-reads-gauge)" />
      <path
        d={path("inboundVisits")}
        fill="none"
        stroke="var(--palette-blue)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={path("reads")}
        fill="none"
        stroke="var(--palette-orange)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {points.map((point, index) =>
        index % labelStep === 0 ? (
          <text
            key={point.bucket}
            x={xAt(index)}
            y={height - 8}
            textAnchor="middle"
            className="fill-muted-foreground text-[10px]"
          >
            {by === "day" ? point.bucket.slice(5) : point.bucket.slice(11, 16)}
          </text>
        ) : null,
      )}
    </svg>
  );
}

/** 横向柱形图。用于热门页面与来源域名此类「名称加数量」的排行。 */
function BarList({
  rows,
  emptyText,
}: {
  rows: TrafficRow[];
  emptyText: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">{emptyText}</p>
    );
  }

  const max = Math.max(...rows.map((row) => row.count));

  return (
    <ol className="space-y-2.5">
      {rows.map((row) => (
        <li key={row.key} className="space-y-1">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="min-w-0 truncate">{row.key || "直接访问"}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {formatCount(row.count)}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${max === 0 ? 0 : (row.count / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** 环形图。用于来源构成：前几项加一项「其他」。 */
function DonutChart({ rows }: { rows: TrafficRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        所选区间内无来源数据。
      </p>
    );
  }

  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  const palette = [
    "var(--chart-1)",
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-4)",
    "var(--chart-5)",
  ];

  const segments = rows.reduce<
    { key: string; color: string; dash: number; offset: number }[]
  >((accumulator, row, index) => {
    const ratio = total === 0 ? 0 : row.count / total;
    const dash = ratio * circumference;
    const offset = accumulator.reduce((sum, segment) => sum + segment.dash, 0);

    return [
      ...accumulator,
      {
        key: row.key,
        color: palette[index % palette.length],
        dash,
        offset,
      },
    ];
  }, []);

  return (
    <div className="flex items-center gap-5">
      <svg
        role="img"
        aria-label="来源构成"
        viewBox="0 0 120 120"
        className="size-32 shrink-0 -rotate-90"
      >
        {segments.map((segment) => (
          <circle
            key={segment.key}
            cx="60"
            cy="60"
            r={radius}
            fill="none"
            stroke={segment.color}
            strokeWidth="14"
            strokeDasharray={`${segment.dash} ${circumference - segment.dash}`}
            strokeDashoffset={-segment.offset}
          />
        ))}
      </svg>

      <ul className="min-w-0 flex-1 space-y-1.5 text-xs">
        {rows.map((row, index) => (
          <li key={row.key} className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: palette[index % palette.length] }}
            />
            <span className="min-w-0 flex-1 truncate">{row.key || "直接访问"}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {formatCount(row.count)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TrafficDashboard({ today }: { today: string }) {
  const [days, setDays] = React.useState(30);
  const [by, setBy] = React.useState<"day" | "hour">("day");
  const [loading, setLoading] = React.useState(true);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [overview, setOverview] = React.useState<TrafficOverview | null>(null);
  const [points, setPoints] = React.useState<TrafficPoint[]>([]);
  const [topPages, setTopPages] = React.useState<TrafficRow[]>([]);
  const [topReferrers, setTopReferrers] = React.useState<TrafficRow[]>([]);

  const range = React.useMemo(() => {
    const to = today;
    const from = daysBefore(to, days - 1);
    return { from, to };
  }, [days, today]);

  const granularity = by === "hour" && days > MAX_HOUR_DAYS ? "day" : by;

  React.useEffect(() => {
    let cancelled = false;

    /*
      先取数、后写状态：effect 体内不出现同步的状态更新，避免多余的级联渲染。
      取消标记用于忽略过期请求的结果。
    */
    const run = async () => {
      const [overviewResult, timeseriesResult, pagesResult, referrersResult] =
        await Promise.all([
          fetchTrafficOverview({ in: range }),
          fetchTrafficTimeseries({ in: range, by: granularity }),
          fetchTopPages({ in: range, limit: 10 }),
          fetchTopReferrers({ in: range, limit: 10 }),
        ]);

      if (cancelled) return;

      if (!overviewResult.ok) {
        setError(overviewResult.message);
        setLoading(false);
        return;
      }

      if (!timeseriesResult.ok || !pagesResult.ok || !referrersResult.ok) {
        const failed = [timeseriesResult, pagesResult, referrersResult].find(
          (result) => !result.ok,
        );
        setError(failed && !failed.ok ? failed.message : "读取失败。");
        setLoading(false);
        return;
      }

      setOverview(overviewResult.data);
      setPoints(timeseriesResult.data);
      setTopPages(pagesResult.data);
      setTopReferrers(referrersResult.data);
      setError(null);
      setLoading(false);
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [range, granularity, reloadKey]);

  function retry() {
    setLoading(true);
    setError(null);
    setReloadKey((previous) => previous + 1);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-60">
          <SegmentedPicker
            fullWidth
            ariaLabel="统计范围"
            value={String(days)}
            onChange={(next) => {
              setLoading(true);
              setDays(Number(next));
            }}
            options={RANGE_OPTIONS.map((option) => ({
              value: String(option.days),
              label: option.label,
            }))}
          />
        </div>

        <div className="w-40">
          <SegmentedPicker
            fullWidth
            ariaLabel="统计粒度"
            value={by}
            onChange={(next) => {
              setLoading(true);
              setBy(next);
            }}
            options={[
              { value: "day", label: "按天" },
              {
                value: "hour",
                label: "按小时",
                disabled: days > MAX_HOUR_DAYS,
              },
            ]}
          />
        </div>

        <div className="ml-auto flex items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="traffic-from" className="text-xs text-muted-foreground">
              起始日期
            </Label>
            <DatePicker
              id="traffic-from"
              value={range.from}
              onChange={() => {}}
              readOnly
              size="sm"
              ariaLabel="起始日期"
              className="h-8 w-36 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="traffic-to" className="text-xs text-muted-foreground">
              结束日期
            </Label>
            <DatePicker
              id="traffic-to"
              value={range.to}
              onChange={() => {}}
              readOnly
              size="sm"
              ariaLabel="结束日期"
              className="h-8 w-36 text-xs"
            />
          </div>
        </div>
      </div>

      {days > MAX_HOUR_DAYS && by === "hour" ? (
        <p className="text-xs text-caution">
          按小时查看的最长跨度为 90 天，已回到按天。
        </p>
      ) : null}

      {error ? (
        <Card className="border-destructive/40">
          <CardContent className="py-4 text-sm text-destructive">
            读取失败：{error}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="ml-3"
              onClick={retry}
            >
              重试
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" aria-hidden />
          正在读取。
        </div>
      ) : null}

      {!loading && !error && overview ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "入站访问", value: metricLabel(overview.inboundVisits) },
              { label: "阅读量", value: metricLabel(overview.reads) },
              { label: "独立访客", value: metricLabel(overview.uniqueVisitors) },
              { label: "无来源入站", value: metricLabel(overview.directVisits) },
            ].map((metric) => (
              <Card key={metric.label}>
                <CardContent className="py-4">
                  <p className="text-xs text-muted-foreground">{metric.label}</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {metric.value}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          {overview.uniqueVisitors === null ? (
            <p className="text-xs text-muted-foreground">
              独立访客需要标识访客，本站不记录该类标识，因此显示「暂无」。
            </p>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>入站与阅读趋势</CardTitle>
            </CardHeader>
            <CardContent>
              <LineChart points={points} by={granularity} />
              <div className="mt-2 flex items-center gap-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className="inline-block h-0.5 w-4 rounded-full"
                    style={{ backgroundColor: "var(--palette-blue)" }}
                  />
                  入站访问
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className="inline-block h-0.5 w-4 rounded-full"
                    style={{ backgroundColor: "var(--palette-orange)" }}
                  />
                  阅读量
                </span>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>热门页面</CardTitle>
              </CardHeader>
              <CardContent>
                <BarList rows={topPages} emptyText="所选区间内无页面数据。" />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>来源根域名</CardTitle>
              </CardHeader>
              <CardContent>
                <DonutChart rows={topReferrers} />
              </CardContent>
            </Card>
          </div>

          {overview.topPage ? (
            <p className="text-xs text-muted-foreground">
              区间内打开次数最多的页面：{overview.topPage.path}（
              {formatCount(overview.topPage.count)} 次）
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
