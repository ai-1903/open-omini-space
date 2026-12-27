import "server-only";

import {
  ActivityIcon,
  CalendarDaysIcon,
  FileTextIcon,
  ImagesIcon,
  PenToolIcon,
} from "lucide-react";
import type { ComponentType } from "react";

import {
  getSiteStats,
  type SiteStatsSnapshot,
} from "@/lib/services/site-stats";

import type { PageSiteStatsBlock, SiteStatMetric } from "./contract";

type MetricCardDef = {
  label: string;
  unit: string;
  icon: ComponentType<{ className?: string }>;
  format: (stats: SiteStatsSnapshot) => string;
  hint?: (stats: SiteStatsSnapshot, includeBooks: boolean) => string;
};

const METRIC_DEFS: Record<SiteStatMetric, MetricCardDef> = {
  totalWords: {
    label: "总创作字数",
    unit: "字",
    icon: PenToolIcon,
    format: (s) => s.totalWords.toLocaleString("zh-CN"),
    hint: (_, includeBooks) => (includeBooks ? "含书籍章节" : "不含书籍"),
  },
  totalGalleries: {
    label: "总照片集",
    unit: "张",
    icon: ImagesIcon,
    format: (s) => s.totalGalleries.toLocaleString("zh-CN"),
  },
  totalArticles: {
    label: "总文章数",
    unit: "篇",
    icon: FileTextIcon,
    format: (s) => s.totalArticles.toLocaleString("zh-CN"),
  },
  siteAgeDays: {
    label: "建站天数",
    unit: "天",
    icon: CalendarDaysIcon,
    format: (s) => s.siteAgeDays.toLocaleString("zh-CN"),
  },
  uptimeDays: {
    label: "持续运行",
    unit: "天",
    icon: ActivityIcon,
    format: (s) =>
      s.uptimeDays > 0
        ? s.uptimeDays.toLocaleString("zh-CN")
        : s.uptimeSeconds >= 3600
          ? `${Math.floor(s.uptimeSeconds / 3600)} 小时`
          : "< 1",
    hint: (s) =>
      s.uptimeDays > 0 ? "当前服务稳定运行中" : "本次启动不足 1 天",
  },
};

/** 更新统计块的服务端视图。 */
export async function SiteStatsBlockView({
  block,
}: {
  block: PageSiteStatsBlock;
}) {
  if (block.metrics.length === 0) return null;

  const stats = await getSiteStats({ includeBooks: block.includeBooks });

  return (
    <section className="rounded-2xl border border-border/70 bg-card/60 p-5 sm:p-6">
      {block.title.trim() ? (
        <h2 className="mb-4 font-heading text-base font-medium tracking-tight">
          {block.title.trim()}
        </h2>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {block.metrics.map((metric) => {
          const def = METRIC_DEFS[metric];
          const Icon = def.icon;
          const value = def.format(stats);
          const showUnit =
            metric !== "uptimeDays" ||
            stats.uptimeDays > 0 ||
            stats.uptimeSeconds < 3600;
          const hint = def.hint?.(stats, block.includeBooks);

          return (
            <div
              key={metric}
              className="flex flex-col justify-between rounded-xl border border-border/60 bg-background/60 p-4"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{def.label}</span>
                <Icon className="size-3.5 shrink-0 opacity-75" aria-hidden />
              </div>
              <div className="mt-3 flex items-baseline gap-1">
                <span className="text-2xl font-semibold tabular-nums tracking-tight text-foreground">
                  {value}
                </span>
                {showUnit ? (
                  <span className="text-xs text-muted-foreground">
                    {def.unit}
                  </span>
                ) : null}
              </div>
              {hint ? (
                <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
