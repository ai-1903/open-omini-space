# Omini Space API v1 与第三方 App 沙箱体系规格

状态：API v1 契约已冻结（P1–P3 已落地，P4 生态运营按需增量扩展）。冻结基线：`icerya-space` `main` `c67828d`、`open-omini-space` `main` `53f8c5a`、`activate-icerya` `main` `64fdcc9`（已部署）。配套文档：[接口标准](api/README.md)、[接口目录](api/catalog.md)、[数据契约](data-contract.md)、[蝴蝶锁](butterfly-lock.md)、[A/B 更新](update.md)、[身份中心](identity-center/spec.md)、[云集成与位置服务](cloud-integration.md)。

已确认的架构前提：

1. 一期采用无 `docker.sock` 的轻量目录沙箱，通过 A/B 目录原子切换更新，UI 托管在通配子域名独立源经 `iframe` 渲染。
2. 一般侧载 App 反转非对称密钥方向（系统仅存公钥，App 持私钥签名）；开发者签名吊销采用 Manager 出站轮询 Signed CRL 并保留宽限期。
3. Omini App 管理器作为可选安装组件。未安装或未配对时关闭对外 `/api/v1/*`，个人脚本工具通过自定义配置项与自定义 JS 实现。
4. 所有第三方 App 在各自独立沙箱中运行，跨 App 数据传输必须经过 Omini App 管理器 IPC 总线。

## 第 1 章：架构总览与不变量

以下约束在所有阶段必须保持：

1. 默认拒绝：未配对管理器、验签失败、权限缺失、域名不符、CRL 超出宽限期或依赖不可用时，必须返回明确错误码，禁止放行或返回空成功。
2. 公开数据显式投影：`/api/v1/*` 禁止直接序列化整表行；所有集合读取必须经过 `src/lib/data/` 的 `project()` 与 `redact` 回调，受保护正文在取数与投影阶段隔离。
3. 蝴蝶锁联动：Core 启用高级保护且进程重启未解锁时，中间件在业务查询前返回 `503 SYSTEM_LOCKED`；Manager 禁止将 Core 解密后的敏感数据或 `SYSTEM_KEY` 落盘缓存。
4. 沙箱与网络隔离：第三方 App 禁止直连 PostgreSQL、禁止共享宿主机或彼此的挂载卷、禁止容器间直连；跨 App 数据与文件交换必须经 Manager IPC 总线。
5. `iframe` 跨源边界：禁止第三方 App 的 `iframe` 与 Dashboard 同源并同时开启 `allow-same-origin` 与 `allow-scripts`；第三方 UI 必须托管在通配子域名独立源。
6. 可选安装边界：未安装或未配对 Omini App Manager 时，Core 必须零依赖正常启动，内置 App 与内置页面模板保持可用，对外 `/api/v1/*` 统一返回 `503 MANAGER_NOT_INSTALLED`。

| 分层 | 核心职责 | 不可越界项 |
| --- | --- | --- |
| Omini Space Core（Next.js 与 PG） | 权威数据与保护边界、`src/lib/data/` 投影、OIDC 身份中心、蝴蝶锁、`/api/v1/*` 端点、后台侧边栏与 `PageTemplatePicker`、`iframe` 宿主与 `postMessage` 桥 | 不直接运行第三方 App 代码；不暴露 `docker.sock`、`SYSTEM_KEY` 或 `data` 密钥环 |
| Omini App Manager（可选 Sidecar） | 包下载/解压/验签、Store 绿色 App 定时核验、Signed CRL 轮询、App 沙箱卷与 A/B 切换、API 代理网关、跨 App IPC 总线、首次授权队列 | 不直连 Core 数据库（仅走 Core 控制面 API）；不缓存 Core 敏感明文 |
| 第三方 App 沙箱（独立卷或容器） | 只读运行产物（`releases/a`、`releases/b`）、私有数据区（`data/`）、跨 App 接收区（`inbox/`）；前端构建产物经 `*.apps.<domain>` 渲染到 `iframe` | 不可读写其他 App 目录；不可直连 DB 或其他 App 网络地址 |
| Omini Cloud（远端服务） | 官方商店包仓库、Store Ed25519 签名、开发者证书链与 Signed CRL 吊销清单、未来付费 App 授权票据 | 不主动入站连接自托管站点（仅接受 Manager 出站 HTTPS） |

