"use server";

import type { WeatherResult, WeatherSnapshot } from "@/lib/cloud/weather";
import { fail, type ActionResult } from "@/lib/errors";
import { consumeRateLimit, rateLimitBucket } from "@/lib/identity/rate-limits";
import { readVisitorIdentity } from "@/lib/security/context";
import { getWeatherSnapshot } from "@/lib/services/cloud/weather";

/**
 * 前台页头的当地天气。
 *
 * 前台访客不具备后台会话，不能走 `/api/cloud/weather`（该路由要求编辑权限，返回里
 * 还会携带完整读数之外的诊断信息）。本动作是前台唯一入口：只接收浏览器定位得到的
 * 坐标，校验之后交给与仪表盘同一个服务函数，返回公开的天气形状。
 *
 * 缓存：坐标按 0.01 度四舍五入做缓存键（约 1 公里量级），同一片区域的访客共用一次上游
 * 请求，缓存 15 分钟。缓存位于进程内存：多容器部署时各实例各存一份，可能各自向上游
 * 发起一次请求。该上限可接受，因为只影响外部请求次数，不影响返回内容。
 *
 * 限流：匿名入口必须限流。计数走 `lib/identity/rate-limits` 的共享库表（与搜索、
 * 友链申请同一套），因此多个容器共用同一份计数；进程内存只放天气缓存，不放计数。
 * 按网段与服务器总量两档：前者挡单个出口反复触发定位，后者挡总量把上游配额打满。
 *
 * 日志：本动作不写日志。坐标、城市与请求细节都不进日志，避免把访客位置写进运维数据。
 */

/** 缓存时长：与前台页头默认城市读数的窗口一致。 */
const CACHE_TTL_MS = 15 * 60 * 1000;

/** 缓存条目上限。超过时丢弃最早写入的一条，避免无界增长。 */
const CACHE_MAX_ENTRIES = 200;

/** 坐标四舍五入到小数点后两位：0.01 度。 */
const COORDINATE_STEP = 100;

/** 限流窗口：一小时。定量测量参照友链申请的档位，天气是更轻的读取。 */
const RATE_WINDOW_MS = 60 * 60 * 1000;

/** 一个网段在一小时内最多取几次当地天气。 */
const RATE_IP_LIMIT = 30;

/** 服务器总量在一小时内最多取几次当地天气。 */
const RATE_SERVER_LIMIT = 300;

type CacheEntry = {
  result: WeatherResult;
  expiresAt: number;
};

/** 键是四舍五入到两位小数的坐标对，值是同一区域最近一次成功读数。 */
const snapshotCache = new Map<string, CacheEntry>();

function isConfigurationError(result: WeatherResult): boolean {
  if (result.ok) return false;

  return (
    result.code === "not-enabled" ||
    result.code === "not-configured" ||
    result.code === "invalid-config"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 读取一个坐标：必须是有限数值，且落在该轴允许的范围内。 */
function readCoordinate(value: unknown, limit: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < -limit || value > limit) return null;

  return value;
}

function weatherActionResult(result: WeatherResult): ActionResult<WeatherSnapshot> {
  if (result.ok) return result;
  return {
    ...fail("UNKNOWN", result.message),
    upstream: { code: result.code, message: result.message },
  };
}

/**
 * 读当前访客的网段并记一次限流。
 *
 * `readVisitorIdentity` 在请求上下文之外会抛错（例如探针直接调用本动作）；此时降级为
 * 只记服务器档，而不是放行，取舍与友链申请一致。
 */
async function consumeRate(): Promise<
  { allowed: true } | { allowed: false; retryAfterSeconds: number }
> {
  let ipBucket: string | null = null;

  try {
    const identity = await readVisitorIdentity("site");
    ipBucket = identity.ipBucket;
  } catch {
    // 不在请求里：服务器档仍然生效，见上。
  }

  const checks: { bucket: string; limit: number }[] = [];

  if (ipBucket !== null) {
    checks.push({
      bucket: rateLimitBucket("front-weather", "ip", ipBucket),
      limit: RATE_IP_LIMIT,
    });
  }

  checks.push({
    bucket: rateLimitBucket("front-weather", "server", "all"),
    limit: RATE_SERVER_LIMIT,
  });

  let resetAt: Date | null = null;

  for (const check of checks) {
    const verdict = await consumeRateLimit({
      bucketKey: check.bucket,
      limit: check.limit,
      windowMs: RATE_WINDOW_MS,
    });

    if (verdict.allowed) continue;
    if (resetAt === null || verdict.resetAt > resetAt) resetAt = verdict.resetAt;
  }

  if (resetAt === null) return { allowed: true };

  return {
    allowed: false,
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((resetAt.getTime() - Date.now()) / 1000),
    ),
  };
}

/**
 * 取一个坐标位置的天气。
 *
 * 入参来自客户端，必须按不可信数据校验：形状、数值类型与经纬度范围都核一遍，
 * 不把 `as` 当作校验。合法时按四舍五入后的坐标命中缓存；未命中的请求走与仪表盘同一
 * 个服务函数，气象服务的失败分类保留在 upstream.code，文案沿用原有提示。
 */
export async function requestFrontWeather(
  input: { with: { latitude: number; longitude: number } },
): Promise<ActionResult<WeatherSnapshot>> {
  if (!isRecord(input) || !isRecord(input.with)) return fail("VALIDATION", "请求参数无效。");

  const latitude = readCoordinate(input.with.latitude, 90);
  const longitude = readCoordinate(input.with.longitude, 180);

  if (latitude === null || longitude === null) {
    return fail("VALIDATION", "定位坐标无效。");
  }

  const rate = await consumeRate();

  if (!rate.allowed) {
    const minutes = Math.max(1, Math.ceil(rate.retryAfterSeconds / 60));

    return fail("RATE_LIMITED", `获取当地天气过于频繁，请等 ${minutes} 分钟后再试。`);
  }

  const key = `${Math.round(latitude * COORDINATE_STEP)}:${Math.round(longitude * COORDINATE_STEP)}`;
  const now = Date.now();
  const cached = snapshotCache.get(key);

  if (cached !== undefined && cached.expiresAt > now) return weatherActionResult(cached.result);

  const result = await getWeatherSnapshot({ coordinates: { latitude, longitude } });

  if (!isConfigurationError(result)) {
    snapshotCache.set(key, { result, expiresAt: now + CACHE_TTL_MS });

    if (snapshotCache.size > CACHE_MAX_ENTRIES) {
      const oldest = snapshotCache.keys().next();

      if (!oldest.done) snapshotCache.delete(oldest.value);
    }
  }

  return weatherActionResult(result);
}
