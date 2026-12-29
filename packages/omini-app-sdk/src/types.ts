/** Omini App 清单与桥接协议的纯类型定义，不依赖宿主仓库代码。 */

export type OminiAppPlatform = "x86-64" | "arm" | "unified";

export type OminiAppTrustTier = "store" | "developer" | "trust-domain" | "sideload";

export type OminiAppRuntimeTier = "light" | "container";

export interface OminiAppContainerSpec {
  image: string;
  port: number;
  memoryMb: number;
  cpus: number;
  healthPath: string;
}

export interface OminiAppPermissionScopes {
  coreScopes: string[];
  userScopes: string[];
}

export interface OminiAppDashboardEntry {
  label: string;
  icon?: string;
  /** 相对 dist/ 的入口路径，禁止包含 .. 或查询协议。 */
  path: string;
}

export interface OminiAppPageTemplateDeclaration {
  id: string;
  /** 相对包根的模板文件路径，必须以 templates/ 开头。 */
  file: string;
  /** 相对 dist/ 的页面入口路径。 */
  entryPath: string;
}

export interface OminiAppUi {
  dashboardEntry?: OminiAppDashboardEntry;
  publicNamespace?: string;
  pageTemplates: OminiAppPageTemplateDeclaration[];
}

export interface OminiAppIpcExport {
  capability: string;
  description: string;
  allowFileTransfer: boolean;
  maxPayloadBytes: number;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}

export interface OminiAppIpcImport {
  targetAppId: string;
  capability: string;
  required: boolean;
}

export interface OminiAppIpc {
  exports: OminiAppIpcExport[];
  imports: OminiAppIpcImport[];
}

export interface OminiAppManifest {
  schema: "omini.app-manifest/v1";
  id: string;
  name: string;
  version: string;
  build?: number;
  author?: string;
  platform?: OminiAppPlatform;
  homepage?: string;
  license?: string;
  apiVersion: "v1";
  coreVersionRange: string;
  runtimeTier: OminiAppRuntimeTier;
  container?: OminiAppContainerSpec;
  trustTier: OminiAppTrustTier;
  description?: string;
  permissions: OminiAppPermissionScopes;
  ui: OminiAppUi;
  ipc: OminiAppIpc;
  /** 开发者自定义扩展区，管理器不解析内部键值。 */
  extra?: Record<string, unknown>;
}

export type ApiV1ErrorCategory = "auth" | "format" | "request" | "chain" | "system";

export type ApiV1ErrorCode =
  | "AUTH_MISSING"
  | "AUTH_INVALID_SIGNATURE"
  | "AUTH_TOKEN_EXPIRED"
  | "APP_AUTHORIZATION_REQUIRED"
  | "APP_SUSPENDED"
  | "APP_REVOKED"
  | "SCOPE_DENIED"
  | "DOMAIN_TRUST_MISMATCH"
  | "INVALID_JSON"
  | "UNSUPPORTED_CONTENT_TYPE"
  | "SCHEMA_VALIDATION_FAILED"
  | "PAYLOAD_TOO_LARGE"
  | "ENDPOINT_NOT_FOUND"
  | "RESOURCE_NOT_FOUND"
  | "METHOD_NOT_ALLOWED"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "CHAIN_NONCE_REPLAY"
  | "CHAIN_TIMESTAMP_SKEW"
  | "BRIDGE_UNAVAILABLE"
  | "BRIDGE_AUTH_FAILED"
  | "IPC_TARGET_UNREACHABLE"
  | "UPSTREAM_TIMEOUT"
  | "MANAGER_NOT_INSTALLED"
  | "SYSTEM_LOCKED"
  | "MAINTENANCE_MODE"
  | "INTERNAL_ERROR";

export interface ApiV1Success<T> {
  ok: true;
  data: T;
  requestId: string;
}

export interface ApiV1ErrorDetail {
  code: ApiV1ErrorCode;
  category: ApiV1ErrorCategory;
  message: string;
  retryable: boolean;
  details?: Record<string, string[] | string>;
}

export interface ApiV1Failure {
  ok: false;
  error: ApiV1ErrorDetail;
  requestId: string;
}

export type ApiV1Response<T> = ApiV1Success<T> | ApiV1Failure;

export type BridgeProtocol = "omini-bridge/v1";

export type BridgeToastLevel = "info" | "success" | "warning" | "error";

/** 由 App 页面发往宿主的方法。host:init 只由宿主发出。 */
export type BridgeAppMethod =
  | "app:ready"
  | "ui.resize"
  | "ui.toast"
  | "ui.navigate"
  | "auth.getUserToken"
  | "api.request";

export type BridgeMethod = BridgeAppMethod | "host:init";

export interface BridgeHostInitContext {
  appId: string;
  surface: string;
}

export interface BridgeHostInitPayload {
  /** 宿主在 iframe 加载时先发送 ready: false 的预通知，此时不携带主题与语言。 */
  ready?: boolean;
  theme?: "light" | "dark";
  locale?: string;
  context?: BridgeHostInitContext;
}

export interface BridgeOutgoingMessage {
  protocol: BridgeProtocol;
  id: string;
  type: "request" | "event";
  method: BridgeAppMethod;
  payload?: unknown;
}

export interface BridgeHostInitMessage {
  protocol: BridgeProtocol;
  id: string;
  type: "event";
  method: "host:init";
  payload?: BridgeHostInitPayload;
}

export interface BridgeErrorPayload {
  code: string;
  message: string;
}

export interface BridgeResponseMessage {
  protocol: BridgeProtocol;
  id: string;
  type: "response";
  method: BridgeAppMethod;
  payload?: unknown;
  error?: BridgeErrorPayload;
}

export type BridgeMessage = BridgeOutgoingMessage | BridgeHostInitMessage | BridgeResponseMessage;

export interface AppUserTokenGrant {
  token: string;
  expiresIn: number;
}

/** api.request 载荷，签名由 App 页面按侧载签名规范生成。 */
export interface AppApiRequestInput {
  path: string;
  method?: "GET";
  timestamp: string;
  nonce: string;
  signature: string;
  token?: string;
}