```mermaid
flowchart LR
  Browser["Browser (Dashboard / 前台)"] --> Core["Omini Space Core (Next.js / api/v1 / OIDC)"]
  Browser -.->|"iframe (通配子域 *.apps.domain)"| AppA
  Core <-->|"Docker Internal Net (双向签名)"| Manager["Omini App Manager (可选 Sidecar)"]
  Manager -->|"独立卷/容器 + 禁 ICC"| AppA["App A 沙箱 (releases/a,b + data + inbox)"]
  Manager -->|"独立卷/容器 + 禁 ICC"| AppB["App B 沙箱 (releases/a,b + data + inbox)"]
  AppA -.->|"禁止直连 / 禁止共享卷"| AppB
  Core --> DB[("PostgreSQL (仅 Core 可访问)")]
  Manager -->|"出站 HTTPS (Signed CRL / 商店包)"| Cloud["Omini Cloud"]
```

P1–P3 已完成 Core 协议面、可选 Manager 沙箱与 IPC、SDK/CLI、受限容器代理规范及云端激活服接口；后续仅保留真实泛域名 TLS 联调与受限容器代理实测，以及按需增量扩展（不破坏 v1 契约）。

## 第 2 章：`.omniapp` 包规范、`manifest.json` 与四层签名体系

### 2.1 归档目录布局

统一采用 `.omniapp`（标准 `.tar.gz`，兼容 Alpine busybox tar）。解压前必须执行流式字节上限检查（默认单包上限 64 MiB）、禁用绝对路径与 `..` 路径穿越（Zip-Slip 防护）、拒绝符号链接与硬链接逃逸。

```text
acme-gallery-1.2.0.omniapp  (.tar.gz)
├── manifest.json                 # 核心声明（Schema v1）
├── checksums.sha256              # 包内全部文件的规范相对路径与 SHA-256
├── signatures/
│   ├── developer.sig             # Ed25519 签名（base64url），覆盖 manifest.json 与 checksums.sha256
│   ├── store.sig                 # 仅绿色 App：Omini Store Ed25519 签名，含 kid
│   └── cert-chain.json           # 开发者证书链、指纹与可选 allowed_domains
├── dist/                         # 前端静态构建产物（供 *.apps.<domain> 托管）
│   ├── dashboard/                # 后台嵌入页
│   └── pages/                    # 前台页面模板页
└── templates/                    # 可选：声明式页面模板 YAML（复用 template-schema.ts）
    └── gallery.yaml
```

### 2.2 `manifest.json` 完整示例（`omini.app-manifest/v1`）

```json
{
  "schema": "omini.app-manifest/v1",
  "id": "dev.acme.gallery",
  "name": "Acme 相册增强",
  "version": "1.2.0",
  "build": 101,
  "author": "Acme Studio",
  "platform": "unified",
  "homepage": "https://example.org/acme-gallery",
  "license": "MIT",
  "apiVersion": "v1",
  "coreVersionRange": ">=0.60.0 <1.0.0",
  "runtimeTier": "light",
  "trustTier": "store",
  "description": "扩展相册瀑布流与水印预览。",
  "permissions": {
    "coreScopes": [
      "collections:articleSummary:read",
      "collections:galleryPhoto:read"
    ],
    "userScopes": [
      "user:profile:read"
    ]
  },
  "ui": {
    "dashboardEntry": {
      "label": "Acme 相册",
      "icon": "gallery",
      "path": "/dashboard/index.html"
    },
    "pageTemplates": [
      {
        "id": "dev.acme.gallery.showcase",
        "file": "templates/gallery.yaml",
        "entryPath": "/pages/showcase.html"
      }
    ],
    "publicNamespace": "/apps/acme-gallery"
  },
  "ipc": {
    "exports": [
      {
        "capability": "media.exportWatermark",
        "description": "为指定图片生成水印预览",
        "allowFileTransfer": true,
        "maxPayloadBytes": 10485760,
        "inputSchema": { "type": "object", "required": ["transferId"] },
        "outputSchema": { "type": "object", "required": ["resultTransferId"] }
      }
    ],
    "imports": [
      {
        "targetAppId": "dev.omini.color-picker",
        "capability": "palette.extract",
        "required": false
      }
    ]
  }
}
```

