/**
 * 云集成的设置键、默认值与可选值。
 *
 * 与 `lib/settings/registry.ts` 的分工：注册表管「界面如何渲染一项」，本模块管
 * 「键叫什么、默认值是多少、有哪些合法取值」。服务端客户端与客户端网关都从本模块
 * 读键名，避免同一个字符串散落在多个调用点。
 *
 * 本模块是纯数据，不 import `server-only` / React / zod，可被客户端组件、服务端
 * 组件与脚本共同加载。
 */

import type { SelectOption } from "@/lib/settings/registry";

/** 三类外部集成。取值同时是设置键的一段与排序项的值，改动等于让已存顺序失效。 */
export const CLOUD_FEATURES = [
  {
    id: "weather",
    label: "集成气象",
    provider: "和风天气",
    description: "读取实时天气与短期预报。",
  },
  {
    id: "map",
    label: "集成地图",
    provider: "高德地图 / OpenMap",
    description: "地理编码、逆地理编码与周边检索。",
  },
  {
    id: "media",
    label: "集成影视",
    provider: "TMDB",
    description: "影视作品资料的检索与详情。",
  },
] as const;

export type CloudFeatureId = (typeof CLOUD_FEATURES)[number]["id"];

export const CLOUD_FEATURE_IDS: readonly CloudFeatureId[] = CLOUD_FEATURES.map(
  (feature) => feature.id,
);

/** 三类的默认启用顺序，与注册顺序一致。 */
export const DEFAULT_CLOUD_FEATURE_ORDER: readonly CloudFeatureId[] = [
  "weather",
  "map",
  "media",
];

/** 顺序控件的选项。顺序即优先级，值只存标识。 */
export const CLOUD_FEATURE_ORDER_OPTIONS: readonly SelectOption[] =
  CLOUD_FEATURES.map((feature) => ({
    value: feature.id,
    label: feature.label,
  }));

export function isCloudFeatureId(value: string): value is CloudFeatureId {
  return (CLOUD_FEATURE_IDS as readonly string[]).includes(value);
}

/**
 * 设置键。
 *
 * 前三个与其它可选 App 的通用三项同形（启用、搜索可见性两档），后面的三段是三类
 * 集成的接入配置。密钥一律用 `secret` 控件，只在服务端读取。
 */
export const CLOUD_SETTING_KEYS = {
  enabled: "apps.cloud.enabled",
  searchApp: "apps.cloud.searchApp",
  searchContent: "apps.cloud.searchContent",
  order: "apps.cloud.order",
  weather: {
    enabled: "apps.cloud.weather.enabled",
    provider: "apps.cloud.weather.provider",
    /**
     * 和风天气的 API Host。每个开发者账号独立分配，形如
     * `xxxxx.qweatherapi.com`，无法从项目 ID 推导，只能从控制台复制。
     */
    apiHost: "apps.cloud.weather.apiHost",
    /** JWT 载荷的 iss：控制台设置页的开发者 ID。 */
    developerId: "apps.cloud.weather.developerId",
    /** JWT 载荷的 sub：控制台项目页的项目 ID。 */
    projectId: "apps.cloud.weather.projectId",
    /** JWT 头部的 kid：控制台项目页的凭据 ID。 */
    credentialId: "apps.cloud.weather.credentialId",
    /** Ed25519 私钥（PEM 或单行 base64），只写。 */
    privateKey: "apps.cloud.weather.privateKey",
    /** 打开仪表盘天气时是否申请浏览器定位；关闭则只用默认城市。 */
    browserLocation: "apps.cloud.weather.browserLocation",
    location: "apps.cloud.weather.location",
    locationName: "apps.cloud.weather.locationName",
  },
  map: {
    enabled: "apps.cloud.map.enabled",
    provider: "apps.cloud.map.provider",
    apiKey: "apps.cloud.map.apiKey",
    /**
     * 高德控制台「安全密钥」。2021-12 之后申请的 Web 服务 Key 必须与安全密钥配对，
     * 服务端请求按官方数字签名规范附加 `sig`。
     */
    securityKey: "apps.cloud.map.securityKey",
  },
  media: {
    enabled: "apps.cloud.media.enabled",
    apiKey: "apps.cloud.media.apiKey",
  },
} as const;

/** 和风天气的标识固定在枚举里：当前只支持一家，取值留作将来扩展。 */
export const WEATHER_PROVIDERS = [
  { value: "qweather", label: "和风天气" },
] as const satisfies readonly SelectOption[];

/**
 * 地图服务。OpenMap 为默认值：不需要密钥即可完成逆地理编码，适合首次配置。
 */
export const MAP_PROVIDERS = [
  { value: "openmap", label: "OpenMap" },
  { value: "amap", label: "高德地图" },
] as const satisfies readonly SelectOption[];

export const CLOUD_WEATHER_DEFAULTS = {
  provider: "qweather",
  /** JWT 凭据与 API Host 由站主从和风天气控制台复制，默认留空。 */
  apiHost: "",
  developerId: "",
  projectId: "",
  credentialId: "",
  privateKey: "",
  browserLocation: true,
  /** 和风天气 LocationID。默认值对应北京。 */
  location: "101010100",
  locationName: "北京",
} as const;

/** 和风天气 API Host 的域名后缀。控制台分配的 Host 均落在此域下。 */
export const QWEATHER_API_HOST_SUFFIX = ".qweatherapi.com";

export const CLOUD_MAP_DEFAULTS = {
  provider: "openmap",
  securityKey: "",
} as const;

/**
 * 两家地图服务的固定接口主机。服务地址由所选服务自动决定，不再让站主手填：
 * 高德 Web 服务固定为 restapi.amap.com，OpenMap 使用 Nominatim 公共实例。
 */
export const MAP_PROVIDER_DEFAULT_BASE_URLS: Record<
  (typeof MAP_PROVIDERS)[number]["value"],
  string
> = {
  openmap: "https://nominatim.openstreetmap.org",
  amap: "https://restapi.amap.com",
};

/**
 * TMDB 的固定接入参数。
 *
 * 返回语言不在本模块：跟随站点声明语言（`site.language`，与 `<html lang>` 同源），
 * 由服务层读 `getSiteConfig().language`。站主修改站点语言后，影视资料同步切换。
 */
export const CLOUD_MEDIA_DEFAULTS = {
  /** TMDB v3 接口固定主机与版本段，不再作为可配置项。 */
  baseUrl: "https://api.themoviedb.org/3",
} as const;

/** 外部请求的统一超时。超过即判定依赖不可用，不无限等待。 */
export const CLOUD_REQUEST_TIMEOUT_MS = 8_000;

/**
 * 由云集成 App 自身管理的接入配置前缀。
 *
 * 系统设置里的 App 分组只保留「开启、搜索、显示」此类总开关；天气、地图、影视的
 * API 凭据、接口参数与城市等具体配置统一在 `/dashboard/cloud` 管理。参照 iOS 的
 * 分工，避免同一个键在两处出现两个编辑入口。
 */
export const CLOUD_APP_INTERNAL_KEY_PREFIXES = [
  "apps.cloud.weather.",
  "apps.cloud.map.",
  "apps.cloud.media.",
] as const;
