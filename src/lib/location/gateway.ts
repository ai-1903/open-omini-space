/**
 * 位置服务网关。
 *
 * 边界：定位与地图数据只从本模块出去
 * 浏览器定位（`navigator.geolocation`）与地图服务请求只允许在本模块发起。组件不得
 * 直接调用定位 API，也不得自行拼装地图请求：授权状态、来源 App ID 与错误分类都由
 * 本模块统一处理，绕过一处就等于绕过了全部三条。
 *
 * 授权模型
 * 授权按「App + 能力」记录（`LocationGrant`），存放在设置系统里，由 Provider 注入
 * 读写通道。首次请求时弹权限模态；「始终允许」之后同一组合不再询问；「拒绝」会记入
 * 审计，但不阻止后续请求重新询问 —— 站主改变主意时不需要先清记录。
 *
 * 失败关闭
 *
 * 未注册权限弹窗（例如组件被放在 Provider 之外）时按拒绝处理。宁可不给数据，
 * 也不在未询问的情况下默认允许。
 *
 * 本模块不 import React，状态与订阅是普通模块级对象；React 绑定见
 * `components/location/location-gateway-provider.tsx`。服务端不调用上述函数。
 */

import type { AppId } from "@/lib/apps";
import {
  appOriginHeaders,
  CLOUD_APP_ID,
  type OriginAppId,
} from "@/lib/cloud/app-id";
import { CLOUD_REQUEST_TIMEOUT_MS } from "@/lib/cloud/settings";
import type { LocationMapQuery, LocationMapResult } from "@/lib/location/map";
import {
  permissionStateFromGrant,
  type LocationCapability,
  type LocationDecision,
  type LocationGrant,
  type LocationPermissionState,
} from "@/lib/location/settings";

/* 公共类型 */

export type { LocationCapability, LocationDecision, LocationGrant };
export type { LocationMapQuery, LocationMapResult };

export type LocationPermissionRequest = {
  /** 发起请求的来源。独立 App 与云集成内的集成标识都可用。 */
  appId: OriginAppId;
  capability: LocationCapability;
  /** 弹窗标题。省略时由 Provider 按能力给出默认值。 */
  title?: string;
  /** 弹窗说明。应写明申请的能力与用途。 */
  description?: string;
};

/** 权限弹窗的实现由 UI 层注入。返回站主的选择。 */
export type LocationPermissionPrompt = (
  request: LocationPermissionRequest,
) => Promise<LocationDecision>;

/** 授权记录的持久化通道，由 Provider 注入服务端动作。 */
export type LocationGrantPersist = (grant: LocationGrant) => Promise<boolean>;

export type LocationCoordinates = {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
};

export type LocationGatewayErrorCode =
  | "permission-denied"
  | "not-enabled"
  | "unsupported"
  | "unavailable"
  | "timeout"
  | "request-failed";

export class LocationGatewayError extends Error {
  readonly code: LocationGatewayErrorCode;

  constructor(code: LocationGatewayErrorCode, message?: string) {
    super(message ?? DEFAULT_GATEWAY_MESSAGES[code]);
    this.name = "LocationGatewayError";
    this.code = code;
  }
}

const DEFAULT_GATEWAY_MESSAGES: Record<LocationGatewayErrorCode, string> = {
  "permission-denied": "未获得定位授权。",
  "not-enabled": "集成定位尚未启用。",
  unsupported: "当前浏览器不支持定位。",
  unavailable: "无法获取当前位置。",
  timeout: "定位请求超时。",
  "request-failed": "地图服务请求失败。",
};

/* 状态 */

type GatewayConfig = {
  grants: readonly LocationGrant[];
  prompt: LocationPermissionPrompt | null;
  persist: LocationGrantPersist | null;
};

let config: GatewayConfig = {
  grants: [],
  prompt: null,
  persist: null,
};

/** 同一「App + 能力」的并发请求共享同一次弹窗。 */
const pending = new Map<string, Promise<LocationDecision>>();

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function grantKey(appId: string, capability: LocationCapability): string {
  return `${appId}.${capability}`;
}

/** 读取当前授权记录。返回副本，调用方不能改写网关内部状态。 */
export function getLocationGrants(): readonly LocationGrant[] {
  return config.grants;
}

export function getLocationPermission(
  appId: string,
  capability: LocationCapability,
): LocationPermissionState {
  return permissionStateFromGrant(
    config.grants.find(
      (grant) => grant.appId === appId && grant.capability === capability,
    ),
  );
}

/** 契约名。与 `getLocationPermission` 同义，两个名字都保留以免调用点分叉。 */
export function locationPermissionFor(
  appId: string,
  capability: LocationCapability,
): LocationPermissionState {
  return getLocationPermission(appId, capability);
}

