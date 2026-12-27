import { SiteWeatherWidget } from "@/components/weather/site-weather-widget";
import { getTimeContext } from "@/lib/site-settings";
import { readCachedWeather } from "@/lib/services/weather";
import { formatTime } from "@/lib/time";

/**
 * 前台页头的当前天气。
 *
 * 服务端组件：读取按十五分钟窗口缓存的默认城市天气，把可序列化结果交给客户端
 * 组件。默认城市的读数先铺在页头上；浏览器里的定位、当地天气与授权记忆由
 * `site-weather-widget.tsx` 负责。
 */
export async function SiteWeatherBadge() {
  const result = await readCachedWeather();

  if (!result.ok) return null;

  const time = await getTimeContext();
  const updatedLabel = `更新于 ${formatTime(new Date(result.data.updatedAt), time)}`;

  return (
    <SiteWeatherWidget snapshot={result.data} updatedLabel={updatedLabel} />
  );
}
