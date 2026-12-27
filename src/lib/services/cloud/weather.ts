import "server-only";

import { createHash, createPrivateKey, sign as signBytes } from "node:crypto";

import { APP_ORIGIN_HEADER, WEATHER_APP_ID } from "@/lib/cloud/app-id";
import {
  CLOUD_SETTING_KEYS,
  CLOUD_WEATHER_DEFAULTS,
  QWEATHER_API_HOST_SUFFIX,
} from "@/lib/cloud/settings";
import {
  WEATHER_ERROR_MESSAGES,
  type WeatherAir,
  type WeatherErrorCode,
  type WeatherForecastDay,
  type WeatherIndex,
  type WeatherMinutelyPoint,
  type WeatherResult,
  type WeatherSnapshot,
  type WeatherWarning,
} from "@/lib/cloud/weather";
import { fetchCloudJson, joinUrl } from "@/lib/services/cloud/http";
import { getSettingValue } from "@/lib/services/settings";

/**
 * 和风天气读取。
 *
 * 和风天气已把 API KEY 逐步淘汰，凭据改用 Ed25519 签名的 JWT：私钥与开发者 ID、
 * 项目 ID、凭据 ID 只在服务端读取，每个请求现签一枚短时令牌（缓存到过期前）。
 * 请求头只出现 `Authorization: Bearer`，不进入返回值与日志。
 *
 * 接口地址使用控制台分配的 API Host（每个账号唯一），不再使用公共域名。
 * 失败按依赖问题分类：未启用、未配置凭据、配置无效、上游拒绝、超时、形状损坏。
 * 上游返回形状逐字段校验，不以「JSON 可解析」认定成功。
 */

/** JWT 有效期。和风天气允许最长 24 小时，服务端取 15 分钟以缩小泄露窗口。 */
const QWEATHER_TOKEN_TTL_SECONDS = 900;

type QWeatherTokenCache = {
  fingerprint: string;
  token: string;
  refreshAt: number;
};

let tokenCache: QWeatherTokenCache | null = null;

/** 浏览器定位坐标。经纬度必须来自本机授权，调用方负责先过位置网关。 */
export type WeatherCoordinates = {
  latitude: number;
  longitude: number;
};

type ResolvedLocation = {
  id: string;
  name: string;
};

type LocationCacheEntry = {
  value: ResolvedLocation;
  expiresAt: number;
};

/** 坐标到 LocationID 的短期缓存：同一次浏览内的重复打开不必反复请求 GeoAPI。 */
const locationCache = new Map<string, LocationCacheEntry>();
const LOCATION_CACHE_TTL_MS = 10 * 60 * 1000;