标识与边界规则：`id` 为小写点分反向域名（`/^[a-z][a-z0-9]*(\.[a-z0-9-]+){2,}$/`），最大 64 字符；`build`、`author`、`platform`（`x86-64`、`arm`、`unified`）、`homepage`、`license` 均为可选元数据；`extra` 为开发者自定义扩展区，管理器不解析内部键值。清单、证书与吊销清单均采用向前兼容解析：验签必须覆盖剥离 `signature` 后的原始完整 JSON，解析时忽略未知新增字段。`ui.dashboardEntry.path` 与 `pageTemplates[].entryPath` 必须为 `dist/` 下相对路径，禁止含 `..` 或查询协议。`trustTier` 仅为包声明，最终等级以 Manager 验签结果为准。

### 2.3 四层信任模型与验签流程

| 来源等级 | 验签依据 | 定时校验与吊销策略 | 首次访问审批 |
| --- | --- | --- | --- |
| 商店绿色 App（`store`） | 内置 Omini Store Root Ed25519 公钥（支持 `kid` 轮换，模式同 `src/lib/activation/token.ts`）校验 `store.sig`、`developer.sig` 与 `checksums.sha256` | 安装时、Manager 启动时、每 6 小时定时核验摘要与签名；失败立即隔离并告警 | 基础安全运行免人工审批；新增敏感 `userScopes` 或跨 App IPC 仍须用户或管理员确认 |
| 受信任开发者 App（`developer`） | 管理员先在 Dashboard 导入开发者证书指纹；校验 `cert-chain.json` 与 `developer.sig` | Manager 每 1 小时出站拉取 Signed CRL（指数退避，宽限期 48 小时）。收到签名吊销指令立即隔离；断网仅告警，超 48 小时降级暂停 | 强制进入 `pending_authorization`，未批准前 API 返回 `403 APP_AUTHORIZATION_REQUIRED` |
| 信任域 App（`trust-domain`） | 在开发者签名基础上校验 `cert-chain.json` 内嵌的 `allowed_domains`（小写与 Punycode，禁止全通配 `*`），对齐 `src/lib/site-domain.ts` 的 `siteDomainOf()` | 安装与每次加载均比对当前站点域名；换域或域名不匹配立即返回 `403 DOMAIN_TRUST_MISMATCH` 并拒载 | 强制进入 `pending_authorization`，须管理员显式批准 |
| 一般侧载 App（`sideload`） | 反转非对称密钥：系统仅存公钥，私钥一次性签发给 App（或由 App 提交公钥）；可选简化模式为一次性高熵 API Secret（库内仅存 SHA-256 摘要） | 每次请求校验签名与防重放；支持管理员轮换密钥、冻结或吊销 | 强制进入 `pending_authorization`，未批准前拒绝全部数据与 IPC 访问 |

### 2.4 侧载与 Manager 请求签名规范（Ed25519）

签名原文由 5 行规范化 ASCII 文本经 `\n` 连接，使用 Ed25519 对 UTF-8 字节签名并编码为 `base64url`：

```text
请求头：
  X-Omini-App-Id: dev.acme.gallery
  X-Omini-Timestamp: 1798455273        # Unix 秒，服务端允许偏差 ±300s
  X-Omini-Nonce: 9f3a8c...             # 随机至少 16 字节 hex，300s 内防重放
  X-Omini-Signature: <base64url>

签名载荷（canonical string）：
  <UPPER_HTTP_METHOD>\n
  <PATH_WITH_SORTED_QUERY>\n
  <X-Omini-Timestamp>\n
  <X-Omini-Nonce>\n
  <LOWER_HEX_SHA256(RAW_REQUEST_BODY)>
```

## 第 3 章：`/api/v1/*` 契约、错误码目录与 Core-Manager 协议

### 3.1 统一响应信封与追踪头

沿用 [接口标准](api/README.md) 协议包装规范，新增 `requestId`、`category` 与 `retryable` 字段。所有 `/api/v1/*` 响应必须附带 `X-Request-Id`、`X-Omini-Api-Version: v1` 与 `Cache-Control: no-store`。

```ts
export type ApiV1ErrorCategory = "auth" | "format" | "request" | "chain" | "system";

export type ApiV1Success<T> = {
  ok: true;
  data: T;
  requestId: string;
};

export type ApiV1Failure = {
  ok: false;
  error: {
    code: ApiV1ErrorCode;
    category: ApiV1ErrorCategory;
    message: string;
    retryable: boolean;
    details?: Record<string, string[] | string>;
  };
  requestId: string;
};
```

