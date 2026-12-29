import type {
  ApiV1Response,
  AppApiRequestInput,
  AppUserTokenGrant,
  BridgeAppMethod,
  BridgeHostInitPayload,
  BridgeOutgoingMessage,
  BridgeProtocol,
  BridgeToastLevel,
} from "./types";

export const BRIDGE_PROTOCOL: BridgeProtocol = "omini-bridge/v1";

const DEFAULT_TIMEOUT_MS = 10_000;
const TOAST_LEVELS: readonly BridgeToastLevel[] = ["info", "success", "warning", "error"];
const API_METHOD_NOT_ALLOWED = "api.request 仅支持 GET。";

export type OminiBridgeErrorCode =
  | "INVALID_HOST_ORIGIN"
  | "INVALID_ARGUMENT"
  | "BRIDGE_UNAVAILABLE"
  | "BRIDGE_DISPOSED"
  | "BRIDGE_TIMEOUT"
  | "BRIDGE_PROTOCOL_INVALID"
  | (string & {});

export class OminiBridgeError extends Error {
  readonly code: OminiBridgeErrorCode;

  constructor(code: OminiBridgeErrorCode, message: string) {
    super(message);
    this.name = "OminiBridgeError";
    this.code = code;
  }
}

export interface OminiBridgeClientOptions {
  /** 宿主站点源，必须是 https:// 源或本机开发用的 http://localhost 源，不允许通配符。 */
  hostOrigin: string;
  timeoutMs?: number;
}

export interface OminiBridgeClient {
  onInit(handler: (payload: BridgeHostInitPayload) => void): void;
  sendReady(): void;
  resize(height: number): Promise<void>;
  toast(level: BridgeToastLevel, message: string): Promise<void>;
  navigate(path: string): Promise<void>;
  getUserToken(): Promise<AppUserTokenGrant>;
  apiRequest(input: AppApiRequestInput): Promise<ApiV1Response<unknown>>;
  dispose(): void;
}

