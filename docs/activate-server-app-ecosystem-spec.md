# 激活服务器 App 生态改制规格

状态：v1 契约已冻结并上线部署（`activate-icerya` `main` `64fdcc9`，运行于 `OminiTotal`）。适用对象：独立的激活与更新服务器项目（默认地址见 `src/lib/activation/server.ts` 的 `activationBaseUrl()`）。配套文档：[Omini App 与 API v1 规格](omini-app-v1-spec.md)、[接口标准](api/README.md)、[A/B 更新](update.md)、[蝴蝶锁](butterfly-lock.md)。

## 第 1 章：改制目标与边界

激活服务器现有职责为站点授权激活、A/B 更新包分发、法律文稿下发与 AI 登录回跳。本改制在不破坏既有授权协议的前提下，新增第三方 App 生态所需的 4 项云端能力：

1. App 商店目录查询、入库签名与短时下载票据签发。
2. 开发者身份登记、Ed25519 公钥管理与信任域证书（CA）签发。
3. Signed CRL 吊销清单服务（替代入站 Webhook）。
4. 付费 App 离线可验授权票据（同时兼容商业版实例与 Open Omini Space 实例）。

不可变约束：自托管站点的稳态可用性不得被激活服务器瞬时故障阻断。除收到经 Ed25519 签名的明确吊销指令外，客户端一律按本地缓存与 48 小时宽限期运行。激活服务器禁止主动向自托管站点发起入站连接。

## 第 2 章：密钥体系与轮换规范

现有激活令牌签名密钥（`src/lib/activation/token.ts`）与 App 生态签名密钥必须物理隔离，按用途分配独立 `kid` 前缀与 Ed25519 密钥对：

| 密钥用途 | `kid` 前缀 | 签名对象 | 客户端校验位置 |
| --- | --- | --- | --- |
| 站点激活令牌（现有） | `act-` | 站点授权载荷 | `src/lib/activation/token.ts` |
| App 商店包签名 | `store-` | `.omniapp` 包摘要与 `manifest.json`（生成 `signatures/store.sig`） | Omini App Manager |
| 吊销清单签名 | `crl-` | Signed CRL 规范化 JSON 载荷 | Omini App Manager |
| 开发者证书 CA | `devca-` | 开发者证书与信任域 `cert-chain.json` | Omini App Manager |
| 付费 App 授权票据 | `ent-` | 离线可验 App 权益票据 | Omini App Manager |

轮换流程：生成新密钥并先将新公钥随客户端版本或配置发布；切换服务端新签名使用新 `kid`；旧公钥至少保留至最大票据有效期或宽限期（默认 48 小时以上）结束后再下线；严禁复用旧 `kid` 或跨用途混签。

## 第 3 章：App 商店目录与签名包分发

### 3.1 入库审核流水线

1. 开发者上传 `.omniapp`（`.tar.gz`，上限 64 MiB）与 `manifest.json`、`checksums.sha256`、`signatures/developer.sig`。
2. 服务端执行流式大小校验、Zip-Slip 与符号链接拒收检查，校验 `developer.sig` 与证书有效性。
3. 审核通过后使用 `store-` 密钥签发 `signatures/store.sig`，写入不可变对象存储键并记录包体 SHA-256。

### 3.2 对外端点

| 端点 | 方法 | 鉴权 | 返回与边界 |
| --- | --- | --- | --- |
| `/api/v1/apps/catalog` | GET | 匿名或 Manager 实例标识 | 游标分页目录：`appId`、`name`、`latestVersion`、`coreVersionRange`、`sha256`、`pricingKind`（`free` / `paid`）、`summary` |
| `/api/v1/apps/[appId]/download-ticket` | POST | 免费 App（含内置增值）须登录 Omini ID 或持有商业许可并限流；付费 App 必须校验有效商业闭源许可（`licenseCode`、`deviceId`、`domain`），无许可返回 `403 COMMERCIAL_LICENSE_REQUIRED` | 返回 10 分钟有效的签名下载 URL、包体 `sha256`、`sizeBytes`、`storeKid` 与 `expiresAt` |

下载端点必须返回明确 `Content-Length` 与 `sha256`，Manager 仍须在流式下载过程中独立执行字节上限与摘要核验。

## 第 4 章：开发者证书与信任域签发（CA）

开发者提交账户信息、用途与本地生成的 Ed25519 公钥（服务端禁止代管或存储开发者私钥），通过校验后由 `devca-` 密钥签发 `cert-chain.json`：