`message` 仅返回安全可读文案，禁止包含内部堆栈、SQL 或凭据。

### 3.2 五大类机器可读错误码目录

| 类别 | 错误码 | HTTP | 可重试 | 触发条件与 App 处理建议 |
| --- | --- | --- | --- | --- |
| `auth` | `AUTH_MISSING` | 401 | 否 | 缺少鉴权头或令牌；检查请求签名配置 |
| `auth` | `AUTH_INVALID_SIGNATURE` | 401 | 否 | Ed25519 签名或 API Secret 校验失败；核对私钥与规范化载荷 |
| `auth` | `AUTH_TOKEN_EXPIRED` | 401 | 否 | 用户委托短时 JWT 过期；通过 `auth.getUserToken` 重新申请 |
| `auth` | `APP_AUTHORIZATION_REQUIRED` | 403 | 否 | 非商店 App 首次访问或 Scope 变更待管理员批准 |
| `auth` | `APP_SUSPENDED` / `APP_REVOKED` | 403 | 否 | App 被熔断暂停（含 CRL 超宽限期）或被明确吊销 |
| `auth` | `SCOPE_DENIED` | 403 | 否 | 请求未授权的集合、字段或 IPC 能力 |
| `auth` | `DOMAIN_TRUST_MISMATCH` | 403 | 否 | 信任域证书的 `allowed_domains` 不包含当前站点域名 |
| `format` | `INVALID_JSON` | 400 | 否 | 请求体无法解析为合法 JSON |
| `format` | `UNSUPPORTED_CONTENT_TYPE` | 415 | 否 | `Content-Type` 不受端点支持 |
| `format` | `SCHEMA_VALIDATION_FAILED` | 422 | 否 | 参数或请求体未通过 Zod 校验；字段错误见 `details` |
| `format` | `PAYLOAD_TOO_LARGE` | 413 | 否 | 请求体或 IPC 传输文件超出配额上限 |
| `request` | `ENDPOINT_NOT_FOUND` / `RESOURCE_NOT_FOUND` | 404 | 否 | 端点或目标记录不存在（草稿与受保护记录对外同返回 404） |
| `request` | `METHOD_NOT_ALLOWED` | 405 | 否 | HTTP 方法不受支持 |
| `request` | `CONFLICT` | 409 | 否 | 状态冲突、重复安装或路径认领被占用 |
| `request` | `RATE_LIMITED` | 429 | 是 | 触发按 `appId` 落库限流；遵循 `Retry-After` 头退避重试 |
| `chain` | `CHAIN_NONCE_REPLAY` | 401 | 否 | `X-Omini-Nonce` 在 300s 窗口内重复使用 |
| `chain` | `CHAIN_TIMESTAMP_SKEW` | 401 | 否 | 客户端与服务端时钟偏差超过 ±300 秒 |
| `chain` | `BRIDGE_UNAVAILABLE` / `BRIDGE_AUTH_FAILED` | 502 | 是/否 | Core 与 Manager 内部桥接断开或双向签名失败 |
| `chain` | `IPC_TARGET_UNREACHABLE` | 502 | 是 | 目标 App 沙箱未运行、已停用或无响应 |
| `chain` | `UPSTREAM_TIMEOUT` | 504 | 是 | 代理上游处理超时（默认 8 秒，对齐 `src/lib/services/cloud/http.ts`） |
| `system` | `MANAGER_NOT_INSTALLED` | 503 | 否 | 未安装或未配对 Omini App 管理器，对外 v1 API 关闭 |
| `system` | `SYSTEM_LOCKED` | 503 | 是 | Core 处于蝴蝶锁高级保护未解锁状态 |
| `system` | `MAINTENANCE_MODE` | 503 | 是 | 站点处于维护模式或 A/B 更新切换窗口 |
| `system` | `INTERNAL_ERROR` | 500 | 是 | 未预期内部故障；附 `requestId` 供日志追踪 |

### 3.3 Phase 1 首批开放的 `/api/v1/*` 端点清单

实现前必须先登记至 [接口目录](api/catalog.md) 并纳入 `scripts/check-api.ts` 检查：

