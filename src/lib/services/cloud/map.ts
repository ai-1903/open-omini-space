import "server-only";

import { createHash } from "node:crypto";

import { APP_ORIGIN_HEADER, CLOUD_APP_ID } from "@/lib/cloud/app-id";
import {
  CLOUD_MAP_DEFAULTS,
  CLOUD_SETTING_KEYS,
  MAP_PROVIDER_DEFAULT_BASE_URLS,
  MAP_PROVIDERS,
} from "@/lib/cloud/settings";
import {
  MAP_ERROR_MESSAGES,
  type LocationMapPlace,
  type LocationMapQuery,
  type LocationMapResult,
  type MapErrorCode,
  type MapProviderId,
  type MapResult,
} from "@/lib/location/map";
import { fetchCloudJson, joinUrl } from "@/lib/services/cloud/http";
import { getSettingValue } from "@/lib/services/settings";
import { APP_VERSION } from "@/lib/version";
import { PROJECT_NAME } from "@/lib/brand";

/**
 * 地图服务（OpenMap 与高德地图）。
 *
 * 位置网关把查询转至本模块执行：浏览器只带来源 App ID 调本站端点，密钥与上游地址只在
 * 服务端出现。两家服务的响应形状不同，解析与错误分类都在本模块收口。
 *
 * OpenMap 使用 Nominatim 公共实例。该实例要求请求方提供可识别的 User-Agent，因此
 * 每次请求都带产品名与版本号；不发送站点私有地址。
 */
export async function queryMap(
  input: LocationMapQuery,
): Promise<MapResult> {
  const validated = validateQuery(input);
  if (validated === null) {
    return failure("invalid-request");
  }

  const enabled = await getSettingValue<boolean>(
    CLOUD_SETTING_KEYS.map.enabled,
    false,
    (value) => (typeof value === "boolean" ? value : undefined),
  );

  if (!enabled) return failure("not-enabled");

  const [providerRaw, apiKey, securityKey] = await Promise.all([
    readString(CLOUD_SETTING_KEYS.map.provider, CLOUD_MAP_DEFAULTS.provider),
    readString(CLOUD_SETTING_KEYS.map.apiKey, ""),
    readString(CLOUD_SETTING_KEYS.map.securityKey, CLOUD_MAP_DEFAULTS.securityKey),
  ]);

  const provider = resolveProvider(providerRaw);
  if (provider === null) return failure("invalid-request");

  /* 接口主机由所选服务决定，站主不需要填写，也无法填错。 */
  const baseUrl = MAP_PROVIDER_DEFAULT_BASE_URLS[provider];

  if (provider === "amap" && (apiKey === null || apiKey === "")) {
    return failure("not-configured");
  }

  /*
    高德 2021-12 之后申请的 Web 服务 Key 必须与「安全密钥」配对。只有 Key 时请求
    必然返回 INVALID_USER_SCODE，因此在出网之前按配置错误返回，不浪费一次必然失败的
    请求，也给站主一条能直接照做的提示。
  */
  if (provider === "amap" && (securityKey === null || securityKey === "")) {
    return failure("missing-security-key");
  }

  return provider === "amap"
    ? queryAmap(validated, baseUrl, apiKey ?? "", securityKey ?? "")
    : queryOpenMap(validated, baseUrl);
}

function validateQuery(input: LocationMapQuery): LocationMapQuery | null {
  if (typeof input !== "object" || input === null) return null;

  switch (input.kind) {
    case "reverse": {
      if (
        typeof input.latitude !== "number" ||
        typeof input.longitude !== "number" ||
        !Number.isFinite(input.latitude) ||
        !Number.isFinite(input.longitude) ||
        input.latitude < -90 ||
        input.latitude > 90 ||
        input.longitude < -180 ||
        input.longitude > 180
      ) {
        return null;
      }

      return {
        kind: "reverse",
        latitude: input.latitude,
        longitude: input.longitude,
      };
    }
    case "geocode": {
      if (typeof input.address !== "string") return null;
      const address = input.address.trim();
      if (address === "" || address.length > 200) return null;
      return { kind: "geocode", address };
    }
    case "place": {
      if (typeof input.query !== "string") return null;
      const query = input.query.trim();
      if (query === "" || query.length > 120) return null;
      return { kind: "place", query };
    }
    default:
      return null;
  }
}

