"use client";

import * as React from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

import {
  newBlockId,
  SITE_STAT_METRICS,
  type PageSiteStatsBlock,
  type SiteStatMetric,
} from "./contract";

const METRIC_META: Record<
  SiteStatMetric,
  { label: string; description: string }
> = {
  totalWords: {
    label: "总创作字数",
    description: "统计已发布文章、随笔与瞬息正文累计字数",
  },
  totalGalleries: {
    label: "总照片集",
    description: "统计相册公开展示的照片数量",
  },
  totalArticles: {
    label: "总文章数",
    description: "统计已发布文章篇数",
  },
  siteAgeDays: {
    label: "建站天数",
    description: "自最早内容或站点初始化至今的自然天数",
  },
  uptimeDays: {
    label: "持续运行天数",
    description: "与后台「关于」一致的当前进程持续运行天数",
  },
};

export function emptySiteStatsBlock(): PageSiteStatsBlock {
  return {
    id: newBlockId(),
    type: "siteStats",
    title: "站点统计",
    metrics: ["totalWords", "totalArticles", "totalGalleries", "siteAgeDays"],
    includeBooks: true,
  };
}

export function SiteStatsBlockEditor({
  block,
  onChange,
}: {
  block: PageSiteStatsBlock;
  onChange: (next: PageSiteStatsBlock) => void;
}) {
  const baseId = `site-stats-${block.id}`;

  function toggleMetric(metric: SiteStatMetric): void {
    const exists = block.metrics.includes(metric);
    const nextMetrics = exists
      ? block.metrics.filter((m) => m !== metric)
      : [...block.metrics, metric];
    onChange({ ...block, metrics: nextMetrics });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${baseId}-title`}>标题（选填）</Label>
        <Input
          id={`${baseId}-title`}
          value={block.title}
          placeholder="例如：创作与运行统计"
          onChange={(e) => onChange({ ...block, title: e.target.value })}
        />
      </div>

      <div className="space-y-2">
        <Label>展示指标</Label>
        <div className="grid gap-2 sm:grid-cols-2">
          {SITE_STAT_METRICS.map((metric) => {
            const checked = block.metrics.includes(metric);
            const meta = METRIC_META[metric];
            return (
              <div
                key={metric}
                className="flex items-start justify-between gap-3 rounded-lg border border-border/70 px-3 py-2.5"
              >
                <div className="space-y-0.5">
                  <Label
                    htmlFor={`${baseId}-${metric}`}
                    className="cursor-pointer text-xs font-medium"
                  >
                    {meta.label}
                  </Label>
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    {meta.description}
                  </p>
                </div>
                <Switch
                  id={`${baseId}-${metric}`}
                  checked={checked}
                  onCheckedChange={() => toggleMetric(metric)}
                />
              </div>
            );
          })}
        </div>
      </div>

      {block.metrics.includes("totalWords") ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5">
          <div className="space-y-0.5">
            <Label htmlFor={`${baseId}-include-books`} className="cursor-pointer">
              总创作字数包含书籍章节
            </Label>
            <p className="text-xs text-muted-foreground">
              开启后将已上架书籍的已发布章节字数一并计入总创作字数。
            </p>
          </div>
          <Switch
            id={`${baseId}-include-books`}
            checked={block.includeBooks}
            onCheckedChange={(includeBooks) =>
              onChange({ ...block, includeBooks })
            }
          />
        </div>
      ) : null}
    </div>
  );
}
