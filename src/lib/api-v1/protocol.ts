import { randomUUID } from "node:crypto";

export type ApiV1ErrorCategory = "auth" | "format" | "request" | "chain" | "system";

const errors = {
  AUTH_MISSING: ["auth", 401, false, "缺少请求凭据。"],
  AUTH_INVALID_SIGNATURE: ["auth", 401, false, "请求签名无效。"],
  AUTH_TOKEN_EXPIRED: ["auth", 401, false, "用户委托令牌已过期。"],
  APP_AUTHORIZATION_REQUIRED: ["auth", 403, false, "App 尚未获得授权。"],
  APP_SUSPENDED: ["auth", 403, false, "App 已暂停。"],
  APP_REVOKED: ["auth", 403, false, "App 授权已撤销。"],
  SCOPE_DENIED: ["auth", 403, false, "未授权访问此资源。"],
  DOMAIN_TRUST_MISMATCH: ["auth", 403, false, "当前站点不在 App 信任域内。"],
  INVALID_JSON: ["format", 400, false, "请求体不是有效的 JSON。"],
  UNSUPPORTED_CONTENT_TYPE: ["format", 415, false, "请求体必须使用 application/json。"],
  SCHEMA_VALIDATION_FAILED: ["format", 422, false, "请求参数格式有误。"],
  PAYLOAD_TOO_LARGE: ["format", 413, false, "请求体超出大小限制。"],
  ENDPOINT_NOT_FOUND: ["request", 404, false, "接口不存在。"],
  RESOURCE_NOT_FOUND: ["request", 404, false, "资源不存在。"],
  METHOD_NOT_ALLOWED: ["request", 405, false, "此接口不支持该请求方法。"],
  CONFLICT: ["request", 409, false, "请求与当前状态冲突。"],
  RATE_LIMITED: ["request", 429, true, "请求过于频繁。"],
  CHAIN_NONCE_REPLAY: ["chain", 401, false, "请求随机数已使用。"],
  CHAIN_TIMESTAMP_SKEW: ["chain", 401, false, "请求时间与服务器时间偏差过大。"],
  BRIDGE_UNAVAILABLE: ["chain", 502, true, "管理器桥接暂不可用。"],
  BRIDGE_AUTH_FAILED: ["chain", 502, false, "管理器验签失败。"],
  IPC_TARGET_UNREACHABLE: ["chain", 502, true, "目标 App 暂不可用。"],
  UPSTREAM_TIMEOUT: ["chain", 504, true, "上游服务响应超时。"],
  MANAGER_NOT_INSTALLED: ["system", 503, false, "尚未配对 App 管理器。"],
  SYSTEM_LOCKED: ["system", 503, true, "系统处于锁定状态。"],
  MAINTENANCE_MODE: ["system", 503, true, "系统正在维护。"],
  INTERNAL_ERROR: ["system", 500, true, "请求处理失败。"],
} as const satisfies Record<string, readonly [ApiV1ErrorCategory, number, boolean, string]>;

export type ApiV1ErrorCode = keyof typeof errors;

export class ApiV1Error extends Error {
  constructor(
    readonly code: ApiV1ErrorCode,
    readonly details?: Record<string, string[] | string>,
  ) {
    super(errors[code][3]);
  }
}

export function apiResponse(requestId: string, result: { data: unknown } | { error: ApiV1Error }) {
  const headers = {
    "X-Request-Id": requestId,
    "X-Omini-Api-Version": "v1",
    "Cache-Control": "no-store",
  };
  if ("data" in result) return Response.json({ ok: true, data: result.data, requestId }, { headers });

  const { code, details } = result.error;
  const [category, status, retryable, message] = errors[code];
  const response = Response.json({
    ok: false,
    error: { code, category, message, retryable, details },
    requestId,
  }, { headers, status });
  if (code === "RATE_LIMITED") response.headers.set("Retry-After", "60");
  return response;
}

export function requestId() {
  return randomUUID();
}