| 端点 | 方法 | 鉴权与 Scope | 说明与数据边界 |
| --- | --- | --- | --- |
| `/api/v1/meta` | GET | 已授权 App | 返回站点显示名、Core 版本、`apiVersion: "v1"`、站点语言与域名 |
| `/api/v1/collections/[collection]` | GET | `collections:<name>:read` | 游标分页读取白名单公开集合：`articleSummary`、`essaySummary`、`momentSummary`、`pageSummary`、`category`、`tag`、`monumentEntry`、`travelRecordSummary`、`romanceEntrySummary`、`musicTrack` |
| `/api/v1/collections/[collection]/[id]` | GET | `collections:<name>:read` | 单条读取，严格经过 `src/lib/data/` 投影；受保护正文、草稿、`identity_*` 与 `keyring_entries` 禁止暴露 |
| `/api/v1/user/me` | GET | 用户委托 JWT + `user:profile:read` | 经 `project(USER, ...)` 返回当前登录用户非敏感资料，不含 `passwordHash` 或 MFA 秘密 |
| `/api/v1/manager/handshake` | POST | 一次性配对码（10 分钟有效） | Core 与 Manager 首次配对：交换双方 Ed25519 公钥并颁发 `manager_id`，不涉及 `SYSTEM_KEY` |
| `/api/v1/manager/sync-registry` | POST | Manager 双向签名 | 将已安装 App 状态、侧边栏入口与页面模板 YAML/hash 同步至 Core 的 `installed_apps` 与 `app_page_templates` |
| `/api/v1/manager/health` | GET | Manager 双向签名 | 返回 Core 锁定状态（蝴蝶锁）、维护模式、版本与时间，供 Manager 心跳与降级判定 |

### 3.4 Core 与 Manager 配对及蝴蝶锁时序

```mermaid
sequenceDiagram
  actor Admin as 管理员
  participant Core as Omini Space Core
  participant Mgr as Omini App Manager

  Admin->>Core: Dashboard 生成一次性配对码 (10 分钟 TTL)
  Admin->>Mgr: 启动 Manager (--profile apps) 并填入配对码
  Mgr->>Core: POST /api/v1/manager/handshake (pairingCode + managerPubKey)
  Core->>Core: 校验配对码并写入 app_manager_links
  Core-->>Mgr: managerId + corePubKey
  Note over Core,Mgr: 后续内部网络请求双向 Ed25519 签名
  Mgr->>Core: GET /api/v1/manager/health
  alt 蝴蝶锁未解锁
    Core-->>Mgr: 503 SYSTEM_LOCKED
    Mgr->>Mgr: 进入 fail-closed 降级态，拒绝向 App 放行数据
  else 正常已解锁
    Core-->>Mgr: 200 { locked: false, maintenance: false, version }
  end
```

## 第 4 章：类 iOS 沙箱存储布局与跨 App IPC 总线协议

### 4.1 一期轻量目录沙箱（零 `docker.sock`）

Manager 独享单一持久卷 `omini-apps-data`，挂载于 `/app-data`，内部对每个 App 强制路径隔离与符号链接禁令：

```text
/app-data/
├── tmp/                          # 流式下载、验签与解压暂存（失败即删）
├── crl/                          # 缓存的最新 Signed CRL 与上次成功时间戳
└── apps/
    └── dev.acme.gallery/
        ├── releases/
        │   ├── a/                # 只读槽 A（dist/ + templates/ + manifest.json）
        │   └── b/                # 只读槽 B（更新时写入非当前槽）
        ├── current               # 原子指针："a" 或 "b"
        ├── data/                 # App 私有数据区（默认配额 50 MiB）
        ├── inbox/                # 仅用于接收跨 App 传输文件（默认 TTL 24 小时）
        └── meta.json             # 版本、manifestHash、trustTier、lastVerifiedAt
```

原子更新流程：流式下载至 `tmp/`（边下边计字节），校验签名、摘要与 `coreVersionRange`，解压至非当前槽，复核产物完整性，原子替换 `current`（失败则保留旧槽），最后调用 `/api/v1/manager/sync-registry` 同步到 Core。停用或吊销默认保留 `data/` 与 Core 侧页面路径认领；卸载时由管理员显式选择保留数据或彻底清除目录。

### 4.2 跨 App IPC 总线协议