interface PendingRequest {
  resolve: (payload: unknown) => void;
  reject: (error: Error) => void;
  timer: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeHostOrigin(input: unknown): string {
  if (typeof input !== "string") {
    throw new OminiBridgeError("INVALID_HOST_ORIGIN", "hostOrigin 必须是字符串。");
  }
  const value = input.trim();
  if (value === "" || value === "*") {
    throw new OminiBridgeError("INVALID_HOST_ORIGIN", "hostOrigin 必须是明确的宿主源，不能为空或通配符。");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new OminiBridgeError("INVALID_HOST_ORIGIN", "hostOrigin 不是有效的 URL 源。");
  }
  // 只接受纯源，带路径、查询或片段的字符串会被拒绝。
  const allowed = url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost");
  if (!allowed || url.origin !== value) {
    throw new OminiBridgeError("INVALID_HOST_ORIGIN", "hostOrigin 必须是 https:// 源或 http://localhost 源。");
  }
  return url.origin;
}

function parseHostInit(payload: unknown): BridgeHostInitPayload | null {
  if (!isRecord(payload)) return null;
  // ready: false 是宿主加载时的预通知，不代表初始化完成。
  if (payload.ready === false) return null;

  const init: BridgeHostInitPayload = {};
  if (payload.theme === "light" || payload.theme === "dark") init.theme = payload.theme;
  if (typeof payload.locale === "string" && payload.locale.length > 0) init.locale = payload.locale;
  if (isRecord(payload.context) &&
      typeof payload.context.appId === "string" && typeof payload.context.surface === "string") {
    init.context = { appId: payload.context.appId, surface: payload.context.surface };
  }
  return init.theme !== undefined || init.locale !== undefined || init.context !== undefined ? init : null;
}

function isSafeNavigationPath(path: unknown): path is string {
  return typeof path === "string" && path.length > 0 && path.length <= 2048 &&
    path.startsWith("/") && !path.startsWith("//") && !/[\s\\\u0000-\u001f]/.test(path);
}

function validateApiRequestInput(input: unknown): AppApiRequestInput {
  if (!isRecord(input)) {
    throw new OminiBridgeError("INVALID_ARGUMENT", "apiRequest 参数必须是对象。");
  }
  const { path, method, timestamp, nonce, signature, token } = input;
  if (typeof path !== "string" || path.length === 0 || path.length > 2048 || !path.startsWith("/")) {
    throw new OminiBridgeError("INVALID_ARGUMENT", "apiRequest.path 必须以 / 开头的站内路径。");
  }
  if (method !== undefined && method !== "GET") {
    throw new OminiBridgeError("INVALID_ARGUMENT", API_METHOD_NOT_ALLOWED);
  }
  if (typeof timestamp !== "string" || !/^\d{1,12}$/.test(timestamp)) {
    throw new OminiBridgeError("INVALID_ARGUMENT", "apiRequest.timestamp 格式无效。");
  }
  if (typeof nonce !== "string" || !/^[0-9a-f]{32,128}$/.test(nonce)) {
    throw new OminiBridgeError("INVALID_ARGUMENT", "apiRequest.nonce 格式无效。");
  }
  if (typeof signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(signature)) {
    throw new OminiBridgeError("INVALID_ARGUMENT", "apiRequest.signature 格式无效。");
  }
  if (token !== undefined && (typeof token !== "string" || token.length > 4096 || !/^[A-Za-z0-9_.-]+$/.test(token))) {
    throw new OminiBridgeError("INVALID_ARGUMENT", "apiRequest.token 格式无效。");
  }
  const parsed: AppApiRequestInput = { path, timestamp, nonce, signature };
  if (method === "GET") parsed.method = "GET";
  if (typeof token === "string") parsed.token = token;
  return parsed;
}

function validateTokenGrant(payload: unknown): AppUserTokenGrant {
  if (!isRecord(payload) || typeof payload.token !== "string" || typeof payload.expiresIn !== "number") {
    throw new OminiBridgeError("BRIDGE_PROTOCOL_INVALID", "宿主返回的用户令牌格式无效。");
  }
  return { token: payload.token, expiresIn: payload.expiresIn };
}

/**
 * 创建运行在宿主 iframe 内的桥接客户端。
 *
 * 安全边界：所有入站消息都必须同时满足 event.origin === hostOrigin 与
 * event.source === window.parent，二者缺一即丢弃。
 */
export function createOminiBridgeClient(options: OminiBridgeClientOptions): OminiBridgeClient {
  if (typeof window === "undefined") {
    throw new OminiBridgeError("BRIDGE_UNAVAILABLE", "桥接客户端只能在浏览器窗口中使用。");
  }
  const hostOrigin = normalizeHostOrigin(options?.hostOrigin);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new OminiBridgeError("INVALID_ARGUMENT", "timeoutMs 必须是正整数。");
  }

  const pending = new Map<string, PendingRequest>();
  let initHandler: ((payload: BridgeHostInitPayload) => void) | null = null;
  let latestInit: BridgeHostInitPayload | null = null;
  let disposed = false;
  let sequence = 0;

  const nextId = (): string => {
    sequence += 1;
    const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    return `app-${sequence}-${random}`;
  };

  const assertAvailable = (): void => {
    if (disposed) throw new OminiBridgeError("BRIDGE_DISPOSED", "桥接客户端已释放。");
    if (window.parent === window) throw new OminiBridgeError("BRIDGE_UNAVAILABLE", "当前页面未嵌入宿主 iframe。");
  };

  const post = (message: BridgeOutgoingMessage): void => {
    window.parent.postMessage(message, hostOrigin);
  };

  const settlePending = (id: string, outcome: { payload: unknown } | { error: Error }): void => {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    window.clearTimeout(entry.timer);
    if ("error" in outcome) entry.reject(outcome.error);
    else entry.resolve(outcome.payload);
  };

