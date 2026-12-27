"use client";

import * as React from "react";
import { useTheme } from "next-themes";

import type { MonthlyWritingPoint } from "@/lib/services/dashboard";
import type { TrafficPoint } from "@/lib/services/traffic";
import { toSrgbHex } from "@/lib/theme/srgb-color";

/**
 * 后台概览的两张折线图。
 *
 * 布局照 mx-admin 的仪表盘：图表放在固定高度的容器里，容器宽度由父级决定，图表
 * 用 autoFit 跟随容器尺寸。此前用原始 SVG 的 viewBox 比例盒，容器在部分宽度下
 * 被内容撑开到一万多像素；固定高度 + autoFit 的容器不会把自身尺寸交给图形内容决定。
 *
 * 图表库按需加载：首次进入视口后才下载 @antv/g2，不进入后台首屏主包。
 */

type G2Chart = import("@antv/g2").Chart;

const HEIGHT = 240;

function chartColors(element: HTMLDivElement, series: readonly number[]): string[] {
  const theme = getComputedStyle(element);

  // Tailwind 的 --color-chart-* 通过 @theme inline 引用该组运行时变量。
  // 深浅主题共用同一组灰阶，调用方按背景选择较易辨认的色阶。
  return series.map((index) => toSrgbHex(theme.getPropertyValue(`--chart-${index}`)));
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

    /*
      图表在进入视口后才真正加载。后台首屏通常就有两个图表，但窗口较矮或被折叠时
      不必为看不见的图表付出解析与渲染成本。
    */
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

function LoadingBox() {
  return <div className="h-[240px] w-full animate-pulse rounded-lg bg-muted/40" />;
}

/** 今日流量：入站打开与阅读两条趋势线，面积仅作低透明度衬底。 */
export function HourlyTrafficChart({ points }: { points: readonly TrafficPoint[] }) {
  const hasAny = points.some((point) => point.inboundVisits > 0 || point.reads > 0);

  const { container, failed } = useChartBox(
    (G2, element, isDark) => {
      const data = points.flatMap((point, index) => {
        const label = `${String(index).padStart(2, "0")}:00`;
        return [
          { label, type: "入站打开", value: point.inboundVisits },
          { label, type: "阅读", value: point.reads },
        ];
      });

      const colors = chartColors(element, isDark ? [1, 2] : [2, 4]);
      const chart = new G2.Chart({
        container: element,
        autoFit: true,
        height: HEIGHT,
        paddingLeft: 48,
        paddingRight: 16,
        paddingTop: 36,
        paddingBottom: 32,
      });

      chart.options({
        type: "view",
        autoFit: true,
        data,
        scale: { color: { range: colors } },
        axis: {
          x: {
            title: false,
            labelAutoRotate: false,
            labelFilter: (_: unknown, index: number) => index % 3 === 0,
          },
          y: { title: false, grid: true },
        },
        interaction: { tooltip: { crosshairs: true, shared: true } },
        legend: { color: { position: "top", layout: { justifyContent: "flex-start" } } },
        children: [
          {
            type: "area",
            encode: { x: "label", y: "value", color: "type" },
            style: { shape: "smooth", fillOpacity: 0.12 },
          },
          {
            type: "line",
            encode: { x: "label", y: "value", color: "type" },
            style: { shape: "smooth", lineWidth: 2 },
          },
        ],
      });

      chart.render();
      return chart;
    },
    [points],
  );

  if (points.length === 0) {
    return <p className="py-8 text-center text-xs text-muted-foreground">今日暂无流量记录。</p>;
  }

  return (
    <div className="space-y-3">
      {failed ? (
        <p className="py-8 text-center text-xs text-muted-foreground">图表加载失败，稍后刷新页面重试。</p>
      ) : (
        <>
          <div ref={container} className="h-[240px] w-full overflow-hidden" />
          {hasAny ? null : (
            <p className="text-center text-xs text-muted-foreground">今日暂无流量记录。</p>
          )}
        </>
      )}
    </div>
  );
}

/** 近十二个月写作量：文章、随笔、手记三条趋势线。 */
export function MonthlyWritingChart({ points }: { points: readonly MonthlyWritingPoint[] }) {
  const hasAny = points.some(
    (point) => point.articles + point.essays + point.moments > 0,
  );

  const { container, failed } = useChartBox(
    (G2, element, isDark) => {
      const data = points.flatMap((point) => [
        { label: point.label, type: "文章", value: point.articles },
        { label: point.label, type: "随笔", value: point.essays },
        { label: point.label, type: "手记", value: point.moments },
      ]);

      const colors = chartColors(element, isDark ? [1, 2, 3] : [2, 3, 5]);
      const chart = new G2.Chart({
        container: element,
        autoFit: true,
        height: HEIGHT,
        paddingLeft: 48,
        paddingRight: 16,
        paddingTop: 36,
        paddingBottom: 32,
      });

      chart.options({
        type: "view",
        autoFit: true,
        data,
        scale: { color: { range: colors } },
        axis: {
          x: {
            title: false,
            labelAutoRotate: false,
            labelFilter: (_: unknown, index: number) => index % 2 === 0,
          },
          y: { title: false, grid: true },
        },
        interaction: { tooltip: { crosshairs: true, shared: true } },
        legend: { color: { position: "top", layout: { justifyContent: "flex-start" } } },
        children: [
          {
            type: "line",
            encode: { x: "label", y: "value", color: "type" },
            style: { shape: "smooth", lineWidth: 2 },
          },
          {
            type: "point",
            encode: { x: "label", y: "value", color: "type" },
            style: { size: 2.5 },
          },
        ],
      });

      chart.render();
      return chart;
    },
    [points],
  );

  if (points.length === 0) {
    return <p className="py-8 text-center text-xs text-muted-foreground">近十二个月暂无写作记录。</p>;
  }

  return (
    <div className="space-y-3">
      {failed ? (
        <p className="py-8 text-center text-xs text-muted-foreground">图表加载失败，稍后刷新页面重试。</p>
      ) : (
        <>
          <div ref={container} className="h-[240px] w-full overflow-hidden" />
          {hasAny ? null : (
            <p className="text-center text-xs text-muted-foreground">近十二个月暂无写作记录。</p>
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
