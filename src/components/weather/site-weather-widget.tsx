"use client";

import { Loader2Icon, RefreshCwIcon } from "lucide-react";
import * as React from "react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { FrontLocationProvider } from "@/components/weather/front-location-provider";
import {
  hasRememberedGeolocationGrant,
  readRememberedCoordinates,
  rememberCoordinates,
} from "@/components/weather/front-weather-storage";
import {
  formatClockLabel,
  formatTemperature,
  PANEL_CLASSES,
  WeatherDetails,
  WeatherIcon,
} from "@/components/weather/weather-widget";
import { requestFrontWeather } from "@/lib/actions/weather";
import { WEATHER_APP_ID } from "@/lib/cloud/app-id";
import type { WeatherSnapshot } from "@/lib/cloud/weather";
import {
  LocationGatewayError,
  requestCurrentPosition,
} from "@/lib/location/gateway";

/**
 * 前台页头的天气。
 *
 * 首屏只显示预设城市的图标与温度；点击后先经位置网关弹出定位授权，授权成功后读取
 * 当地天气并把四舍五入后的坐标记在本机，之后再次打开直接使用当地读数。拒绝授权、坐标不可用
 * 或上游失败时，面板退回预设城市的详情并给出重试入口。
 *
 * 服务端组件负责首屏读数与时间文本（见 `site-weather-badge.tsx`）；本组件只在浏览器
 * 里追加定位结果，不改变后台仪表盘的读取行为。
 */

type RequestStatus = "idle" | "locating" | "error";

type LocalWeather = {
  snapshot: WeatherSnapshot;
  updatedLabel: string;
};

const TRIGGER_CLASSES =
  "inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-2.5 py-1 shadow-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

/** 定位失败的界面文案。分区只为让读代码的人知道哪一类对应哪句话。 */
function locationFailureMessage(error: unknown): string {
  if (error instanceof LocationGatewayError) {
    if (error.code === "permission-denied") return "未获得定位授权，显示默认城市天气。";
    if (error.code === "unsupported") return "当前浏览器不支持定位，显示默认城市天气。";
    if (error.code === "not-enabled") return "定位服务未启用，显示默认城市天气。";
  }

  return "无法获取当前位置，显示默认城市天气。";
}

export function SiteWeatherWidget({
  snapshot: defaultSnapshot,
  updatedLabel,
}: {
  snapshot: WeatherSnapshot;
  updatedLabel: string | null;
}) {
  const [open, setOpen] = React.useState(false);
  const [status, setStatus] = React.useState<RequestStatus>("idle");
  const [failureMessage, setFailureMessage] = React.useState<string | null>(
    null,
  );
  const [local, setLocal] = React.useState<LocalWeather | null>(null);

  /*
    每发起一次请求就自增。异步结果回来时比对编号：重试或重复打开之间不会让前一次
    的失败覆盖后一次的成功，也不会在组件卸载后写状态。
  */
  const requestId = React.useRef(0);

  const current = local?.snapshot ?? defaultSnapshot;

  const fetchAt = React.useCallback(
    async (
      coordinates: { latitude: number; longitude: number },
      id: number,
    ): Promise<void> => {
      try {
        const result = await requestFrontWeather({ with: coordinates });

        if (id !== requestId.current) return;

        if (!result.ok) {
          setStatus("error");
          setFailureMessage(result.message);
          return;
        }

        setLocal({
          snapshot: result.data,
          updatedLabel: `更新于 ${formatClockLabel()}`,
        });
        setStatus("idle");
        setFailureMessage(null);
      } catch {
        if (id !== requestId.current) return;

        setStatus("error");
        setFailureMessage("获取当地天气失败，显示默认城市天气。");
      }
    },
    [],
  );

  /** 申请定位并读取当地天气。授权弹窗由 FrontLocationProvider 注入的网关负责。 */
  const startLocate = React.useCallback(async (): Promise<void> => {
    const id = ++requestId.current;

    setStatus("locating");
    setFailureMessage(null);

    try {
      const position = await requestCurrentPosition(WEATHER_APP_ID);

      if (id !== requestId.current) return;

      const coordinates = {
        latitude: position.latitude,
        longitude: position.longitude,
      };

      rememberCoordinates(coordinates);
      await fetchAt(coordinates, id);
    } catch (error) {
      if (id !== requestId.current) return;

      setStatus("error");
      setFailureMessage(locationFailureMessage(error));
    }
  }, [fetchAt]);

  /*
    恢复本机记忆：有授权记录与四舍五入后的坐标时直接读当地天气，不再调用浏览器定位。
    读取过程不弹任何窗口；失败时走与点击失败一致的回退路径。
  */
  React.useEffect(() => {
    if (!hasRememberedGeolocationGrant()) return;

    const coordinates = readRememberedCoordinates();
    if (coordinates === null) return;

    const id = ++requestId.current;

    /*
      不在此处置「正在定位」：恢复记忆不弹窗，读取结果通常在一次渲染之内到达；
      在 effect 里同步改状态会多一次级联渲染，而状态指示只在用户打开面板时才可见。
    */
    void fetchAt(coordinates, id);
  }, [fetchAt]);

  function handleOpenChange(next: boolean): void {
    setOpen(next);

    if (!next || local !== null || status === "locating") return;

    void startLocate();
  }

  return (
    <FrontLocationProvider>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          className={TRIGGER_CLASSES}
          aria-label={`天气：${current.location.name} ${current.text ?? ""} ${formatTemperature(current.temperature)}，打开详情`}
        >
          <WeatherIcon code={current.icon} className="size-4" tone />
          <span className="text-xs font-semibold tabular-nums">
            {formatTemperature(current.temperature)}
          </span>
        </PopoverTrigger>

        <PopoverContent
          align="end"
          sideOffset={8}
          aria-label="天气详情"
          className={PANEL_CLASSES}
        >
          {status === "locating" ? (
            <p
              aria-live="polite"
              className="flex items-center gap-1.5 text-[11px] text-muted-foreground"
            >
              <Loader2Icon className="size-3 animate-spin" aria-hidden />
              正在获取位置与当地天气……
            </p>
          ) : null}

          {status === "error" && failureMessage !== null ? (
            <div className="rounded-md bg-muted/40 p-2" aria-live="polite">
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {failureMessage}
              </p>
              <button
                type="button"
                onClick={() => void startLocate()}
                className="mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <RefreshCwIcon className="size-3" aria-hidden />
                重新定位
              </button>
            </div>
          ) : null}

          <WeatherDetails
            snapshot={current}
            onRefresh={() => void startLocate()}
            refreshing={status === "locating"}
            allowRefresh={false}
            updatedLabel={local?.updatedLabel ?? updatedLabel}
          />
        </PopoverContent>
      </Popover>
    </FrontLocationProvider>
  );
}