- 调用端点：`POST /bridge/v1/ipc/{targetAppId}/{capability}`
- 强制请求头：`X-Omini-Source-App`、`X-Omini-Request-Id`、`X-Omini-Timestamp`、`X-Omini-Nonce`、`X-Omini-Signature`
- 三重授权校验：Manager 必须同时确认目标 App 的 `manifest.ipc.exports` 已声明该 `capability`、源 App 的 `manifest.ipc.imports` 已声明该依赖、管理员已在 Dashboard 批准 `(sourceAppId -> targetAppId, capability)`。任一不满足返回 `403 SCOPE_DENIED`。
- 文件跨 App 传输（Copy-on-Transfer）：`allowFileTransfer: true` 时，源 App 提交文件流至 Manager；Manager 校验大小与 MIME 白名单后复制副本至目标 App 的 `inbox/<transferId>-<sanitizedName>`，仅向目标 App 传递逻辑 `transferId`，禁止暴露宿主机真实路径或共享挂载目录。

### 4.3 二期容器化后端 App 预留

含独立后端进程的 App（`runtimeTier: "container"`）在 Phase 3 引入：每个 App 拥有独立容器、独立命名卷 `omini-app-<appId>-data`，以及关闭容器间直连（`com.docker.network.bridge.enable_icc: "false"`、`internal: true`）的专用桥接网络。对外仍统一使用上述 `/bridge/v1/ipc/*` 与 `/api/v1/*` 协议，一期与二期契约保持兼容。

## 第 5 章：通配子域名 `iframe` 与 `postMessage` RPC 桥协议

### 5.1 源隔离与反向代理配置

- 主站源：`https://space.example.com`（持有管理员会话 Cookie）。
- 第三方 App 源：`https://<appSlug>.apps.example.com/<entryPath>`（`appSlug` 由 `appId` 的规范化摘要或唯一短名派生，每个 App 独占一个 origin，隔离 Cookie、`localStorage` 与 DOM）。
- `iframe` 最小权限属性：`sandbox="allow-scripts allow-forms allow-popups"`，`referrerPolicy="no-referrer"`，`loading="lazy"`。主站响应头 CSP 收窄 `frame-src` 至已配置的 `https://*.apps.<domain>`。

### 5.2 `omini-bridge/v1` 消息信封与白名单方法

```ts
export type BridgeMessage = {
  protocol: "omini-bridge/v1";
  id: string;
  type: "request" | "response" | "event";
  method:
    | "app:ready"         // App -> Host 握手就绪
    | "host:init"         // Host -> App 下发 theme / locale / context
    | "ui.resize"         // App -> Host 请求调整 iframe 高度（80-4000px）
    | "ui.toast"          // App -> Host 弹出全站 Toast（info/success/warning/error）
    | "ui.navigate"       // App -> Host 受控站内相对路径跳转
    | "auth.getUserToken" // App -> Host 申请 5 分钟短时用户委托 JWT
    | "api.request";      // App -> Host 经宿主/Manager 代理调用 /api/v1/*
  payload?: unknown;
  error?: { code: string; message: string };
};
```

安全校验规则：宿主收到任何 `message` 时必须同时校验 `event.origin === expectedAppOrigin`、`event.source === iframeRef.contentWindow`、`data.protocol === "omini-bridge/v1"`、`data.method` 处于白名单内。`ui.navigate` 禁止外站 URL 与 `javascript:` 协议。

## 第 6 章：页面模板解耦、`PageTemplatePicker` 与路由前置条件

### 6.1 注册表与渲染器改造

- `src/lib/apps/registry.ts`：保留内置 `PAGE_TEMPLATE_BUNDLE` 路径，新增从 `app_page_templates` 表读取运行时同步的第三方模板；`source` 从单一字面量 `"builtin"` 扩展为 `"builtin" | "store" | "developer" | "sideload"`。
- `src/lib/apps/template-schema.ts` 与 `page-render-plan.ts`：新增受控块类型 `app-iframe`（字段：`appId`、`entryPath`、`height?: number`、`autoResize?: boolean`）。渲染时校验目标 App 状态为 `active` 且域名信任通过，否则前台统一回退现有「该功能已关闭」提示页（HTTP 200）。
- `src/lib/services/nav.ts`：`visibleNav()` 合并静态 `APPS` 与状态为 `active` 且声明了 `dashboardEntry` 的第三方 App，加入 `apps` 分组，指向统一宿主路由 `/dashboard/apps/[appId]/[[...slug]]`。