  const request = (method: BridgeAppMethod, payload?: unknown): Promise<unknown> => {
    try {
      assertAvailable();
    } catch (error) {
      return Promise.reject(error);
    }
    const id = nextId();
    return new Promise<unknown>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pending.delete(id);
        reject(new OminiBridgeError("BRIDGE_TIMEOUT", `宿主未在 ${timeoutMs} 毫秒内响应 ${method}。`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      const message: BridgeOutgoingMessage = payload === undefined
        ? { protocol: BRIDGE_PROTOCOL, id, type: "request", method }
        : { protocol: BRIDGE_PROTOCOL, id, type: "request", method, payload };
      try {
        post(message);
      } catch {
        settlePending(id, { error: new OminiBridgeError("BRIDGE_UNAVAILABLE", "桥接消息发送失败。") });
      }
    });
  };

  const onMessage = (event: MessageEvent<unknown>): void => {
    if (event.origin !== hostOrigin || event.source !== window.parent) return;
    const data: unknown = event.data;
    if (!isRecord(data) || data.protocol !== BRIDGE_PROTOCOL) return;
    if (typeof data.id !== "string") return;

    if (data.type === "event" && data.method === "host:init") {
      const init = parseHostInit(data.payload);
      if (!init) return;
      latestInit = init;
      if (initHandler) initHandler(init);
      return;
    }

    if (data.type === "response") {
      if (isRecord(data.error)) {
        const code = typeof data.error.code === "string" ? data.error.code : "BRIDGE_ERROR";
        const message = typeof data.error.message === "string" ? data.error.message : "宿主拒绝了请求。";
        settlePending(data.id, { error: new OminiBridgeError(code, message) });
      } else {
        settlePending(data.id, { payload: data.payload });
      }
    }
  };

  window.addEventListener("message", onMessage);

  return {
    onInit(handler) {
      if (disposed) throw new OminiBridgeError("BRIDGE_DISPOSED", "桥接客户端已释放。");
      initHandler = handler;
      // 宿主初始化通知先于注册到达时立即补发，避免错过主题与语言。
      if (latestInit) handler(latestInit);
    },

    sendReady() {
      assertAvailable();
      post({ protocol: BRIDGE_PROTOCOL, id: nextId(), type: "event", method: "app:ready" });
    },

    resize(height) {
      if (!Number.isInteger(height) || height < 80 || height > 4000) {
        return Promise.reject(new OminiBridgeError("INVALID_ARGUMENT", "resize 高度必须是 80 到 4000 之间的整数。"));
      }
      return request("ui.resize", { height }).then(() => undefined);
    },

    toast(level, message) {
      if (!TOAST_LEVELS.includes(level)) {
        return Promise.reject(new OminiBridgeError("INVALID_ARGUMENT", "toast 级别无效。"));
      }
      const text = typeof message === "string" ? message.trim() : "";
      if (text.length === 0 || text.length > 180) {
        return Promise.reject(new OminiBridgeError("INVALID_ARGUMENT", "toast 内容长度必须在 1 到 180 个字符之间。"));
      }
      return request("ui.toast", { level, message: text }).then(() => undefined);
    },

    navigate(path) {
      if (!isSafeNavigationPath(path)) {
        return Promise.reject(new OminiBridgeError("INVALID_ARGUMENT", "navigate 仅接受站内路径。"));
      }
      return request("ui.navigate", { path }).then(() => undefined);
    },

    getUserToken() {
      // 令牌由宿主弹出用户确认后签发，超时等待覆盖用户操作时间。
      return request("auth.getUserToken").then(validateTokenGrant);
    },

    apiRequest(input) {
      let payload: AppApiRequestInput;
      try {
        payload = validateApiRequestInput(input);
      } catch (error) {
        return Promise.reject(error);
      }
      return request("api.request", payload).then((result) => result as ApiV1Response<unknown>);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      window.removeEventListener("message", onMessage);
      const error = new OminiBridgeError("BRIDGE_DISPOSED", "桥接客户端已释放。");
      for (const id of [...pending.keys()]) {
        settlePending(id, { error });
      }
      initHandler = null;
      latestInit = null;
    },
  };
}
