import { WEATHER_APP_ID } from "@/lib/cloud/app-id";
import {
  parseLocationGrants,
  type LocationGrant,
} from "@/lib/location/settings";

/**
 * 前台天气在本机浏览器的记忆。
 *
 * 只存两样东西：
 *   · 位置授权记录（与位置网关同形）：下次访问不必重复弹窗；
 *   · 四舍五入到 0.01 度的坐标：恢复当地天气时不必再次调用浏览器定位。
 *
 * 不写任何站点设置：前台访客不是站主，授权记录属于当前浏览器而不是站点。
 * 坐标四舍五入之后约 1 公里量级，只用于读取天气，不承担其它用途。
 *
 * 存储不可用（隐私模式、配额已满、被禁用）时按无记忆处理：读取返回空，
 * 写入静默失败。记忆是增强，不具备任何鉴权或业务含义。
 */

const GRANTS_KEY = "icerya.front-weather.location-grants";

const COORDINATES_KEY = "icerya.front-weather.coordinates";

/** 坐标记忆的精度：两位小数。与服务器端缓存键的四舍五入口径一致。 */
const COORDINATE_STEP = 100;

type RememberedCoordinates = { latitude: number; longitude: number };

function storage(): Storage | null {
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStoredGrants(): LocationGrant[] {
  const store = storage();
  if (store === null) return [];

  try {
    const raw = store.getItem(GRANTS_KEY);
    if (raw === null) return [];

    return parseLocationGrants(JSON.parse(raw));
  } catch {
    return [];
  }
}

function writeStoredGrants(grants: readonly LocationGrant[]): void {
  const store = storage();
  if (store === null) return;

  try {
    store.setItem(GRANTS_KEY, JSON.stringify(grants));
  } catch {
    // 见文件头：记忆写入失败不影响本次使用。
  }
}

/** 记下一条授权结果。同一 App 与能力的旧记录先移除，再写入新结果。 */
export function rememberGrant(grant: LocationGrant): void {
  const rest = readStoredGrants().filter(
    (item) =>
      !(item.appId === grant.appId && item.capability === grant.capability),
  );

  writeStoredGrants([...rest, grant]);
}

/**
 * 本机是否已经允许天气读取浏览器定位。
 *
 * 判据与位置网关的「始终允许」一致；「拒绝」不算，下次点击仍会重新询问。
 */
export function hasRememberedGeolocationGrant(): boolean {
  return readStoredGrants().some(
    (grant) =>
      grant.appId === WEATHER_APP_ID &&
      grant.capability === "geolocation" &&
      grant.decision === "always",
  );
}

export function readRememberedCoordinates(): RememberedCoordinates | null {
  const store = storage();
  if (store === null) return null;

  try {
    const raw = store.getItem(COORDINATES_KEY);
    if (raw === null) return null;

    const parsed: unknown = JSON.parse(raw);

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return null;
    }

    const record = parsed as Record<string, unknown>;
    const latitude = record.latitude;
    const longitude = record.longitude;

    if (
      typeof latitude !== "number" ||
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      typeof longitude !== "number" ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      return null;
    }

    return { latitude, longitude };
  } catch {
    return null;
  }
}

/** 记下四舍五入后的坐标。只用于恢复当地天气，不参与其它判断。 */
export function rememberCoordinates(coordinates: RememberedCoordinates): void {
  const store = storage();
  if (store === null) return;

  const rounded = {
    latitude: Math.round(coordinates.latitude * COORDINATE_STEP) / COORDINATE_STEP,
    longitude:
      Math.round(coordinates.longitude * COORDINATE_STEP) / COORDINATE_STEP,
  };

  try {
    store.setItem(COORDINATES_KEY, JSON.stringify(rounded));
  } catch {
    // 见文件头。
  }
}
