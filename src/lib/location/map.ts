/**
 * 地图查询的公共形状。
 *
 * 位置网关（客户端）与地图服务（服务端）共用同一份类型。只含类型与常量，
 * 客户端可安全 import。
 */

export type MapProviderId = "amap" | "openmap";

export type LocationMapQuery =
  | {
      /** 坐标转地址。 */
      kind: "reverse";
      latitude: number;
      longitude: number;
    }
  | {
      /** 地址转坐标。 */
      kind: "geocode";
      address: string;
    }
  | {
      /** 关键字检索地点。 */
      kind: "place";
      query: string;
    };

export type LocationMapPlace = {
  id: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
};

export type LocationMapResult = {
  provider: MapProviderId;
  places: LocationMapPlace[];
};

export type MapErrorCode =
  | "not-enabled"
  | "not-configured"
  | "missing-security-key"
  | "invalid-security-key"
  | "invalid-request"
  | "upstream-rejected"
  | "upstream-unavailable"
  | "timeout"
  | "malformed-response";

export type MapResult =
  | { ok: true; data: LocationMapResult }
  | { ok: false; code: MapErrorCode; message: string };

export const MAP_ERROR_MESSAGES: Record<MapErrorCode, string> = {
  "not-enabled": "集成地图尚未启用。",
  "not-configured": "尚未填写地图服务密钥。",
  "missing-security-key":
    "尚需填写高德安全密钥：2021 年 12 月后申请的 Web 服务 Key 必须与安全密钥配对使用。",
  "invalid-security-key":
    "高德拒绝了数字签名，请核对安全密钥与 Web 服务 Key 是否来自同一个应用。",
  "invalid-request": "地图查询参数不完整。",
  "upstream-rejected": "地图服务拒绝了本次请求。",
  "upstream-unavailable": "地图服务暂时不可用。",
  timeout: "地图服务响应超时。",
  "malformed-response": "地图服务返回的数据无法识别。",
};