### 6.2 `PageTemplatePicker` 组件规格

替换 `src/components/dashboard/page-editor.tsx` 当前的扁平 `Select`，抽离独立组件 `src/components/dashboard/page-template-picker.tsx`（复用 `@base-ui/react` Popover 或 Dialog 原语，遵循 [UI 设计](design-spec.md) 与 [界面文案](copy-style.md)）：

- 搜索栏：支持按模板名称（`label`）、模板 ID（`id`）与描述实时过滤。
- App 域筛选条：横向可滚动标签，固定包含「全部」「系统」，其后依次为内置 App 与已安装第三方 App。
- 条目呈现：显示名称、来源徽章（内置、绿色、开发者、信任域、侧载）、单行简介及可用状态；不可用项灰显禁用并标注原因（如 App 已停用、待授权）。
- 可达性：支持键盘上下键选择、回车确认、ESC 关闭，窄屏下转为单列滚动视图。

### 6.3 路由冲突前置条件

开放第三方 App `publicNamespace` 之前，必须先完成统一路径收口：将 `src/lib/services/path-conflicts.ts`、`page-paths.ts` 与 `public-paths.ts` 统一至同一内核，使用 PostgreSQL 事务锁串行化认领，保护 `/dashboard`、`/api`、`/uploads`、`/ice-img`、`/.well-known` 等平台固定入口。

## 第 7 章：数据库 Schema 草案、Phase 1 改造清单与开源接缝

### 7.1 新增数据库表草案

新增表归属 App 扩展域，不越界直接读取 `identity_*` 或 `keyring_entries`（遵循 `pnpm check:identity`）。

| 表名 | 关键字段与约束 | 用途 |
| --- | --- | --- |
| `app_manager_links` | `id` PK、`manager_id` 唯一、`public_key`、`endpoint_url`、`status`（`active` / `disconnected` / `disabled`）、`last_heartbeat_at`、`paired_at` | 记录可选 Omini App 管理器配对状态与双向验签公钥 |
| `installed_apps` | `app_id` 唯一、`name`、`version`、`source`（`store` / `developer` / `trust-domain` / `sideload`）、`runtime_tier`、`status`（`pending_authorization` / `active` / `suspended` / `revoked` / `uninstalled`）、`manifest_hash`、`public_key`、`secret_hash`、`allowed_domains` JSONB、`granted_scopes` JSONB、`ipc_grants` JSONB、`dashboard_entry` JSONB、`public_namespace`、`last_verified_at` | Core 侧权威第三方 App 注册与授权状态表 |
| `app_page_templates` | `template_id` 唯一、`app_id` FK 指向 `installed_apps.app_id`（ON DELETE CASCADE）、`label`、`description`、`yaml_text`、`content_hash`、`entry_path`、`status`、`updated_at` | 运行时同步的第三方页面模板记录 |
| `app_rate_limits` | `bucket_key`（`appId:window`）PK、`window_start`、`count` | 参照 `identity_rate_limits` 的落库窗口限流表 |
| 审计事件（复用 `security_events`） | 在 `src/lib/security/event-types.ts` 新增 `app.installed`、`app.authorized`、`app.suspended`、`app.revoked`、`app.signature_failed`、`app.domain_mismatch`、`app.ipc_denied` | 全链路审计，禁止写入私钥、完整签名头、令牌或受保护正文 |

### 7.2 Phase 1 改造清单与验收矩阵

| 模块与文件 | 改动性质 | 验收方式 |
| --- | --- | --- |
| `src/lib/services/path-conflicts.ts`、`page-paths.ts`、`public-paths.ts` | 收口统一路径内核与事务锁 | `pnpm check:routes` 与双向并发冲突探针 |
| `src/lib/api-v1/`、`src/app/api/v1/**`、`docs/api/catalog.md` | 统一信封、5 类错误码、Manager 闸门、白名单集合投影端点 | `pnpm check:api`、`pnpm check:data`、`pnpm check:identity` 与正反对照探针 |
| `src/lib/db/schema.ts` 与新 Drizzle 迁移 | 新增 `app_manager_links`、`installed_apps`、`app_page_templates`、`app_rate_limits` | `pnpm db:generate` 与隔离库迁移读写验证 |
| `src/lib/apps/registry.ts`、`template-schema.ts`、`page-render-plan.ts` | 支持运行时第三方模板与 `app-iframe` 块 | `pnpm typecheck` 与模板校验纯函数探针 |
| `src/components/dashboard/page-template-picker.tsx`、`page-editor.tsx` | 替换扁平 `Select` 为可搜索、按 App 域筛选的选择器 | `pnpm check:layout`、`pnpm lint` 与浏览器桌面/窄屏交互验证 |
| `src/lib/services/nav.ts`、`src/app/dashboard/apps/[appId]/[[...slug]]/page.tsx` | 动态合并侧边栏与 `iframe` 宿主、`omini-bridge/v1` | 真实浏览器跨源 `postMessage` 握手、`origin` 伪造拦截、未启用回退验证 |

