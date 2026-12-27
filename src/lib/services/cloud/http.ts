import "server-only";

import { CLOUD_REQUEST_TIMEOUT_MS } from "@/lib/cloud/settings";

/**
 * 云集成共用的外部 HTTP 读取。
 *
 * 三项约束
 *
 *   1. 超时：`AbortSignal.timeout`，默认 8 秒。外部服务不响应时按依赖不可用返回，
 *      不无限等待。
 *   2. 目标地址：只接受 http(s)，拒绝凭据段、片段与回环/私网主机；重定向直接判
 *      失败。服务地址由站主填写，仍按不可信输入处理。
 *   3. 响应：先判 HTTP 状态，再判内容类型，最后解析 JSON 并限制体积。错误消息不含
 *      完整地址、查询串与凭据。
 *
 * 日志边界：本模块不写日志；错误消息只保留服务名与状态码。
 */

export type CloudFailureCode =
  | "invalid-config"
  | "timeout"
  | "upstream-unavailable"
  | "upstream-rejected"
  | "malformed-response";

export type CloudFetchResult =
  | { ok: true; data: unknown }
  | { ok: false; code: CloudFailureCode; message: string; status?: number };

const MAX_RESPONSE_BYTES = 512 * 1024;

/**
 * 判断地址可否作为外部请求目标。
 *
 * 过滤回环与常见私网段：服务地址来自设置表单，编辑器账号被盗时不应成为访问内网的
 * 跳板。域名解析后的地址无法在此静态判断，因此另加 `redirect: "error"` 限制跳转。
 */
export function isSafeExternalUrl(raw: string): boolean {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  if (url.hash !== "") return false;

  const host = url.hostname.toLowerCase();

  if (host === "localhost" || host.endsWith(".localhost")) return false;
  if (host === "0.0.0.0" || host === "[::1]" || host === "::1") return false;
  if (host.endsWith(".internal") || host.endsWith(".local")) return false;

  if (isPrivateIpv4(host)) return false;

  return true;
}

function isPrivateIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;

  const octets = match.slice(1).map((part) => Number(part));
  if (octets.some((octet) => octet > 255)) return true;

  const [a, b] = octets as [number, number, number, number];

  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;

  return false;
}

/** 拼接基础地址与路径，避免出现双斜杠或丢掉路径前缀。 */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

/**
 * 发起一次 JSON 读取。
 *
 * `headers` 由调用方给出（鉴权头与服务标识），本函数不记录该内容。
 */
export async function fetchCloudJson(input: {
  url: string;
  headers?: Record<string, string>;
  method?: "GET" | "POST";
  body?: string;
  timeoutMs?: number;
}): Promise<CloudFetchResult> {
  if (!isSafeExternalUrl(input.url)) {
    return {
      ok: false,
      code: "invalid-config",
      message: "外部服务地址无效。",
    };
  }

  let response: Response;

  try {
    response = await fetch(input.url, {
      method: input.method ?? "GET",
      headers: {
        accept: "application/json",
        ...input.headers,
      },
      body: input.body,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(input.timeoutMs ?? CLOUD_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    ) {
      return {
        ok: false,
        code: "timeout",
        message: "外部服务响应超时。",
      };
    }

    return {
      ok: false,
      code: "upstream-unavailable",
      message: "外部服务暂时不可用。",
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      code: "upstream-rejected",
      message: `外部服务返回状态 ${response.status}。`,
      status: response.status,
    };
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("json")) {
    return {
      ok: false,
      code: "malformed-response",
      message: "外部服务未返回 JSON。",
    };
  }

  const text = await response.text();

  if (text.length > MAX_RESPONSE_BYTES) {
    return {
      ok: false,
      code: "malformed-response",
      message: "外部服务返回内容过大。",
    };
  }

  try {
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      code: "malformed-response",
      message: "外部服务返回的数据无法解析。",
    };
  }
}
