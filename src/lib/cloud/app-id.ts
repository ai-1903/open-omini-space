/**
 * App 来源标识：每个 App 的稳定 ID 与请求头。
 *
 * 为什么请求要带来源 App ID
 * 云集成与位置网关会把请求转发到外部服务。服务端要知道请求由哪一片界面发起，
 * 才能按 App 授权、分账与定位问题；只凭地址无法区分同一网关的多个调用方。
 *
 * 标识取 `lib/apps.ts` 的键名。显示名可以改，键名是写入设置、地址空间与日志的
 * 稳定标识，因此请求头只携带键名。
 *
 * 本模块是纯数据与纯函数，客户端与服务端共用，不 import `server-only`。
 */

import {
  APP_IDS,
  APP_NAMES,
  INTEGRATION_APP_NAMES,
  type AppId,
  type IntegrationAppId,
} from "@/lib/apps";

/**
 * 请求头名称（小写，`Headers` 与 `fetch` 都按大小写不敏感处理）。
 *
 * 用自定义前缀而不是 `X-Requested-With` 一类通用头：通用头会被反向代理与缓存层
 * 按各自规则改写或丢弃，而来源标识一旦丢失，服务端只能退回默认 App。
 */
export const APP_ORIGIN_HEADER = "x-icerya-app-id";

/** 云集成的 App 标识。 */
export const CLOUD_APP_ID: AppId = "cloud";

/** 气象集成的来源标识。位置授权与请求头使用该值，显示名为「iCerya 集成气象」。 */
export const WEATHER_APP_ID: IntegrationAppId = "weather";

/** 可作为来源标识的值：独立 App 或集成。 */
export type OriginAppId = AppId | IntegrationAppId;

export function isAppId(value: string): value is AppId {
  return (APP_IDS as readonly string[]).includes(value);
}

export function isIntegrationAppId(value: string): value is IntegrationAppId {
  return Object.hasOwn(INTEGRATION_APP_NAMES, value);
}

export function isOriginAppId(value: string): value is OriginAppId {
  return isAppId(value) || isIntegrationAppId(value);
}

/**
 * 来源标识的显示名。
 *
 * 独立 App 取 `APP_NAMES`，集成取 `INTEGRATION_APP_NAMES`；值已被移除或来自旧版本时
 * 返回 `null`，由调用方决定回退成标识本身。
 */
export function originAppName(value: string): string | null {
  if (isAppId(value)) return APP_NAMES[value];
  if (isIntegrationAppId(value)) return INTEGRATION_APP_NAMES[value];
  return null;
}

/** 供 `fetch` 的 headers 使用。调用方展开该对象即可带上来源标识。 */
export function appOriginHeaders(appId: OriginAppId): Record<string, string> {
  return { [APP_ORIGIN_HEADER]: appId };
}

/**
 * 读取来源标识，接受独立 App 与集成。
 *
 * 地图等只认独立 App 的端点应继续使用 `readAppOriginId`；该函数把集成过滤掉，
 * 避免「气象的标识被当成地图调用方」。
 */
export function readOriginAppId(headers: Headers): OriginAppId | null {
  const value = headers.get(APP_ORIGIN_HEADER)?.trim();
  if (!value) return null;
  return isOriginAppId(value) ? value : null;
}

/**
 * 从请求头读取来源 App ID。
 *
 * 认不出的值返回 `null`，由调用方决定拒绝还是按匿名来源处理。返回 `null` 与返回
 * 一个默认 App 是两件事：后者会把一个伪造的来源悄悄当成合法调用。
 */
export function readAppOriginId(headers: Headers): AppId | null {
  const value = readOriginAppId(headers);
  return value !== null && isAppId(value) ? value : null;
}
