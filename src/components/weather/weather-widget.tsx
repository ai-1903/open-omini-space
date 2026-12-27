"use client";

import {
  ArrowUpRightIcon,
  CalendarDaysIcon,
  CloudDrizzleIcon,
  CloudFogIcon,
  CloudIcon,
  CloudLightningIcon,
  CloudMoonIcon,
  CloudOffIcon,
  CloudRainIcon,
  CloudSnowIcon,
  CloudSunIcon,
  DropletsIcon,
  ExternalLinkIcon,
  LeafIcon,
  Loader2Icon,
  MapPinIcon,
  MoonIcon,
  RefreshCwIcon,
  SunIcon,
  ThermometerIcon,
  TriangleAlertIcon,
  WindIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { appOriginHeaders, WEATHER_APP_ID } from "@/lib/cloud/app-id";
import type {
  WeatherAir,
  WeatherForecastDay,
  WeatherIndex,
  WeatherMinutelyPoint,
  WeatherResult,
  WeatherSnapshot,
  WeatherWarning,
} from "@/lib/cloud/weather";
import { requestCurrentPosition } from "@/lib/location/gateway";
import { cn } from "@/lib/utils";

/**
 * 天气组件。后台仪表盘的天气位使用本组件；前台页头改用 `site-weather-widget`，
 * 并复用本组件导出的详情面板与图标渲染。
 *
 * 数据来源两种：
 *   - 服务端把当前读数作为 props 传入，首屏因此不闪；
 *   - 后台仪表盘在挂载后经位置网关申请浏览器定位，把坐标交给本站天气端点反查城市，
 *     得到当前位置的天气。
 *
 * 交互：触发按钮展开详情面板。面板经 Popover 的 portal 渲染，桌面点击、键盘
 * Enter 与触屏点按走同一条开合路径；面板底部保留和风天气链接（新标签页）。
 * 详情内容全部来自和风天气免费接口：实时、分钟降水、十日预报、空气质量、
 * 预警与生活指数。
 */

/**
 * 和风天气图标代码到 Lucide 图标的渲染。
 *
 * 按官方图标表的前缀归类：100 系晴、101-104 多云到阴、3xx 雨、4xx 雪、5xx 雾霾。
 * 认不出的代码退回一朵云 —— 图标只承担提示作用，天气现象文字始终同时显示。
 */
function WeatherGlyph({
  code,
  className,
}: {
  code: string | null;
  className?: string;
}) {
  const value = code === null ? Number.NaN : Number(code);

  if (value === 100) return <SunIcon className={className} aria-hidden />;
  if (value === 150) return <MoonIcon className={className} aria-hidden />;
  if (value >= 101 && value <= 103) {
    return <CloudSunIcon className={className} aria-hidden />;
  }
  if (value >= 151 && value <= 153) {
    return <CloudMoonIcon className={className} aria-hidden />;
  }
  if (value === 104) return <CloudIcon className={className} aria-hidden />;
  if (value === 302 || value === 303 || value === 304) {
    return <CloudLightningIcon className={className} aria-hidden />;
  }
  if (value === 300 || value === 301) {
    return <CloudDrizzleIcon className={className} aria-hidden />;
  }
  if (value >= 300 && value <= 399) {
    return <CloudRainIcon className={className} aria-hidden />;
  }
  if (value >= 400 && value <= 499) {
    return <CloudSnowIcon className={className} aria-hidden />;
  }
  if (value >= 500 && value <= 599) {
    return <CloudFogIcon className={className} aria-hidden />;
  }

  return <CloudIcon className={className} aria-hidden />;
}

/** 天气现象对应的彩虹色 token：晴黄、云蓝、雷紫、雨青、雪薄荷、雾棕。 */
function weatherTone(code: string | null): string {
  const value = code === null ? Number.NaN : Number(code);

  if (value === 100 || value === 150) return "var(--palette-yellow)";
  if (value >= 101 && value <= 104) return "var(--palette-blue)";
  /* 雷暴属于 3xx 区间，必须先于「雨＝青」判断，否则紫色分支永远轮不到。 */
  if (value === 302 || value === 303 || value === 304) {
    return "var(--palette-purple)";
  }
  if (value >= 300 && value <= 399) return "var(--palette-cyan)";
  if (value >= 400 && value <= 499) return "var(--palette-mint)";
  if (value >= 500 && value <= 599) return "var(--palette-brown)";

  return "var(--palette-cyan)";
}

export function WeatherIcon({
  code,
  className,
  tone = false,
}: {
  code: string | null;
  className?: string;
  tone?: boolean;
}) {
  return (
    <span
      className={cn("inline-grid shrink-0 place-items-center", className)}
      style={tone ? { color: weatherTone(code) } : undefined}
    >
      <WeatherGlyph code={code} className="size-full" />
    </span>
  );
}

export function formatTemperature(value: number | null): string {
  return value === null ? "暂无" : `${Math.round(value)}°`;
}

function temperatureRange(day: WeatherForecastDay | null): string | null {
  if (day === null || day.tempMax === null || day.tempMin === null) return null;

  return `${Math.round(day.tempMax)}° / ${Math.round(day.tempMin)}°`;
}

function forecastLabel(index: number): string {
  if (index === 0) return "今天";
  if (index === 1) return "明天";
  if (index === 2) return "后天";
  return "";
}

const CLOUD_SETTINGS_HREF = "/dashboard/settings/apps/cloud";
const QWEATHER_HREF = "https://www.qweather.com";

const PILL_CLASSES =
  "inline-flex items-center gap-2 rounded-full border border-border/60 bg-card px-3 py-1.5 text-xs shadow-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

const ICON_CLASSES =
  "grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

/*
  面板外观只维护一份：成功态与错误态共用同一组容器、圆角、背景与滚动上限。
  两处各写一遍的话，改一处就会漏掉另一处。

  宽度上限按窄视口计算，避免面板被屏幕边缘裁掉。面板由 Popover 的 portal 承载，
  不再受页头层叠上下文与 overflow 影响。
*/
export const PANEL_CLASSES =
  "w-80 max-w-[calc(100vw-2rem)] max-h-[min(70vh,34rem)] overflow-y-auto bg-popover/70 p-3 text-left shadow-lg backdrop-blur-xl sm:w-96";

export function formatClockLabel(): string {
  return new Date().toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** 分钟降水的横向滑动条。 */
function MinutelyStrip({
  points,
  summary,
}: {
  points: readonly WeatherMinutelyPoint[];
  summary: string | null;
}) {
  if (points.length === 0) return null;

  return (
    <section className="mt-3 border-t border-border/60 pt-2">
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <DropletsIcon className="size-3.5" aria-hidden />
        分钟降水
        {summary === null ? null : (
          <span className="min-w-0 truncate">{summary}</span>
        )}
      </p>
      <div className="-mx-1 mt-1.5 overflow-x-auto pb-1">
        <ul className="flex w-max gap-1.5 px-1">
          {points.map((point, index) => (
            <li
              key={point.time}
              className="flex min-w-12 flex-col items-center gap-0.5 rounded-lg bg-muted/50 px-2 py-1.5"
            >
              <span className="text-[10px] text-muted-foreground">
                {index === 0 ? "现在" : `${index * 5}分`}
              </span>
              <DropletsIcon
                className="size-3.5"
                style={{
                  color:
                    point.precip === null || point.precip <= 0
                      ? "var(--muted-foreground)"
                      : "var(--palette-cyan)",
                }}
                aria-hidden
              />
              <span className="text-[10px] tabular-nums">
                {point.precip === null ? "—" : point.precip.toFixed(1)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function AirQuality({ air }: { air: WeatherAir }) {
  if (air.aqi === null && air.category === null) return null;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1">
        <LeafIcon className="size-3.5" aria-hidden />
        空气质量
      </span>
      {air.aqi === null ? null : (
        <span className="tabular-nums">AQI {Math.round(air.aqi)}</span>
      )}
      {air.category === null ? null : (
        <span className="text-foreground">{air.category}</span>
      )}
      {air.pm2p5 === null ? null : (
        <span className="tabular-nums">PM2.5 {Math.round(air.pm2p5)}</span>
      )}
    </div>
  );
}

function Warnings({ warnings }: { warnings: readonly WeatherWarning[] }) {
  if (warnings.length === 0) return null;

  return (
    <ul className="mt-2 space-y-1 border-t border-border/60 pt-2">
      {warnings.slice(0, 3).map((warning) => (
        <li
          key={warning.title}
          className="flex items-start gap-1.5 text-[11px] leading-relaxed"
        >
          <TriangleAlertIcon
            className="mt-0.5 size-3.5 shrink-0"
            style={{ color: "var(--palette-orange)" }}
            aria-hidden
          />
          <span className="min-w-0">
            <span className="text-foreground">{warning.title}</span>
            {warning.level === null ? null : (
              <span className="ml-1 text-muted-foreground">{warning.level}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Indices({ indices }: { indices: readonly WeatherIndex[] }) {
  if (indices.length === 0) return null;

  return (
    <ul className="mt-2 flex flex-wrap gap-1.5 border-t border-border/60 pt-2">
      {indices.map((index) => (
        <li
          key={index.name}
          className="rounded-full bg-muted/60 px-2 py-0.5 text-[10px] text-muted-foreground"
          title={index.text ?? undefined}
        >
          {index.name}
          {index.category === null ? null : (
            <span className="ml-1 text-foreground">{index.category}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function ForecastRows({ forecast }: { forecast: readonly WeatherForecastDay[] }) {
  if (forecast.length === 0) return null;

  return (
    <section className="mt-2 border-t border-border/60 pt-2">
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <CalendarDaysIcon className="size-3.5" aria-hidden />
        未来 {forecast.length} 天
      </p>
      <ul className="mt-1 max-h-52 divide-y divide-border/50 overflow-y-auto pr-1">
        {forecast.map((day, index) => (
          <li key={day.date} className="flex items-center gap-2 py-1.5">
            <span className="w-10 shrink-0 text-[11px] text-muted-foreground">
              {forecastLabel(index) || day.date.slice(5)}
            </span>
            <WeatherIcon code={day.iconDay} className="size-4" tone />
            <span className="min-w-0 flex-1 truncate text-[11px]">
              {day.textDay ?? "暂无"}
            </span>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {day.tempMin === null || day.tempMax === null
                ? "暂无"
                : `${Math.round(day.tempMin)}° / ${Math.round(day.tempMax)}°`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 天气详情。内容放进 Popover 面板，自身只负责排版。 */
export function WeatherDetails({
  snapshot,
  onRefresh,
  refreshing,
  allowRefresh,
  updatedLabel,
}: {
  snapshot: WeatherSnapshot;
  onRefresh: () => void;
  refreshing: boolean;
  allowRefresh: boolean;
  updatedLabel: string | null;
}) {
  const forecast = snapshot.forecast ?? [];
  const day = forecast[0] ?? null;

  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <MapPinIcon className="size-3.5" aria-hidden />
            {snapshot.location.name}
          </p>
          <p className="mt-1 flex items-baseline gap-2">
            <span className="text-3xl font-semibold tabular-nums">
              {formatTemperature(snapshot.temperature)}
            </span>
            <span className="text-sm">{snapshot.text ?? "暂无"}</span>
          </p>
        </div>
        <WeatherIcon code={snapshot.icon} className="size-12" tone />
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border/60 pt-2 text-xs">
        <div className="flex items-center gap-1.5">
          <ThermometerIcon
            className="size-3.5 text-muted-foreground"
            aria-hidden
          />
          <span className="text-muted-foreground">体感</span>
          <span className="tabular-nums">
            {formatTemperature(snapshot.feelsLike)}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <DropletsIcon className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">湿度</span>
          <span className="tabular-nums">
            {snapshot.humidity === null
              ? "暂无"
              : `${Math.round(snapshot.humidity)}%`}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <WindIcon className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">风</span>
          <span className="truncate">
            {[snapshot.windDirection, snapshot.windScale]
              .filter((value): value is string => value !== null)
              .join(" ") || "暂无"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <CalendarDaysIcon
            className="size-3.5 text-muted-foreground"
            aria-hidden
          />
          <span className="text-muted-foreground">今日</span>
          <span className="tabular-nums">{temperatureRange(day) ?? "暂无"}</span>
        </div>
      </dl>

      {snapshot.warnings === undefined ? null : (
        <Warnings warnings={snapshot.warnings} />
      )}
      {snapshot.air == null ? null : <AirQuality air={snapshot.air} />}

      {snapshot.minutely === undefined ? null : (
        <MinutelyStrip
          points={snapshot.minutely}
          summary={snapshot.minutelySummary ?? null}
        />
      )}

      <ForecastRows forecast={forecast} />
      {snapshot.indices === undefined ? null : (
        <Indices indices={snapshot.indices} />
      )}

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
        <span className="text-[11px] text-muted-foreground">
          {updatedLabel ?? "刚刚更新"}
        </span>
        {allowRefresh ? (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
          >
            {refreshing ? (
              <Loader2Icon className="size-3 animate-spin" aria-hidden />
            ) : (
              <RefreshCwIcon className="size-3" aria-hidden />
            )}
            刷新
          </button>
        ) : null}
      </div>

      <a
        href={QWEATHER_HREF}
        target="_blank"
        rel="noreferrer"
        className="mt-1 flex items-center justify-center gap-1 rounded-md bg-muted/40 px-2 py-1 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
      >
        由 和风天气 支持
        <ExternalLinkIcon className="size-3" aria-hidden />
      </a>
    </div>
  );
}

/** 配置或上游失败时的提示。 */
function WeatherProblem({
  href,
  label,
  message,
  onRetry,
  refreshing,
}: {
  href: string | null;
  label: string;
  message: string;
  onRetry: () => void;
  refreshing: boolean;
}) {
  return (
    <Popover>
      <PopoverTrigger
        className={PILL_CLASSES}
        aria-label={`${label}，打开详情`}
      >
        <CloudOffIcon className="size-4 text-muted-foreground" aria-hidden />
        <span className="text-muted-foreground">{label}</span>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={8}
        aria-label="天气状态详情"
        className={PANEL_CLASSES}
      >
        <p className="text-xs leading-relaxed text-muted-foreground">{message}</p>
        <div className="mt-2 flex items-center justify-between gap-2">
          {href === null ? (
            <span className="text-[11px] text-muted-foreground">请稍后重试。</span>
          ) : (
            <Link
              href={href}
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              去配置
              <ArrowUpRightIcon className="size-3" aria-hidden />
            </Link>
          )}
          <button
            type="button"
            onClick={onRetry}
            disabled={refreshing}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
          >
            {refreshing ? (
              <Loader2Icon className="size-3 animate-spin" aria-hidden />
            ) : (
              <RefreshCwIcon className="size-3" aria-hidden />
            )}
            重试
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export type WeatherWidgetProps = {
  result: WeatherResult;
  /** 服务端按站点时区格式化好的更新时间；调用方给出，客户端不自行格式化。 */
  updatedLabel?: string | null;
  /** 后台仪表盘启用浏览器定位；前台页头由 `site-weather-widget` 自行申请。 */
  useBrowserLocation?: boolean;
  /** 是否允许手动刷新；前台页头不提供。 */
  allowRefresh?: boolean;
  /** 外观：胶囊或页头图标。 */
  variant?: "pill" | "icon";
};

export function WeatherWidget({
  result,
  updatedLabel = null,
  useBrowserLocation = false,
  allowRefresh = true,
  variant = "pill",
}: WeatherWidgetProps) {
  const router = useRouter();
  const [located, setLocated] = React.useState<WeatherResult | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const [clientUpdatedLabel, setClientUpdatedLabel] = React.useState<
    string | null
  >(null);
  const attempted = React.useRef(false);

  /*
    优先使用浏览器定位得到的结果；服务端传入的默认城市读数作为首屏与回退。
    不把 props 抄进 state：服务端每次渲染都会给出新的 result 对象，抄写会在挂载
    时多触发一次渲染，且两处状态迟早会不同步。
  */
  const current = located ?? result;

  /** 按给定坐标（省略时用服务端默认城市）读取本站天气端点。 */
  const loadSnapshot = React.useCallback(
    async (coordinates: { latitude: number; longitude: number } | null) => {
      try {
        const url = new URL("/api/cloud/weather", window.location.origin);

        if (coordinates !== null) {
          url.searchParams.set("latitude", String(coordinates.latitude));
          url.searchParams.set("longitude", String(coordinates.longitude));
        }

        const response = await fetch(url, {
          headers: appOriginHeaders(WEATHER_APP_ID),
          cache: "no-store",
        });
        const body = (await response.json()) as WeatherResult;

        if (!response.ok || !body.ok) return false;

        setLocated(body);
        setClientUpdatedLabel(`更新于 ${formatClockLabel()}`);
        return true;
      } catch {
        return false;
      }
    },
    [],
  );

  const loadByLocation = React.useCallback(async (): Promise<boolean> => {
    if (!useBrowserLocation) return false;

    try {
      /*
        等 Provider 的 effect 先注入权限弹窗与持久化通道：子组件的 effect 先于
        父组件执行，立即申请会命中「未注册弹窗 = 拒绝」的失败关闭分支。
      */
      await new Promise((resolve) => setTimeout(resolve, 150));

      const position = await requestCurrentPosition(WEATHER_APP_ID);

      return await loadSnapshot({
        latitude: position.latitude,
        longitude: position.longitude,
      });
    } catch {
      return false;
    }
  }, [loadSnapshot, useBrowserLocation]);

  React.useEffect(() => {
    if (!useBrowserLocation || attempted.current) return;
    if (
      !current.ok &&
      (current.code === "not-enabled" ||
        current.code === "not-configured" ||
        current.code === "invalid-config")
    ) {
      return;
    }

    attempted.current = true;

    let cancelled = false;

    void (async () => {
      setRefreshing(true);
      await loadByLocation();
      if (!cancelled) setRefreshing(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [current, loadByLocation, useBrowserLocation]);

  async function refresh(): Promise<void> {
    if (!allowRefresh) return;

    setRefreshing(true);

    /*
      先按浏览器位置读；定位不可用或失败时退到服务端默认城市。两条都失败才让路由
      刷新 —— 否则手动刷新对「未配置定位」的人等于无反应。
    */
    const byLocation = await loadByLocation();
    const loaded = byLocation ? true : await loadSnapshot(null);

    setRefreshing(false);

    if (!loaded) router.refresh();
  }

  if (!current.ok) {
    const { code, message } = current;

    if (code === "not-enabled") return null;

    if (code === "not-configured" || code === "invalid-config") {
      return (
        <WeatherProblem
          href={CLOUD_SETTINGS_HREF}
          label="天气未配置"
          message={message}
          onRetry={() => void refresh()}
          refreshing={refreshing}
        />
      );
    }

    return (
      <WeatherProblem
        href={null}
        label="天气暂不可用"
        message={message}
        onRetry={() => void refresh()}
        refreshing={refreshing}
      />
    );
  }

  const snapshot = current.data;
  const forecast = snapshot.forecast ?? [];
  const day = forecast[0] ?? null;
  const todayRange = temperatureRange(day);
  const updated = clientUpdatedLabel ?? updatedLabel;
  const triggerContent =
    variant === "icon" ? (
      <WeatherIcon code={snapshot.icon} className="size-5" tone />
    ) : (
      <>
        <WeatherIcon code={snapshot.icon} className="size-4" />
        <span className="text-sm font-semibold tabular-nums">
          {formatTemperature(snapshot.temperature)}
        </span>
        {todayRange === null ? null : (
          <span className="text-xs tabular-nums text-muted-foreground">
            {todayRange}
          </span>
        )}
      </>
    );

  return (
    <Popover>
      {/*
        触发按钮。桌面点击、键盘 Enter 与触屏点按都会展开面板；面板由 portal 承载，
        不再受页头层叠上下文影响。
      */}
      <PopoverTrigger
        className={variant === "icon" ? ICON_CLASSES : PILL_CLASSES}
        aria-label={`天气：${snapshot.location.name} ${snapshot.text ?? ""} ${formatTemperature(snapshot.temperature)}，打开详情`}
      >
        {triggerContent}
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={8}
        aria-label="天气详情"
        className={PANEL_CLASSES}
      >
        <WeatherDetails
          snapshot={snapshot}
          onRefresh={() => void refresh()}
          refreshing={refreshing}
          allowRefresh={allowRefresh}
          updatedLabel={updated}
        />
      </PopoverContent>
    </Popover>
  );
}

/** 加载占位。与收起态同高，避免概览页头跳动。 */
export function WeatherWidgetSkeleton() {
  return (
    <span className="inline-flex h-8 w-28 animate-pulse items-center rounded-full border border-border/60 bg-muted/40" />
  );
}
