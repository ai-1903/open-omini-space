"use client";

import * as React from "react";
import { useTheme } from "next-themes";

import type { MonthlyWritingPoint } from "@/lib/services/dashboard";
import type { TrafficPoint } from "@/lib/services/traffic";
import { toSrgbHex } from "@/lib/theme/srgb-color";

/**
 * 后台概览的两张统计图（按方案 A「极简编辑台」视觉风格重做）。
 *
 * - 今日流量：平滑曲线 + 渐变面积衬底，贴合右栏紧凑比例；
 * - 写作节律：12 个月胶囊柱状图，强调每个月的创作节奏与高低起伏。
 *
 * 图表库按需加载：首次进入视口后才下载 @antv/g2，不进入后台首屏主包。
 */

type G2Chart = import("@antv/g2").Chart;

const TRAFFIC_HEIGHT = 156;
const WRITING_HEIGHT = 188;

function resolveEditorialColors(element: HTMLDivElement) {
  const theme = getComputedStyle(element);
  const accent = toSrgbHex(theme.getPropertyValue("--chart-editorial"));
  const accentSoft = toSrgbHex(theme.getPropertyValue("--chart-editorial-soft"));
  const card = toSrgbHex(theme.getPropertyValue("--card"));
  const popover = toSrgbHex(theme.getPropertyValue("--popover"));
  const popoverFg = toSrgbHex(theme.getPropertyValue("--popover-foreground"));
  const muted = toSrgbHex(theme.getPropertyValue("--muted-foreground"));
  const border = toSrgbHex(theme.getPropertyValue("--border"));

  return { accent, accentSoft, card, popover, popoverFg, muted, border };
}

function buildTooltipCss(
  colors: { popover: string; popoverFg: string; muted: string; border: string },
  isDark: boolean,
) {
  return {
    ".g2-tooltip": {
      background: colors.popover,
      color: colors.popoverFg,
      border: `1px solid ${colors.border}`,
      "border-radius": "10px",
      padding: "10px 12px",
      "box-shadow": isDark
        ? "0 8px 24px rgba(0, 0, 0, 0.45)"
        : "0 8px 24px rgba(0, 0, 0, 0.08)",
      "font-size": "12px",
      "line-height": "1.5",
      "min-width": "132px",
      "z-index": "30",
    },
    ".g2-tooltip-title": {
      color: colors.popoverFg,
      "font-weight": "600",
      "font-size": "12px",
      "margin-bottom": "6px",
      "padding-bottom": "5px",
      "border-bottom": `1px solid ${colors.border}`,
    },
    ".g2-tooltip-list-item": {
      "margin-top": "4px",
      gap: "12px",
    },
    ".g2-tooltip-list-item-name-label": {
      color: colors.muted,
    },
    ".g2-tooltip-list-item-value": {
      color: colors.popoverFg,
      "font-weight": "500",
      "font-variant-numeric": "tabular-nums",
    },
  };
}

type ChartDraw = (
  G2: typeof import("@antv/g2"),
  element: HTMLDivElement,
  isDark: boolean,
) => G2Chart | null;

function useChartBox(draw: ChartDraw, deps: React.DependencyList) {
  const container = React.useRef<HTMLDivElement>(null);
  const { resolvedTheme } = useTheme();
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let disposed = false;
    let chart: G2Chart | null = null;
    let observer: IntersectionObserver | null = null;

    const element = container.current;

    const render = async () => {
      if (element === null) return;

      try {
        const G2 = await import("@antv/g2");
        if (disposed) return;
        chart = draw(G2, element, resolvedTheme === "dark");
      } catch {
        if (!disposed) setFailed(true);
      }
    };

    const start = () => {
      void render();
    };

    if (element === null) return;

    if (typeof IntersectionObserver === "undefined") {
      start();
    } else {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer?.disconnect();
            observer = null;
            start();
          }
        },
        { rootMargin: "200px" },
      );
      observer.observe(element);
    }

    return () => {
      disposed = true;
      observer?.disconnect();
      chart?.destroy();
      chart = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- draw 为组件内闭包，依赖由调用方显式给出
  }, [resolvedTheme, ...deps]);

  return { container, failed };
}

function LoadingBox({ height = WRITING_HEIGHT }: { height?: number }) {
  return (
    <div
      style={{ height }}
      className="w-full animate-pulse rounded-lg bg-muted/40"
    />
  );
}