function resolveProvider(value: string | null): MapProviderId | null {
  if (value === null) return CLOUD_MAP_DEFAULTS.provider;
  return MAP_PROVIDERS.find((provider) => provider.value === value)?.value ?? null;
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

function failure(code: MapErrorCode): MapResult {
  return { ok: false, code, message: MAP_ERROR_MESSAGES[code] };
}

function mapFailure(
  code: "invalid-config" | "timeout" | "upstream-unavailable" | "upstream-rejected" | "malformed-response",
): MapErrorCode {
  if (code === "invalid-config") return "invalid-request";
  if (code === "timeout") return "timeout";
  if (code === "upstream-rejected") return "upstream-rejected";
  if (code === "malformed-response") return "malformed-response";
  return "upstream-unavailable";
}

/* OpenMap（Nominatim） */

async function queryOpenMap(
  query: LocationMapQuery,
  baseUrl: string,
): Promise<MapResult> {
  const url =
    query.kind === "reverse"
      ? reverseUrl(baseUrl, query.latitude, query.longitude)
      : searchUrl(
          baseUrl,
          query.kind === "geocode" ? query.address : query.query,
        );

  const response = await fetchCloudJson({
    url,
    headers: {
      [APP_ORIGIN_HEADER]: CLOUD_APP_ID,
      "user-agent": `${PROJECT_NAME.replace(/\s+/g, "-")}/${APP_VERSION}`,
    },
  });

  if (!response.ok) return failure(mapFailure(response.code));

  const places =
    query.kind === "reverse"
      ? parseNominatimReverse(response.data)
      : parseNominatimSearch(response.data);

  if (places === null) return failure("malformed-response");

  return okResult("openmap", places);
}

function searchUrl(baseUrl: string, text: string): string {
  const url = new URL(joinUrl(baseUrl, "search"));
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "5");
  url.searchParams.set("q", text);
  return url.toString();
}

function reverseUrl(baseUrl: string, latitude: number, longitude: number): string {
  const url = new URL(joinUrl(baseUrl, "reverse"));
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", String(latitude));
  url.searchParams.set("lon", String(longitude));
  url.searchParams.set("zoom", "18");
  return url.toString();
}

function parseNominatimSearch(data: unknown): LocationMapPlace[] | null {
  if (!Array.isArray(data)) return null;

  return data.flatMap((entry): LocationMapPlace[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const item = entry as Record<string, unknown>;

    const latitude = asNumber(item.lat);
    const longitude = asNumber(item.lon);
    const name = asString(item.display_name) ?? asString(item.name);
    if (latitude === null || longitude === null || name === null) return [];

    const id =
      item.place_id === undefined ? `${latitude},${longitude}` : String(item.place_id);

    return [
      {
        id,
        name,
        address: asString(item.display_name),
        latitude,
        longitude,
      },
    ];
  });
}

function parseNominatimReverse(data: unknown): LocationMapPlace[] | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;

  const latitude = asNumber(record.lat);
  const longitude = asNumber(record.lon);
  const name = asString(record.display_name);
  if (latitude === null || longitude === null || name === null) return [];

  return [
    {
      id: record.place_id === undefined ? `${latitude},${longitude}` : String(record.place_id),
      name,
      address: name,
      latitude,
      longitude,
    },
  ];
}

/* 高德地图 */

async function queryAmap(
  query: LocationMapQuery,
  baseUrl: string,
  apiKey: string,
  securityKey: string,
): Promise<MapResult> {
  const common = { key: apiKey, output: "JSON" };

  if (query.kind === "reverse") {
    const url = signedAmapUrl(joinUrl(baseUrl, "v3/geocode/regeo"), {
      location: `${query.longitude},${query.latitude}`,
      extensions: "base",
      ...common,
    }, securityKey);

    const response = await fetchCloudJson({
      url,
      headers: { [APP_ORIGIN_HEADER]: CLOUD_APP_ID },
    });

    if (!response.ok) return failure(mapFailure(response.code));
    if (!isAmapSuccess(response.data)) return failure(classifyAmapFailure(response.data));

    return okResult("amap", parseAmapReverse(response.data, query));
  }

  if (query.kind === "geocode") {
    const url = signedAmapUrl(joinUrl(baseUrl, "v3/geocode/geo"), {
      address: query.address,
      ...common,
    }, securityKey);

    const response = await fetchCloudJson({
      url,
      headers: { [APP_ORIGIN_HEADER]: CLOUD_APP_ID },
    });

    if (!response.ok) return failure(mapFailure(response.code));
    if (!isAmapSuccess(response.data)) return failure(classifyAmapFailure(response.data));

    return okResult("amap", parseAmapGeocode(response.data));
  }

  const url = signedAmapUrl(joinUrl(baseUrl, "v3/place/text"), {
    keywords: query.query,
    ...common,
  }, securityKey);

  const response = await fetchCloudJson({
    url,
    headers: { [APP_ORIGIN_HEADER]: CLOUD_APP_ID },
  });

  if (!response.ok) return failure(mapFailure(response.code));
  if (!isAmapSuccess(response.data)) return failure("upstream-rejected");

  return okResult("amap", parseAmapPois(response.data));
}