export function subscribeLocationGateway(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 注入授权记录、弹窗与持久化通道。
 *
 * 由 Provider 在挂载与记录变化时调用。`grants` 每次整体替换，避免增量合并留下
 * 已撤销的旧记录。
 */
export function configureLocationGateway(options: {
  grants?: readonly LocationGrant[];
  prompt?: LocationPermissionPrompt | null;
  persist?: LocationGrantPersist | null;
}): void {
  config = {
    grants: options.grants ?? config.grants,
    prompt:
      options.prompt === undefined ? config.prompt : options.prompt,
    persist:
      options.persist === undefined ? config.persist : options.persist,
  };

  notify();
}

/** 测试与卸载时恢复初始状态。生产代码不在运行时调用。 */
export function resetLocationGateway(): void {
  config = { grants: [], prompt: null, persist: null };
  pending.clear();
  listeners.clear();
}

/* 授权 */

/**
 * 申请一次能力授权。
 *
 * 已有「始终允许」记录时直接返回，不弹窗；否则调用弹窗，并把结果写入本地记录与
 * 持久化通道。拒绝同样写入记录（审计用途），但下次请求仍会重新询问。
 */
export async function requestLocationPermission(
  request: LocationPermissionRequest,
): Promise<LocationDecision> {
  if (getLocationPermission(request.appId, request.capability) === "always") {
    return "always";
  }

  const key = grantKey(request.appId, request.capability);
  const existing = pending.get(key);
  if (existing) return existing;

  const task = (async (): Promise<LocationDecision> => {
    const prompt = config.prompt;
    const decision: LocationDecision = prompt
      ? await prompt(request)
      : "denied";

    const grant: LocationGrant = {
      appId: request.appId,
      capability: request.capability,
      decision,
      updatedAt: new Date().toISOString(),
    };

    config = {
      ...config,
      grants: [
        ...config.grants.filter(
          (item) =>
            !(
              item.appId === grant.appId &&
              item.capability === grant.capability
            ),
        ),
        grant,
      ],
    };

    notify();

    const persist = config.persist;
    if (persist) {
      // 持久化失败不更改本次结果：授权在当前会话仍然有效，下次请求会重新询问。
      // 因此在此捕获后不再抛出，避免把一次存储故障表现为「授权失败」。
      try {
        await persist(grant);
      } catch {
        // 见上。
      }
    }

    return decision;
  })();

  pending.set(key, task);

  try {
    return await task;
  } finally {
    pending.delete(key);
  }
}

/**
 * 读取一次浏览器定位。
 *
 * 唯一允许触碰 `navigator.geolocation` 的入口。`appId` 参与授权判定，省略时按云集成
 * 处理，便于后台自身的诊断入口调用。
 */
export async function requestCurrentPosition(
  appId: OriginAppId = CLOUD_APP_ID,
  options?: { timeoutMs?: number; maximumAgeMs?: number },
): Promise<LocationCoordinates> {
  const decision = await requestLocationPermission({
    appId,
    capability: "geolocation",
  });

  if (decision !== "always") {
    throw new LocationGatewayError("permission-denied");
  }

  if (typeof navigator === "undefined" || !navigator.geolocation) {
    throw new LocationGatewayError("unsupported");
  }

  const timeoutMs = options?.timeoutMs ?? 15_000;

  return new Promise<LocationCoordinates>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp,
        });
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          reject(new LocationGatewayError("permission-denied"));
          return;
        }
        if (error.code === error.TIMEOUT) {
          reject(new LocationGatewayError("timeout"));
          return;
        }
        reject(new LocationGatewayError("unavailable"));
      },
      {
        enableHighAccuracy: false,
        timeout: timeoutMs,
        maximumAge: options?.maximumAgeMs ?? 60_000,
      },
    );
  });
}

/**
 * 经服务端代理查询地图数据。
 *
 * 请求头携带来源 App ID；密钥只在服务端读取，浏览器拿不到。响应先判 HTTP 状态，
 * 再判业务结果，最后校验数据形状。
 */
export async function requestMapData(
  appId: AppId = CLOUD_APP_ID,
  query: LocationMapQuery,
): Promise<LocationMapResult> {
  const decision = await requestLocationPermission({
    appId,
    capability: "map",
  });

  if (decision !== "always") {
    throw new LocationGatewayError("permission-denied");
  }

  let response: Response;

  try {
    response = await fetch("/api/location/map", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...appOriginHeaders(appId),
      },
      body: JSON.stringify(query),
      signal: AbortSignal.timeout(CLOUD_REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    ) {
      throw new LocationGatewayError("timeout");
    }
    throw new LocationGatewayError("request-failed");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new LocationGatewayError("request-failed");
  }

  if (!isMapEnvelope(payload)) {
    throw new LocationGatewayError("request-failed");
  }

  if (!payload.ok) {
    throw new LocationGatewayError(
      payload.code === "not-enabled"
        ? "not-enabled"
        : payload.code === "timeout"
          ? "timeout"
          : "request-failed",
      payload.message,
    );
  }

  return payload.data;
}

/** 服务端返回的地图信封。只认最小必需字段，反向不合法就判失败。 */
function isMapEnvelope(
  value: unknown,
): value is
  | { ok: true; data: LocationMapResult }
  | { ok: false; code: string; message: string } {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;

  if (record.ok === false) {
    return (
      typeof record.code === "string" && typeof record.message === "string"
    );
  }

  if (record.ok !== true) return false;

  const data = record.data;
  if (typeof data !== "object" || data === null) return false;
  const envelope = data as Record<string, unknown>;

  if (envelope.provider !== "amap" && envelope.provider !== "openmap") {
    return false;
  }
  if (!Array.isArray(envelope.places)) return false;

  return envelope.places.every((place) => {
    if (typeof place !== "object" || place === null) return false;
    const item = place as Record<string, unknown>;
    return (
      typeof item.id === "string" &&
      typeof item.name === "string" &&
      typeof item.latitude === "number" &&
      typeof item.longitude === "number" &&
      (item.address === null || typeof item.address === "string")
    );
  });
}
