/**
 * 位置服务的设置键与权限记录形状。
 *
 * 授权记录存放在设置系统（`site_settings` 的 JSONB 值）里，因此本功能不新增数据表，
 * 也不需要迁移。查询与写入走 `lib/services/location.ts`，客户端只通过网关与 Provider
 * 接触记录。
 *
 * 纯数据模块，不 import `server-only` / React / zod。
 */

export const LOCATION_SETTING_KEYS = {
  /** 「启用集成定位」总开关。未启用时位置服务页盖蒙版并提示启用。 */
  enabled: "security.location.enabled",
  /** 授权记录：JSON 数组，元素形状见 `LocationGrant`。 */
  grants: "security.location.grants",
} as const;

export const DEFAULT_LOCATION_ENABLED = false;

/** 位置与地图能力。定位与地图分开授权：只取坐标不应连带允许读取地图数据。 */
export const LOCATION_CAPABILITIES = ["geolocation", "map"] as const;

export type LocationCapability = (typeof LOCATION_CAPABILITIES)[number];

/** 授权结果。拒绝也会记录，用于审计；后续请求仍可重新询问。 */
export const LOCATION_DECISIONS = ["always", "denied"] as const;

export type LocationDecision = (typeof LOCATION_DECISIONS)[number];

/** 某一时刻对某一 App 的授权结果。`updatedAt` 为 ISO 8601 字符串。 */
export type LocationGrant = {
  appId: string;
  capability: LocationCapability;
  decision: LocationDecision;
  updatedAt: string;
};

/** 查询用的三态：已始终允许、已拒绝、尚未询问。 */
export type LocationPermissionState = "always" | "denied" | "unset";

export function isLocationCapability(
  value: string,
): value is LocationCapability {
  return (LOCATION_CAPABILITIES as readonly string[]).includes(value);
}

export function isLocationDecision(value: unknown): value is LocationDecision {
  return value === "always" || value === "denied";
}

/**
 * 把设置里的未知值收敛成授权记录数组。
 *
 * 设置值由本功能写入，但库里的内容可能来自旧版本或被手工改过。认不出的条目直接
 * 丢弃，而不是让数组本身变成不可用：单条损坏不应抹掉其余授权。
 */
export function parseLocationGrants(value: unknown): LocationGrant[] {
  if (!Array.isArray(value)) return [];

  const grants: LocationGrant[] = [];

  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;

    const record = entry as Record<string, unknown>;
    const appId = record.appId;
    const capability = record.capability;
    const decision = record.decision;
    const updatedAt = record.updatedAt;

    if (typeof appId !== "string" || appId === "") continue;
    if (typeof capability !== "string") continue;
    if (!isLocationCapability(capability)) continue;
    if (!isLocationDecision(decision)) continue;
    if (typeof updatedAt !== "string" || updatedAt === "") continue;

    grants.push({ appId, capability, decision, updatedAt });
  }

  return grants;
}

export function permissionStateFromGrant(
  grant: LocationGrant | undefined,
): LocationPermissionState {
  if (!grant) return "unset";
  return grant.decision === "always" ? "always" : "denied";
}