/** 今日流量：平滑曲线与低透明渐变面积，紧凑呈现 24 小时入站与阅读趋势。 */
export function HourlyTrafficChart({ points }: { points: readonly TrafficPoint[] }) {
  const hasAny = points.some((point) => point.inboundVisits > 0 || point.reads > 0);

  const { container, failed } = useChartBox(
    (G2, element, isDark) => {
      const data = points.map((point, index) => ({
        label: `${String(index).padStart(2, "0")}:00`,
        total: point.reads + point.inboundVisits,
        reads: point.reads,
        inboundVisits: point.inboundVisits,
      }));

      let peakPoint: (typeof data)[number] | null = null;
      for (const item of data) {
        if (item.total > 0 && (peakPoint === null || item.total > peakPoint.total)) {
          peakPoint = item;
        }
      }

      const colors = resolveEditorialColors(element);
      const { accent, card, muted, border } = colors;
      const chart = new G2.Chart({
        container: element,
        autoFit: true,
        height: TRAFFIC_HEIGHT,
        paddingLeft: 10,
        paddingRight: 10,
        paddingTop: 14,
        paddingBottom: 24,
      });

      const children: Array<Record<string, unknown>> = [
        {
          type: "area",
          encode: { x: "label", y: "total" },
          style: {
            shape: "smooth",
            fill: `l(270) 0:${accent}05 1:${accent}38`,
            fillOpacity: 1,
          },
        },
        {
          type: "line",
          encode: { x: "label", y: "total" },
          style: {
            shape: "smooth",
            stroke: accent,
            lineWidth: 2.2,
            lineCap: "round",
          },
        },
      ];

      if (peakPoint !== null) {
        children.push({
          type: "point",
          data: [peakPoint],
          encode: { x: "label", y: "total" },
          style: {
            shape: "point",
            r: 4.5,
            fill: card,
            stroke: accent,
            lineWidth: 2.2,
          },
          tooltip: false,
        });
      }

      chart.options({
        type: "view",
        autoFit: true,
        data,
        scale: {
          y: { nice: true, domainMin: 0 },
        },
        axis: {
          x: {
            title: false,
            tick: false,
            line: { stroke: border, lineWidth: 1 },
            labelAutoRotate: false,
            labelFill: muted,
            labelFontSize: 10,
            labelFilter: (_: unknown, index: number) =>
              index === 0 || index === 12 || index === points.length - 1,
          },
          y: {
            title: false,
            label: false,
            tick: false,
            line: false,
            grid: true,
            gridStroke: border,
            gridLineDash: [3, 4],
            gridStrokeOpacity: 0.65,
          },
        },
        tooltip: {
          title: (d: { label: string }) => d.label,
          items: [
            { field: "inboundVisits", name: "入站打开", valueFormatter: (v: number) => `${v}` },
            { field: "reads", name: "阅读", valueFormatter: (v: number) => `${v}` },
          ],
        },
        interaction: {
          tooltip: {
            crosshairs: true,
            shared: true,
            css: buildTooltipCss(colors, isDark),
          },
        },
        legend: false,
        children,
      });

      chart.render();
      return chart;
    },
    [points],
  );

  if (points.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-muted-foreground">
        今日暂无流量记录。
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {failed ? (
        <p className="py-8 text-center text-xs text-muted-foreground">
          图表加载失败，稍后刷新页面重试。
        </p>
      ) : (
        <>
          <div
            ref={container}
            style={{ height: TRAFFIC_HEIGHT }}
            className="relative w-full overflow-visible"
          />
          {hasAny ? null : (
            <p className="text-center text-xs text-muted-foreground">
              今日暂无流量记录。
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** 近十二个月写作节律：胶囊柱状图，直观展示每月创作密度。 */
export function MonthlyWritingChart({
  points,
}: {
  points: readonly MonthlyWritingPoint[];
}) {
  const hasAny = points.some(
    (point) => point.articles + point.essays + point.moments > 0,
  );

  const { container, failed } = useChartBox(
    (G2, element, isDark) => {
      const data = points.map((point) => {
        const total = point.articles + point.essays + point.moments;
        return {
          label: point.label,
          total,
          articles: point.articles,
          essays: point.essays,
          moments: point.moments,
        };
      });

      const colors = resolveEditorialColors(element);
      const { accent, accentSoft, muted, border } = colors;
      const chart = new G2.Chart({
        container: element,
        autoFit: true,
        height: WRITING_HEIGHT,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 14,
        paddingBottom: 26,
      });

      chart.options({
        type: "interval",
        autoFit: true,
        data,
        encode: { x: "label", y: "total" },
        scale: { y: { nice: true, domainMin: 0 } },
        style: {
          maxWidth: 14,
          radiusTopLeft: 7,
          radiusTopRight: 7,
          radiusBottomLeft: 7,
          radiusBottomRight: 7,
          fill: `l(270) 0:${accentSoft} 1:${accent}`,
          fillOpacity: (d: { total: number }) => (d.total > 0 ? 1 : 0.14),
        },
        axis: {
          x: {
            title: false,
            tick: false,
            line: { stroke: border, lineWidth: 1 },
            labelAutoRotate: false,
            labelFill: muted,
            labelFontSize: 11,
          },
          y: {
            title: false,
            label: false,
            tick: false,
            line: false,
            grid: true,
            gridStroke: border,
            gridLineDash: [3, 4],
            gridStrokeOpacity: 0.65,
          },
        },
        tooltip: {
          title: (d: { label: string }) => d.label,
          items: [
            { channel: "y", name: "合计", valueFormatter: (v: number) => `${v} 篇` },
            { field: "articles", name: "文章", valueFormatter: (v: number) => `${v}` },
            { field: "essays", name: "随笔", valueFormatter: (v: number) => `${v}` },
            { field: "moments", name: "手记", valueFormatter: (v: number) => `${v}` },
          ],
        },
        interaction: {
          tooltip: {
            css: buildTooltipCss(colors, isDark),
          },
        },
        legend: false,
      });

      chart.render();
      return chart;
    },
    [points],
  );

  if (points.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-muted-foreground">
        近十二个月暂无写作记录。
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {failed ? (
        <p className="py-8 text-center text-xs text-muted-foreground">
          图表加载失败，稍后刷新页面重试。
        </p>
      ) : (
        <>
          <div
            ref={container}
            style={{ height: WRITING_HEIGHT }}
            className="relative w-full overflow-visible"
          />
          {hasAny ? null : (
            <p className="text-center text-xs text-muted-foreground">
              近十二个月暂无写作记录。
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** 预留：加载中的图表占位，形状与最终容器一致。 */
export function ChartsSkeleton() {
  return <LoadingBox />;
}