export async function getWeatherSnapshot(input?: {
  coordinates?: WeatherCoordinates;
}): Promise<WeatherResult> {
  const enabled = await getSettingValue<boolean>(
    CLOUD_SETTING_KEYS.weather.enabled,
    false,
    (value) => (typeof value === "boolean" ? value : undefined),
  );

  if (!enabled) {
    return fail("not-enabled");
  }

  const [
    apiHostRaw,
    developerId,
    projectId,
    credentialId,
    privateKey,
    location,
    locationName,
  ] = await Promise.all([
    readString(CLOUD_SETTING_KEYS.weather.apiHost, ""),
    readString(CLOUD_SETTING_KEYS.weather.developerId, ""),
    readString(CLOUD_SETTING_KEYS.weather.projectId, ""),
    readString(CLOUD_SETTING_KEYS.weather.credentialId, ""),
    readString(CLOUD_SETTING_KEYS.weather.privateKey, ""),
    readString(CLOUD_SETTING_KEYS.weather.location, CLOUD_WEATHER_DEFAULTS.location),
    readString(
      CLOUD_SETTING_KEYS.weather.locationName,
      CLOUD_WEATHER_DEFAULTS.locationName,
    ),
  ]);

  if (
    apiHostRaw === null ||
    developerId === null ||
    projectId === null ||
    credentialId === null ||
    privateKey === null
  ) {
    return fail("not-configured");
  }

  const apiHost = normalizeApiHost(apiHostRaw);
  if (apiHost === null) {
    return fail("invalid-config");
  }

  const token = qweatherToken({
    developerId,
    projectId,
    credentialId,
    privateKey,
  });

  if (token === null) {
    return fail("invalid-config");
  }

  const target = location === null || location === "" ? "101010100" : location;
  const name = locationName === null || locationName === "" ? target : locationName;
  const headers = {
    authorization: `Bearer ${token}`,
    [APP_ORIGIN_HEADER]: WEATHER_APP_ID,
  };

  /*
    浏览器定位优先：先用和风天气的 GeoAPI 把经纬度反查成 LocationID，
    再用该 LocationID 读取天气。GeoAPI 属于气象账号本身，不依赖地图集成。
    反查失败时回退默认城市，不把定位失败升级为天气不可用。
  */
  const resolved =
    input?.coordinates === undefined
      ? null
      : await resolveLocation(apiHost, headers, input.coordinates);
  const resolvedTarget = resolved?.id ?? target;
  const resolvedName = resolved?.name ?? name;

  const [nowResponse, forecast, minutely, air, warnings, indices] =
    await Promise.all([
      fetchCloudJson({
        url: withQuery(joinUrl(apiHost, "v7/weather/now"), {
          location: resolvedTarget,
        }),
        headers,
      }),
      readEndpoint(apiHost, "v7/weather/10d", resolvedTarget, headers),
      readEndpoint(apiHost, "v7/minutely/5m", resolvedTarget, headers),
      readEndpoint(apiHost, "v7/air/now", resolvedTarget, headers),
      readEndpoint(apiHost, "v7/warning/now", resolvedTarget, headers),
      readEndpoint(apiHost, "v7/indices/1d", resolvedTarget, headers, {
        type: "0",
      }),
    ]);

  if (!nowResponse.ok) {
    return fail(mapFailure(nowResponse.code));
  }

  const current = parseQWeatherNow(nowResponse.data);
  if (current === null) {
    return fail("malformed-response");
  }

  const forecastDays =
    forecast === null ? null : parseQWeatherForecast(forecast);
  const shortForecast =
    forecastDays === null
      ? await readEndpoint(apiHost, "v7/weather/3d", resolvedTarget, headers)
      : null;
  const finalForecast =
    forecastDays ??
    (shortForecast === null ? null : parseQWeatherForecast(shortForecast));
  const minutelyResult = minutely === null ? null : parseMinutely(minutely);
  const airResult = air === null ? null : parseAir(air);
  const warningsResult =
    warnings === null ? null : parseWarnings(warnings);
  const indicesResult = indices === null ? null : parseIndices(indices);

  const snapshot: WeatherSnapshot = {
    location: { id: resolvedTarget, name: resolvedName },
    observedAt: current.observedAt,
    temperature: current.temperature,
    feelsLike: current.feelsLike,
    text: current.text,
    icon: current.icon,
    humidity: current.humidity,
    windDirection: current.windDirection,
    windScale: current.windScale,
    provider: "qweather",
    updatedAt: new Date().toISOString(),
    ...(finalForecast === null ? {} : { forecast: finalForecast }),
    ...(minutelyResult === null
      ? {}
      : {
          minutely: minutelyResult.points,
          minutelySummary: minutelyResult.summary,
        }),
    ...(airResult === null ? {} : { air: airResult }),
    ...(warningsResult === null ? {} : { warnings: warningsResult }),
    ...(indicesResult === null ? {} : { indices: indicesResult }),
  };

  return { ok: true, data: snapshot };
}

/** 通用端点读取：失败时返回 null，单项失败不拖垮实时读数。 */
async function readEndpoint(
  apiHost: string,
  path: string,
  location: string,
  headers: Record<string, string>,
  extraQuery: Record<string, string> = {},
): Promise<unknown | null> {
  const response = await fetchCloudJson({
    url: withQuery(joinUrl(apiHost, path), { location, ...extraQuery }),
    headers,
  });

  return response.ok ? response.data : null;
}

type MinutelyResult = {
  points: WeatherMinutelyPoint[];
  summary: string | null;
};

function parseMinutely(data: unknown): MinutelyResult | null {
  if (!isRecord(data) || data.code !== "200") return null;
  if (!Array.isArray(data.minutely)) return null;

  const points = data.minutely.flatMap((entry): WeatherMinutelyPoint[] => {
    if (!isRecord(entry)) return [];

    const time = asString(entry.fxTime);
    if (time === null) return [];

    return [
      {
        time,
        precip: asNumber(entry.precip),
        type: asString(entry.type),
      },
    ];
  });

  return { points: points.slice(0, 24), summary: asString(data.summary) };
}

