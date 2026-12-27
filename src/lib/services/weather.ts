import "server-only";

import {
  WEATHER_ERROR_MESSAGES,
  type WeatherResult,
} from "@/lib/cloud/weather";
import { getWeatherSnapshot } from "@/lib/services/cloud/weather";

/**
 * 仪表盘天气位读取。
 *
 * 请求、超时、形状校验与错误分类由云集成服务（`lib/services/cloud/weather.ts`）
 * 负责，本函数只做两件事：
 *
 *   1. 把未预期异常收敛成契约里的错误结果 —— 天气是概览页的一格，上游或配置读取
 *      抛错时不该让整页概览跟着失败。
 *   2. 给页面一个稳定的调用点：以后天气展示位置增加时，各调用方不需要各自包一层
 *      异常处理。
 *
 * 密钥只在服务端经过，返回值可序列化、不含密钥。
 */
export async function readWeather(): Promise<WeatherResult> {
  try {
    return await getWeatherSnapshot();
  } catch {
    return {
      ok: false,
      code: "upstream-unavailable",
      message: WEATHER_ERROR_MESSAGES["upstream-unavailable"],
    };
  }
}

/** 与四分之一点对齐的缓存窗口：00、15、30、45 分各刷新一次。 */
const WEATHER_CACHE_WINDOW_MS = 15 * 60 * 1000;

let cached: { result: WeatherResult; expiresAt: number } | null = null;

/** 下一个四分之一点；当前时刻落在边界上时也计入下一个窗口。 */
function nextWindowEnd(now: number): number {
  return Math.ceil((now + 1) / WEATHER_CACHE_WINDOW_MS) * WEATHER_CACHE_WINDOW_MS;
}

/**
 * 配置类错误不缓存：未启用、未配置、配置无效都只读本地设置，不访问上游，代价接近零；
 * 缓存起来反而会让站主改完配置后最多等十五分钟才看到前台出现天气。
 */
function isConfigurationError(result: WeatherResult): boolean {
  if (result.ok) return false;

  return (
    result.code === "not-enabled" ||
    result.code === "not-configured" ||
    result.code === "invalid-config"
  );
}

/**
 * 前台顶栏共用的天气读数。
 *
 * 站点页头是每个页面都会渲染的组件，不能每次请求都打外部接口。按四分之一点缓存
 * 十五分钟：窗口内所有页面读同一份结果，窗口边界后的首次请求才真正查询上游。
 * 上游失败同样缓存到窗口结束，避免故障期间每个页面都去试一次；配置类错误不缓存，
 * 理由见 `isConfigurationError`。
 */
export async function readCachedWeather(): Promise<WeatherResult> {
  const now = Date.now();

  if (cached !== null && cached.expiresAt > now) {
    return cached.result;
  }

  const result = await readWeather();

  cached = isConfigurationError(result)
    ? null
    : { result, expiresAt: nextWindowEnd(now) };

  return result;
}
