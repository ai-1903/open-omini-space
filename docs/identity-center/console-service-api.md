# 身份控制台服务接口

本文为 2026-09-12 制定的控制台契约，原记录标为待实现；本轮未核验各函数当前实现。后续总体状态见 [身份规格](spec.md)，页面职责见 [前端交接](frontend-handoff.md)。不能按初稿状态断言当前函数全部缺失，也不能把签名声明视为实现完成。

## 1. 服务与通用约定

接口位于 `src/lib/identity/console/`，按页面分文件，使用 `server-only`。安全决策必须由服务执行，页面隐藏控件不能替代保护。

| 项目 | 契约 |
| --- | --- |
| 敏感字段 | 列表和详情不返回 clientSecretHash、secretHash，仅返回 hasSecret；明文只在创建或轮换时返回一次 |
| 分页 | offset，`{ items: T[]; total: number }`；`page`、`pageSize` 默认 1、50，上限 200 |
| 错误 | 抛带 IdentityErrorCode 的异常，Server Action 映射为项目 fail，不在服务返回 ok:false |
| 排序 | 一般按 createdAt desc、id；系统或本站对象优先的例外由服务执行 |
| 时间 | 服务返回 Date，界面负责时区和格式；公开数据契约的 ISO 字符串另由投影层处理 |
| 审计 | 写操作记录事件；原稿记有 13 条登记，本轮未核验 |
| 用户信息 | 通过 `src/lib/identity/directory.ts`，console 不直接查询 users |
| 鉴权 | 页面和 Server Action 校验角色；服务同时执行对象级业务不变量 |

```ts
export type IdentityErrorCode =
  | "not_found"
  | "system_locked"
  | "invalid_input"
  | "conflict"
  | "mode_mismatch";
```

分别表示对象不存在、系统对象锁定、输入非法、唯一性冲突、模式不允许。

## 2. 仪表盘

路由：`/dashboard/identity`。

```ts
export type IdentityOverview = {
  mode: { enabled: boolean; role: "hub" | "spoke" };
  users: { total: number; linked: number };
  counts: { products: number; clients: number; interkeys: number };
  recent: { logins: number; authorizations: number; failures: number };
  warnings: Array<{ code: string; message: string }>;
};
export async function getIdentityOverview(): Promise<IdentityOverview>;
```

linked 为存在 identity_links 的用户；recent 为近 7 天身份事件。warnings 至少覆盖 SYSTEM_KEY 缺失、outbound 凭据过期或 30 天内到期、主站缺本站产品/应用/interkey、active 应用 redirect_uris 为空。空数组表示未发现上述警告，不替代完整健康证明。

## 3. 设置与作用域

基础文本、外观通过设置系统，原稿为 10 项外观及文本、4 项模式相关设置，无独立查询函数。作用域需要包含名称、说明、默认授权、敏感性和排序的注册表：

```ts
export type IdentityScope = {
  id: string;
  label: string;
  description: string;
  defaultGranted: boolean;
  sensitive: boolean;
  sortOrder: number;
};
export async function listScopes(): Promise<IdentityScope[]>;
export async function createScope(input: Omit<IdentityScope, "sortOrder">): Promise<IdentityScope>;
export async function updateScope(id: string, input: Partial<IdentityScope>): Promise<IdentityScope>;
export async function deleteScope(id: string): Promise<void>;
export async function reorderScopes(idsInOrder: string[]): Promise<void>;
```

任意 client.allowed_scopes 或 consent.scopes 仍引用时，服务拒绝删除 scope。原稿未决定使用 identity_scopes 表还是 site_settings JSONB；不能把曾讨论的迁移 0025 当作已分配编号。`parseScope`、`disallowedScopes` 处理字符串，不替代注册表。

## 4. 互联凭据与本站自调用

2026-09-12 决定使用标准 OIDC，取消 interkey/handshake、directory、exchange 自研协议。不做用户目录同步或全库复制；从站按 sub 即时建本地用户（JIT）。identity_interkeys 保留为 RP 持有凭据。

```ts
export type InterkeySummary = {
  id: string;
  label: string;
  keyId: string;
  direction: "inbound" | "outbound";
  remoteIssuer: string | null;
  isSelf: boolean;
  status: "active" | "disabled" | "revoked";
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  keyVersion: number;
  rotatedFromId: string | null;
  createdAt: Date;
};
export async function listInterkeys(): Promise<InterkeySummary[]>;
export async function createInterkey(input: {
  label: string;
  direction: "inbound" | "outbound";
  remoteIssuer?: string | null;
  expiresAt?: Date | null;
}): Promise<{ interkey: InterkeySummary; secret: string }>;
export async function rotateInterkey(id: string): Promise<{ interkey: InterkeySummary; secret: string }>;
export async function revokeInterkey(id: string): Promise<void>;
export async function setInterkeyStatus(id: string, status: "active" | "disabled"): Promise<void>;
```