```json
{
  "schema": "omini.dev-cert/v1",
  "developerId": "dev_01j...",
  "displayName": "Acme Studio",
  "publicKey": "<base64url-spki-ed25519>",
  "fingerprint": "<sha256-hex>",
  "trustKind": "developer",
  "allowedDomains": [],
  "issuedAt": "2026-12-29T00:00:00Z",
  "expiresAt": "2027-12-29T00:00:00Z",
  "caKid": "devca-2026-01",
  "signature": "<base64url-ed25519>"
}
```

当 `trustKind` 为 `trust-domain` 时，`allowedDomains` 必填且仅允许规范化小写主机名或 Punycode（对齐 `src/lib/site-domain.ts`），禁止 `*` 全通配。

查询端点：`GET /api/v1/apps/developers/[fingerprint]`，返回证书状态（`active` / `revoked` / `expired`）、公开显示名与证书原文，供自托管管理员在 Dashboard 导入前核验。

## 第 5 章：Signed CRL 吊销清单服务

使用主动出站轮询替代入站 Webhook，消除 NAT 部署不可达与网络波动导致的误吊销。

- 端点：`GET /api/v1/apps/crl`
- 缓存与限流：必须支持 `ETag` 与 `If-None-Match`（未变更返回 `304 Not Modified`），限流时返回 `429` 与 `Retry-After`；Manager 默认每 1 小时轮询，失败按指数退避重试，宽限期 48 小时。

响应形状：

```json
{
  "version": 42,
  "kid": "crl-2026-01",
  "issuedAt": "2026-12-29T03:00:00Z",
  "nextUpdate": "2026-12-29T04:00:00Z",
  "revokedDevelopers": [
    { "fingerprint": "<sha256-hex>", "reason": "key_compromise", "revokedAt": "2026-12-29T02:10:00Z" }
  ],
  "revokedApps": [
    { "appId": "dev.example.bad-app", "versions": ["1.0.0"], "reason": "policy", "revokedAt": "2026-12-29T02:30:00Z" }
  ],
  "signature": "<base64url-ed25519>"
}
```

服务端防回滚与向前兼容约束：`version` 单调递增；Manager 仅接受 `version` 大于本地缓存且 `signature` 通过 `crl-` 公钥验证的清单。清单、证书与吊销清单的验签必须基于剥离 `signature` 后的原始完整 JSON（递归排序对象键、保留数组顺序、压缩 JSON），解析时忽略未来新增字段，保证既有客户端不因新增字段报错，同时任何被篡改的新增字段仍会被拒签。收到明确吊销项时立即隔离对应 App；网络不可达或 `5xx` 仅触发后台告警，直至超过 `nextUpdate` 加 48 小时宽限期才降级暂停。

## 第 6 章：付费 App 授权票据与开源版兼容

| 实例类型 | 商店与能力边界 | 票据校验依据 |
| --- | --- | --- |
| 商业版 Omini Space | 内置官方 Omini Store，可下载免费与付费 App | 绑定 `licenseCode`、`deviceId` 与 `domain`，由 `ent-` 签发离线可验 Ed25519 票据（含 `appId`、`entitlementId`、`domain`、`expiresAt`） |
| Open Omini Space | 不内置官方 Omini Store，预留接口允许可选安装闭源 Omini App Manager；支持开放协议、侧载、自定义侧载仓库扫描与信任域；登录 Omini ID 后仅可下载免费 App（含内置增值） | 下载付费 App 必须验证商业闭源许可，无商业许可返回 `403 COMMERCIAL_LICENSE_REQUIRED`；免费 App 下载仍须登录 Omini ID 并执行限流 |

票据有效期建议 7 天，由 Manager 在稳态运行期间异步续期；离线或短暂断网时按本地未过期票据继续运行，过期后仅暂停付费 App 并提示续期，不影响 Core 主站功能。

### 迁移与灰度清单

1. 先在激活服务器生成并登记 4 套独立 Ed25519 密钥对（`store-`、`crl-`、`devca-`、`ent-`），不改动现有 `act-` 密钥。
2. 先上线只读端点（`/api/v1/apps/catalog`、`/api/v1/apps/crl`、`/api/v1/apps/developers/[fingerprint]`）并验证 `ETag` 与签名防回滚。
3. 再开放开发者证书签发与入库签名流水线，使用测试 `.omniapp` 包完成全链路端到端演练。
4. 最后启用付费 App 下载票据与 Open Omini Space 账号绑定流程，确保商业版与社区版均不出现凭据泄漏。