function withParams(url: string, params: Record<string, string>): string {
  const target = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, value);
  }
  return target.toString();
}

function isAmapSuccess(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  return (data as Record<string, unknown>).status === "1";
}

/**
 * 高德 Web 服务数字签名。
 *
 * 官方规范：请求参数按参数名 ASCII 升序排序，拼成 `key=value&key=value`，末尾直接
 * 拼接安全密钥（无分隔符），取 MD5 的 32 位小写十六进制作为 `sig`。`sig` 本身不参与
 * 排序与计算。值按原始文本参与签名，URL 编码只发生在发送层。
 */
export function amapSignature(
  params: Readonly<Record<string, string>>,
  securityKey: string,
): string {
  const canonical = Object.keys(params)
    .filter((key) => key !== "sig")
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");

  return createHash("md5").update(`${canonical}${securityKey}`).digest("hex");
}

function signedAmapUrl(
  url: string,
  params: Record<string, string>,
  securityKey: string,
): string {
  return withParams(url, { ...params, sig: amapSignature(params, securityKey) });
}

/**
 * 高德的失败分类。
 *
 * `INVALID_USER_SCODE`（含 infocode 10009 一类）表示数字签名缺失或错误，与「Key
 * 本身无效」分开：前者可由站主补填安全密钥修好，后者要去控制台换 Key。
 */
function classifyAmapFailure(data: unknown): MapErrorCode {
  if (typeof data !== "object" || data === null) return "upstream-rejected";
  const record = data as Record<string, unknown>;
  const info = typeof record.info === "string" ? record.info.toUpperCase() : "";
  const infocode = typeof record.infocode === "string" ? record.infocode : "";

  if (
    info.includes("SCODE") ||
    info.includes("INVALID_USER_KEY") ||
    infocode === "10009" ||
    infocode === "10001" ||
    infocode === "10002"
  ) {
    return "invalid-security-key";
  }

  return "upstream-rejected";
}

function parseAmapGeocode(data: unknown): LocationMapPlace[] {
  if (!isRecord(data) || !Array.isArray(data.geocodes)) return [];

  return data.geocodes.flatMap((entry): LocationMapPlace[] => {
    if (!isRecord(entry)) return [];
    const coordinates = parseAmapLocation(entry.location);
    const name = asString(entry.formatted_address);
    if (coordinates === null || name === null) return [];

    return [
      {
        id: coordinates.id,
        name,
        address: name,
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
      },
    ];
  });
}

function parseAmapReverse(
  data: unknown,
  query: Extract<LocationMapQuery, { kind: "reverse" }>,
): LocationMapPlace[] {
  if (!isRecord(data) || !isRecord(data.regeocode)) return [];

  const name = asString(data.regeocode.formatted_address);
  if (name === null) return [];

  return [
    {
      id: `${query.longitude},${query.latitude}`,
      name,
      address: name,
      latitude: query.latitude,
      longitude: query.longitude,
    },
  ];
}

function parseAmapPois(data: unknown): LocationMapPlace[] {
  if (!isRecord(data) || !Array.isArray(data.pois)) return [];

  return data.pois.flatMap((entry): LocationMapPlace[] => {
    if (!isRecord(entry)) return [];
    const coordinates = parseAmapLocation(entry.location);
    const name = asString(entry.name);
    if (coordinates === null || name === null) return [];

    return [
      {
        id: asString(entry.id) ?? coordinates.id,
        name,
        address: asString(entry.address),
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
      },
    ];
  });
}

function parseAmapLocation(
  value: unknown,
): { latitude: number; longitude: number; id: string } | null {
  if (typeof value !== "string") return null;
  const [longitudeRaw, latitudeRaw] = value.split(",");
  const longitude = Number(longitudeRaw);
  const latitude = Number(latitudeRaw);

  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
    return null;
  }

  return { latitude, longitude, id: value };
}

/* 公共 */

function okResult(
  provider: MapProviderId,
  places: LocationMapPlace[],
): MapResult {
  const data: LocationMapResult = { provider, places };
  return { ok: true, data };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string" || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