- keyId 为公开 client_id；outbound 必须给 remoteIssuer，inbound 无此要求。
- isSelf 由服务根据 remote_issuer 与本站 issuer 计算，非新增列；始终排第一，撤销时抛 system_locked。
- 轮换新增一行并替代旧凭据；原稿称旧状态 superseded，但摘要枚举未包含该值，准确存储与返回状态需核验，不能直接扩展枚举。
- 创建与轮换的 secret 仅返回一次；原稿未完成轮换，不允许界面自行生成和写入密钥。

本站同时为 IdP 与首个 RP，两份存储必须同步：

| 存储 | 值与用途 |
| --- | --- |
| identity_clients 的 is_system 行 | client_secret_hash，IdP 校验 token 请求 |
| identity_interkeys 的本站 outbound 行 | secret_encrypted，RP 提交 token 请求 |

两者表示同一 secret，对应 `identity_interkeys_secret_matches_direction`。`injectInterkeyIntoSelf()` 表达本站注入流程，轮换与注入应同步写入，失败或不一致必须告警；界面显示两份状态，不能只显示其中一份。远端 outbound 行按 remote_issuer 与本站行区分。

## 5. 会话与审计

```ts
export type IdentitySession = {
  id: string;
  kind: "access" | "refresh" | "id";
  clientId: string;
  clientName: string | null;
  userId: string;
  userLabel: string;
  scopes: string[];
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
};
export async function listIdentitySessions(
  input?: { page?: number; pageSize?: number; onlyActive?: boolean; clientId?: string },
): Promise<{ items: IdentitySession[]; total: number }>;
export async function revokeSession(id: string, reason: string): Promise<void>;

export type IdentityEvent = {
  id: string;
  type: string;
  occurredAt: Date;
  ipPrefix: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown> | null;
};
export async function listIdentityEvents(input?: {
  page?: number; pageSize?: number;
  type?: string;
  since?: Date; until?: Date;
}): Promise<{ items: IdentityEvent[]; total: number }>;
export async function listIdentityEventsForExport(input?: {
  type?: string; since?: Date; until?: Date;
}): Promise<IdentityEvent[]>;
```

会话 id 为 identity_tokens.id。客户端关联缺失时 clientName 为 null，不丢行；用户标签经 directory 获取。metadata 可含设备、网段、client_id、scope、grant_type，不得包含令牌，事件 metadata 永不索引。

revokeSession 写理由并记录事件，撤销后立即不可用。事件 type 支持前缀匹配，identity. 范围不等于全站日志。导出契约为全部匹配行；规模扩大需另评流式方案，不得静默截断。

## 6. 产品

```ts
export type ProductSummary = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  status: "active" | "archived";
  isSystem: boolean;
  clientCount: number;
  createdAt: Date;
};
export async function listProducts(): Promise<ProductSummary[]>;
export async function createProduct(input: {
  slug: string; name: string; description?: string | null; logoUrl?: string | null;
}): Promise<ProductSummary>;
export async function updateProduct(id: string, input: Partial<{
  name: string; description: string | null; logoUrl: string | null; status: "active" | "archived";
}>): Promise<ProductSummary>;
export async function deleteProduct(id: string): Promise<void>;
```

系统产品排第一，禁止删除。slug 执行 notBlank 与唯一性校验，冲突抛 conflict。仍有应用时拒绝删除，防止外键 cascade 连带删除应用和令牌。

## 7. 应用

```ts
export type ClientSummary = {
  id: string;
  clientId: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  productId: string;
  productName: string;
  allowedOrigins: string[];
  redirectUris: string[];
  allowedScopes: string[];
  clientType: "confidential" | "public";
  status: "active" | "disabled";
  isSystem: boolean;
  hasSecret: boolean;
  lastUsedAt: Date | null;
  activeConsentCount: number;
  createdAt: Date;
};
export async function listClients(input?: { productId?: string }): Promise<ClientSummary[]>;
export async function createClient(input: {
  productId: string;
  name: string;
  clientId?: string;
  description?: string | null;
  logoUrl?: string | null;
  allowedOrigins: string[];
  redirectUris: string[];
  allowedScopes: string[];
  clientType: "confidential" | "public";
}): Promise<{ client: ClientSummary; clientSecret: string | null }>;
export async function updateClient(id: string, input: Partial<{
  name: string; description: string | null; logoUrl: string | null;
  allowedOrigins: string[]; redirectUris: string[]; allowedScopes: string[];
  status: "active" | "disabled";
}>): Promise<ClientSummary>;
export async function deleteClient(id: string): Promise<void>;
export async function rotateClientSecret(id: string): Promise<{ clientSecret: string }>;
```