function parseAir(data: unknown): WeatherAir | null {
  if (!isRecord(data) || data.code !== "200") return null;
  if (!isRecord(data.now)) return null;

  return {
    aqi: asNumber(data.now.aqi),
    category: asString(data.now.category),
    pm2p5: asNumber(data.now.pm2p5),
    pm10: asNumber(data.now.pm10),
  };
}

function parseWarnings(data: unknown): WeatherWarning[] | null {
  if (!isRecord(data) || data.code !== "200") return null;
  if (!Array.isArray(data.warning)) return null;

  return data.warning.flatMap((entry): WeatherWarning[] => {
    if (!isRecord(entry)) return [];

    const title = asString(entry.title);
    if (title === null) return [];

    return [
      {
        title,
        typeName: asString(entry.typeName),
        level: asString(entry.level),
        text: asString(entry.text),
      },
    ];
  });
}

function parseIndices(data: unknown): WeatherIndex[] | null {
  if (!isRecord(data) || data.code !== "200") return null;
  if (!Array.isArray(data.daily)) return null;

  return data.daily
    .flatMap((entry): WeatherIndex[] => {
      if (!isRecord(entry)) return [];

      const name = asString(entry.name);
      if (name === null) return [];

      return [
        {
          name,
          category: asString(entry.category),
          text: asString(entry.text),
        },
      ];
    })
    .slice(0, 6);
}

/**
 * 经纬度反查 LocationID。
 *
 * 调用和风天气 GeoAPI 的城市搜索端点：location 传「经度,纬度」，取第一条结果的 id。
 * 展示名优先用上级行政区（adm2），避免将「东城」等区级名称当作城市；缺少 adm2 时
 * 退回结果自身的 name。该端点属于气象账号，不依赖地图集成。
 */
async function resolveLocation(
  apiHost: string,
  headers: Record<string, string>,
  coordinates: WeatherCoordinates,
): Promise<ResolvedLocation | null> {
  const { latitude, longitude } = coordinates;

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  const key = `${longitude.toFixed(2)},${latitude.toFixed(2)}`;
  const cached = locationCache.get(key);
  const now = Date.now();

  if (cached !== undefined && cached.expiresAt > now) {
    return cached.value;
  }

  const response = await fetchCloudJson({
    url: withQuery(joinUrl(apiHost, "geo/v2/city/lookup"), {
      location: key,
      number: "1",
      lang: "zh",
    }),
    headers,
  });

  if (!response.ok || !isRecord(response.data)) return null;
  if (response.data.code !== "200") return null;
  if (!Array.isArray(response.data.location)) return null;

  const first = response.data.location[0];
  if (!isRecord(first)) return null;

  const id = asString(first.id);
  if (id === null || id === "") return null;

  const admin = asString(first.adm2);
  const fallbackName = asString(first.name) ?? id;
  const value: ResolvedLocation = {
    id,
    name: admin ?? fallbackName,
  };

  locationCache.set(key, { value, expiresAt: now + LOCATION_CACHE_TTL_MS });

  return value;
}

/** 校验并归一化 API Host；只接受 https 且域名落在和风天气的 Host 后缀下。 */
function normalizeApiHost(raw: string): string | null {
  const candidate = raw.includes("://") ? raw : `https://${raw}`;

  try {
    const url = new URL(candidate);

    if (url.protocol !== "https:") return null;
    if (!url.hostname.endsWith(QWEATHER_API_HOST_SUFFIX)) return null;

    return url.origin;
  } catch {
    return null;
  }
}

/**
 * 生成并缓存 JWT。指纹由凭据四项算出；任一配置变化都会使旧缓存失效。
 *
 * 返回 null 表示私钥无法解析或不是 Ed25519 私钥，调用方按配置无效处理。
 */