### 7.3 开源版与商业版接缝

同步维护 `scripts/community-manifest.mjs` 的剥离边界：

- 闭源独立发布：Omini App Manager 以独立可选 Docker 镜像形式闭源发布，仅通过开放的 `/api/v1/manager/*` 协议与 Core 双向通信，`packages/omini-app-manager/` 源码不进入 `open-omini-space`。
- 仅在商业与官方分发侧发行：官方 Omini Store 界面与商店目录服务、Omini Store 签名私钥、付费 App 授权票据校验服务、云端 CRL 签名服务端。
- 保留进 `open-omini-space`：`/api/v1/*` 开放协议与错误码、`installed_apps` / `app_page_templates` / `app_manager_links` 表与配对接口、可选安装闭源 Omini App Manager 的集成接缝、侧载与信任域校验规范、自定义侧载仓库扫描接口预留、`PageTemplatePicker`、动态侧边栏与跨源 `iframe` 宿主（`omini-bridge/v1`）。
- 账号与付费边界：Open Omini Space 可接入 Omini ID 登录并下载免费 App（含内置增值），下载付费 App 必须验证商业闭源软件许可。

### 7.4 自定义侧载仓库扫描接口预留

自定义侧载仓库归属侧载通道，预留只读索引协议 `omini.sideload-repo/v1` 供 Manager 后续扫描与拉取（必须经 SSRF 防护与流式大小校验）：

- 索引字段：`schema: "omini.sideload-repo/v1"`、`name`、`updatedAt`、`apps[]`（含 `appId`、`version`、`downloadUrl`、`sha256`、`trustTier`、`summary`）。
- 信任与审批：从自定义仓库扫描并安装的 App 仍按 `sideload` 或 `developer` / `trust-domain` 执行验签，首次接入强制进入 `pending_authorization` 由管理员审批。

## 第 8 章：API v1 冻结边界与变更规则

### 8.1 已冻结的 v1 稳定面

1. 清单与打包格式：`omini.app-manifest/v1`（含 `build`、`author`、`platform`、`homepage`、`license`、`extra`）、`.omniapp`（`.tar.gz`）目录布局与 `checksums.sha256` 规范。
2. 对外与控制面协议：`/api/v1/*` 统一 `{ ok, data }` / `{ ok, error }` 信封、5 类错误码、Ed25519 签名规范串与防重放窗口（±300s）。
3. 宿主桥接与跨 App 通信：`omini-bridge/v1` 的 `postMessage` 协议与 Manager IPC 总线（`inbox/` 拷贝隔离）。
4. 侧载仓库协议：`omini.sideload-repo/v1` 只读索引格式与 SSRF 校验边界。
5. 云端密钥隔离与开发者门户：`store-`、`crl-`、`devca-`、`ent-` 四类独立密钥前缀，以及 `activate-icerya` 的 `DeveloperPortalApi` 路径。

### 8.2 变更与前向兼容规则

1. 所有签名对象（`manifest.json`、`cert-chain.json`、Signed CRL、`ent-` 票据）统一先对原始完整 JSON（移除 `signature` 字段后）执行 Ed25519 验签，再以非严格 schema 解析并忽略未知字段。
2. P4 及后续演进仅允许增量新增可选字段、新端点、新事件或新管理界面，不得删改既有 `v1` 字段语义或错误码；如确需破坏性变更，必须升版至 `/api/v2/*`。
3. 尚待联调的运行项（真实泛域名 TLS `iframe` 端到端验证、受限容器代理接入 Manager 生命周期、Dashboard 商店/拖拽侧载 UI）不阻塞 `v1` 契约冻结。