服务规则：

- 系统应用排第一，禁止删除。
- App ID、白名单域和回调地址构成必需注册信息。clientId 省略时生成 `ice_<随机>`，提供时查重；两个地址数组非空。
- redirectUris 各项必须为绝对 HTTP(S) URL，匹配规则复用 oauth/redirect.ts，不能重复实现；白名单校验不替代逐字符回调匹配。
- public 客户端创建时 clientSecret 为 null，拒绝 secret 轮换。confidential 新 secret 仅返回一次，旧 hash 立即失效。
- 缩减 allowedScopes 时必须处理已有 consent；自动收窄或报警的取舍在原稿未定，不能静默保留不一致授权。

## 8. 授权记录

```ts
export type ConsentSummary = {
  id: string;
  userId: string;
  userLabel: string;
  clientId: string;
  clientName: string | null;
  productName: string | null;
  scopes: string[];
  grantedAt: Date;
  revokedAt: Date | null;
};
export async function listConsents(input?: {
  page?: number; pageSize?: number;
  userId?: string; clientId?: string; onlyActive?: boolean;
}): Promise<{ items: ConsentSummary[]; total: number }>;
export async function revokeConsent(id: string): Promise<void>;
```

撤销授权必须同步撤销该用户在该应用的 refresh token；仅更新 consent 显示状态无效。现有 revokeTokensForClient 需按 user、client 范围评审，禁止扩大撤销对象。

## 9. 发现文档与连接测试

```ts
export type DiscoveryDocument = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  introspectionEndpoint: string;
  revocationEndpoint: string;
  jwksUri: string;
  scopesSupported: string[];
  responseTypesSupported: string[];
  grantTypesSupported: string[];
  codeChallengeMethodsSupported: string[];
  idTokenSigningAlgValuesSupported: string[];
};
export async function getDiscoveryDocument(): Promise<DiscoveryDocument>;

export type InterkeyProbe = {
  ok: boolean;
  issuer?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  latencyMs: number;
  error?: string;
};
export async function testInterkeyConnection(id: string): Promise<InterkeyProbe>;
```

展示值与真实端点复用同一来源，不维护第二份常量。连接测试获取远端 `/.well-known/openid-configuration`，分别区分无法获取与 issuer 不匹配；后者必须说明配置身份不一致，不能误导为网络故障。

授权页预览使用示例数据，不产生真实授权，无服务函数；历史完成记录为 `0dbd2ba`。

## 10. 模式切换

通过 BESPOKE_PANELS 和服务动作处理，不能直接套用通用设置表单。

```ts
export async function getIdentityMode(): Promise<{
  enabled: boolean; role: "hub" | "spoke";
  spokeIssuer: string | null; bindingGraceDays: number;
}>;
export async function setIdentityMode(input: {
  enabled: boolean; role: "hub" | "spoke";
  spokeIssuer?: string | null; bindingGraceDays?: number;
}): Promise<void>;
export async function provisionSelfHosting(): Promise<{
  product: ProductSummary;
  client: ClientSummary;
  clientSecret: string | null;
  interkey: InterkeySummary;
  interkeySecret: string;
}>;
```

模式写入、identity.modeChanged 事件、主站自建对象、从站绑定迁移须按批准的事务边界整体完成，失败整体回滚。provisionSelfHosting 必须幂等，不重复创建本站产品、应用和互联凭据，回调地址自动配置。

原稿要求切从站时给全部未绑定用户写 binding_deadline，与总体规格“首次登录加 N 天”的时机存在差异；执行前须按批准决定统一，不在文档优化中选定新业务规则。

## 11. 边界、待决与实施顺序

不新增通用查询构建器、GraphQL、批量接口或控制台缓存；每页按需调用。协议语义修改由 OAuth 模块负责，不能为接入控制台擅改 oauth。

原稿实施顺序为产品与应用、互联凭据、仪表盘与审计。scope 持久化、授权范围缩减处理、迁移期限时机及轮换状态需明确后实施；签名清单不代替角色、权限、失败和真实流程验收。
