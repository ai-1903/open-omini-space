import { WeatherWidget } from "@/components/weather/weather-widget";
import { CLOUD_SETTING_KEYS } from "@/lib/cloud/settings";
import { getTimeContext } from "@/lib/site-settings";
import { getSettingValue } from "@/lib/services/settings";
import { readCachedWeather } from "@/lib/services/weather";
import { formatTime } from "@/lib/time";

/**
 * 仪表盘的天气位。
 *
 * 服务端组件：默认城市的天气先读好之后把可序列化的结果交给客户端组件，密钥不进
 * 浏览器。客户端挂载后若「跟随浏览器位置」开着，会经位置网关申请定位，再用当前
 * 坐标调用本站天气端点；失败时回退到服务端给出的默认城市读数。
 *
 * 由概览页放进 `Suspense` —— 上游最慢要等若干次 8 秒请求，不能挡住概览其它模块。
 *
 * 更新时间在服务端按站点时区格式化后传入：客户端自行格式化会因浏览器时区不同，
 * 在服务端渲染与水合后得到两份文本。
 */
export async function WeatherSlot({ enabled }: { enabled: boolean }) {
  if (!enabled) return null;

  const [result, useBrowserLocation] = await Promise.all([
    readCachedWeather(),
    getSettingValue<boolean>(
      CLOUD_SETTING_KEYS.weather.browserLocation,
      true,
    ),
  ]);

  let updatedLabel: string | null = null;
  if (result.ok) {
    const time = await getTimeContext();
    updatedLabel = `更新于 ${formatTime(new Date(result.data.updatedAt), time)}`;
  }

  return (
    <WeatherWidget
      result={result}
      updatedLabel={updatedLabel}
      useBrowserLocation={useBrowserLocation}
      allowRefresh
    />
  );
}