function qweatherToken(input: {
  developerId: string;
  projectId: string;
  credentialId: string;
  privateKey: string;
}): string | null {
  const fingerprint = createHash("sha256")
    .update(
      [
        input.credentialId,
        input.developerId,
        input.projectId,
        input.privateKey,
      ].join("\n"),
    )
    .digest("hex");

  const nowMs = Date.now();

  if (
    tokenCache !== null &&
    tokenCache.fingerprint === fingerprint &&
    tokenCache.refreshAt > nowMs
  ) {
    return tokenCache.token;
  }

  let privateKey;

  try {
    privateKey = createPrivateKey({
      key: decodeEd25519Pkcs8(input.privateKey),
      format: "der",
      type: "pkcs8",
    });
  } catch {
    return null;
  }

  if (privateKey.asymmetricKeyType !== "ed25519") return null;

  const iat = Math.floor(nowMs / 1000) - 30;
  const exp = iat + QWEATHER_TOKEN_TTL_SECONDS;
  const header = base64Url(
    JSON.stringify({ alg: "EdDSA", kid: input.credentialId }),
  );
  const payload = base64Url(
    JSON.stringify({
      iss: input.developerId,
      sub: input.projectId,
      iat,
      exp,
    }),
  );
  const unsigned = `${header}.${payload}`;
  const signature = signBytes(
    null,
    Buffer.from(unsigned, "utf8"),
    privateKey,
  ).toString("base64url");
  const token = `${unsigned}.${signature}`;

  tokenCache = {
    fingerprint,
    token,
    refreshAt: exp * 1000 - 60_000,
  };

  return token;
}

/**
 * 将控制台生成的 Ed25519 私钥解码为 PKCS#8 DER。
 *
 * 设置页的密钥控件是单行输入，浏览器粘贴会去掉换行；因此同时接受完整 PEM 与
 * 仅 base64 主体的写法。
 */
function decodeEd25519Pkcs8(raw: string): Buffer {
  const body = raw.includes("BEGIN")
    ? raw.replace(/-----[^-]+-----/g, "")
    : raw;
  const compact = body.replace(/\s+/g, "");

  if (compact === "" || /[^A-Za-z0-9+/=]/.test(compact)) {
    throw new Error("私钥格式无效。");
  }

  return Buffer.from(compact, "base64");
}

function base64Url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function withQuery(url: string, query: Record<string, string>): string {
  const target = new URL(url);
  for (const [key, value] of Object.entries(query)) {
    target.searchParams.set(key, value);
  }
  return target.toString();
}

/** 读字符串配置；库中缺行或为空时使用注册表默认值。 */
async function readString(key: string, fallback: string): Promise<string | null> {
  const value = await getSettingValue<string>(
    key,
    fallback,
    (candidate) => (typeof candidate === "string" ? candidate : undefined),
  );

  return value === "" ? null : value;
}

function fail(code: WeatherErrorCode): WeatherResult {
  return { ok: false, code, message: WEATHER_ERROR_MESSAGES[code] };
}

function mapFailure(
  code: "invalid-config" | "timeout" | "upstream-unavailable" | "upstream-rejected" | "malformed-response",
): WeatherErrorCode {
  if (code === "invalid-config") return "invalid-config";
  if (code === "timeout") return "timeout";
  if (code === "upstream-rejected") return "upstream-rejected";
  if (code === "malformed-response") return "malformed-response";
  return "upstream-unavailable";
}

type QWeatherNow = {
  observedAt: string | null;
  temperature: number | null;
  feelsLike: number | null;
  text: string | null;
  icon: string | null;
  humidity: number | null;
  windDirection: string | null;
  windScale: string | null;
};

function parseQWeatherNow(data: unknown): QWeatherNow | null {
  if (!isRecord(data)) return null;
  if (data.code !== "200") return null;

  const now = data.now;
  if (!isRecord(now)) return null;

  return {
    observedAt: asString(now.obsTime),
    temperature: asNumber(now.temp),
    feelsLike: asNumber(now.feelsLike),
    text: asString(now.text),
    icon: asString(now.icon),
    humidity: asNumber(now.humidity),
    windDirection: asString(now.windDir),
    windScale: asString(now.windScale),
  };
}

function parseQWeatherForecast(data: unknown): WeatherForecastDay[] | null {
  if (!isRecord(data)) return null;
  if (data.code !== "200") return null;
  if (!Array.isArray(data.daily)) return null;

  return data.daily.flatMap((entry): WeatherForecastDay[] => {
    if (!isRecord(entry)) return [];

    const date = asString(entry.fxDate);
    if (date === null) return [];

    return [
      {
        date,
        textDay: asString(entry.textDay),
        textNight: asString(entry.textNight),
        iconDay: asString(entry.iconDay),
        tempMax: asNumber(entry.tempMax),
        tempMin: asNumber(entry.tempMin),
      },
    ];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** 和风天气把数值写成字符串。只接受有限数字，避免把异常值当读数。 */
function asNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value !== "string" || value === "") return null;

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
