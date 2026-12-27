# iCe ID 身份中心规格

依据：2026-09-12 架构决策、2026-09-13 实现补记。本文区分已批准要求与历史状态，本轮未重新核验代码。配套：[密钥环](../butterfly-lock.md)、[MFA](mfa.md)、[控制台接口](console-service-api.md)、[前端设计](frontend-handoff.md)。

## 1. 模块与运行模式

用户中心承载本站 users、登录、会话与后台鉴权，是身份服务的消费者；iCe ID 作为提供方签发身份。本站自调用同样使用标准 OIDC，目标为产品间账号复用，不建立数据库同步依赖。

2026-09-12 决定参考 Google 账户、Apple ID 的标准协议。身份数据访问由身份域出口控制，后台也不能绕过领域边界直接查询。

| 模式 | 语义 | 凭据管理 |
| --- | --- | --- |
| 关闭 | 默认关闭统一身份验证，保留本地模式 | 不显示身份密钥管理 |
| Hub 主站 | 本站为身份提供方，users 为主数据 | 本站凭据置顶锁定，支持轮换与注入 |
| Spoke 从站 | 委托远端提供身份 | 配置主站 client_id、client_secret，不管理发证密钥 |

后台由总开关与角色控件配置。切换从站为高影响操作，需确认、审计与绑定迁移。用户所称 API Key、Secret Key 对应标准 client_id、client_secret。

## 2. 凭据与本站自调用

| 凭据 | 归属与存储 |
| --- | --- |
| SYSTEM_KEY | `.env` 主密钥，后续设计仅用于包装密钥环，生成及轮换见密钥环规范 |
| 从站联邦凭据 | RP 持有的 outbound 凭据，identity_interkeys |
| 应用凭据 | 第三方 OAuth 客户端，identity_clients |

主密钥材料带版本，如 `v1:<material>`，访问须经过统一抽象，不在业务调用点直接读取 process.env.SYSTEM_KEY。原稿 activeSystemKey、decryptWith 为接口设计名，现行职责以密钥环规范为准；不得恢复“构建镜像时生成根密钥”或“不可轮换”的旧方案。

主站启用时自动创建本站产品、应用和自调用凭据：产品/应用 is_system=true，名称取站点名，自动生成 App ID、本站回调和白名单。不得删除，允许按规范轮换。

| 本站身份 | 存储 | 用途 |
| --- | --- | --- |
| IdP | identity_clients.client_secret_hash | 验证 token 请求 |
| RP | identity_interkeys.secret_encrypted，outbound 且 remote_issuer 为本站 | 提交 token 请求 |

同一 secret 的摘要与密文必须同步，受 `identity_interkeys_secret_matches_direction` 约束。轮换和一键注入须同时更新；中途失败或不一致在后台明确告警。isSelf 按服务计算，不由界面重复比较 issuer。

## 3. 从站绑定迁移

2026-09-12 批准要求：

1. 切换从站后，本地旧用户待绑定，不删除、不禁止登录。
2. 新用户通过远端登录，按 sub 即时建立本地用户及 identity_links。
3. 旧用户首次登录后访问任意页面，显示绑定 Modal 和具体期限。
4. 期限为首次登录加 N 天，N 来自从站配置。
5. 超期仍允许登录，但服务端拒绝写操作，后台和前台均执行对应限制。

`users.binding_deadline timestamptz null` 记录期限，identity_links 判断是否绑定，不新增冗余状态；user_status 不变。不可关闭弹窗只是交互，不能替代服务端授权。原稿 Modal 不支持 dismissable:false，扩展未由本轮确认完成。

控制台接口原稿另要求“模式切换时写全部未绑定用户期限”，与首次登录时机不一致，见接口文档待决项；本轮不选择新规则。维护模式 layout 只覆盖 site 且有角色豁免，不能直接替代全站绑定限制。

## 4. 数据模型

初版从迁移 0024 起，当时最新迁移为 `0023_closed_captain_cross.sql`。以下列出设计关键字段，非完整数据库 schema。

| 表 | 关键字段与约束 |
| --- | --- |
| identity_products | slug 唯一、name、description、logo_url、status、is_system |
| identity_clients | product_id、client_id 唯一、client_secret_hash、name、allowed_origins JSONB、redirect_uris JSONB、allowed_scopes JSONB、client_type confidential/public、status、is_system |
| identity_interkeys | key_id 唯一、secret_hash、secret_encrypted、direction inbound/outbound、remote_issuer、status、expires_at、rotated_from、key_version；初版 is_self 后改服务计算 |
| identity_authorization_codes | code_hash 唯一、client_id、user_id、redirect_uri、scopes、code_challenge、nonce、expires_at（60 秒）、consumed_at |
| identity_tokens | token_hash 唯一、kind、client_id、user_id、scopes、parent_id（refresh 链）、expires_at、revoked_at、metadata（设备/网段） |
| identity_consents | user_id、client_id、scopes、granted_at、revoked_at |
| identity_links | user_id、remote_issuer、remote_subject，issuer/subject 联合唯一 |
| identity_rate_limits | bucket_key、window_start、count |

```mermaid
erDiagram
    IDENTITY_PRODUCTS ||--o{ IDENTITY_CLIENTS : product_id
```

图仅表示已批准的一产品多客户端关系，其他实体约束按领域 schema。Web、iOS、桌面、服务端分别注册 client。

注册信息必须具备 App ID、白名单域和回调地址。回调须属于允许来源域，且与 redirect_uris 逐字符精确匹配；禁止前缀、子串或通配匹配，白名单不能替代精确校验。

users 的设计变更：password_hash 可空以支持纯 OIDC；binding_deadline 可空；保留 sso_id 的 uuid 与唯一索引并用于鉴权；user_status 不变。users.uid 从 100000001 起，是否作为全局编号仍须按批准决定确认。

### 安全与撤销

- 随机授权码、令牌及仅需验证的 secret 使用 sha256、timingSafeEqual；参考会话随机 32B 后摘要入库。原文“全部秘密只存摘要”不适用于需恢复的 RP secret 和 TOTP。
- 明文只在签发时返回一次，数据库保存摘要或受保护密文；私钥、密钥、令牌不写日志和 metadata。
- consumed_at 保证授权码一次性，重放拒绝并审计。
- revoked_at 及撤销理由支持失效，不能只从界面隐藏记录。

## 5. OAuth/OIDC 契约

| 端点 | 方法 | 用途 |
| --- | --- | --- |
| `/.well-known/openid-configuration` | GET | issuer、端点、scope、算法发现 |
| `/.well-known/jwks.json` | GET | ID Token 公钥 |
| `/api/identity/oauth/authorize` | GET | 登录及授权同意 |
| `/api/identity/oauth/token` | POST | 授权码、refresh 换令牌 |
| `/api/identity/oauth/userinfo` | GET/POST | Bearer 用户信息 |
| `/api/identity/oauth/introspect` | POST | RFC 7662 内省 |
| `/api/identity/oauth/revoke` | POST | RFC 7009 撤销 |

强制授权码加 PKCE S256，public 客户端同样必需。ID Token 为 RS256 JWT，包含 iss、sub、aud、exp、iat、auth_time、nonce。issuer 来自站点设置；主站使用本站地址，JWKS 发布签名公钥。

对外错误遵守 RFC 6749，不返回内部 ActionResult、ok/fail 或 ActionErrorCode：

```json
{ "error": "invalid_grant", "error_description": "…" }
```

Handler 声明 force-dynamic，显式设置 cache-control。proxy 的 matcher、设备 cookie 和页面拦截不代替端点鉴权。多实例限流用数据库 identity_rate_limits，不依赖进程 Map；token 端点防暴力尝试。

### 从站流程

从主站获得 client_id/secret，跳 authorize，经回调换 token；用 ID Token sub 或 userinfo 识别用户，首次登录 JIT 建用户并写 links。验证令牌从主站 JWKS 取公钥。

取消 interkey/handshake、directory、exchange 和目录同步。identity_interkeys 保留 RP outbound 凭据及 remote_issuer；他站接入本站的客户端归 identity_clients，不合并两表。

## 6. 模块边界与审计

身份数据出口为 `src/lib/identity/directory.ts`，identity 域外禁止新增越界查询 users、identity_*。`scripts/check-identity-boundary.ts`（pnpm check:identity）扫描 src，白名单外违规退出 1；精确允许目录和历史豁免以脚本为准。users 服务及文章/评论作者的历史路径分阶段收敛，不能把初版豁免当永久许可。

复用 security_events，事件先在 `src/lib/security/event-types.ts` 的 EVENT_TYPES 登记，否则 recordEvent 可能返回 false。下表为初稿事件名，非本轮已核验注册表：

| 事件 | 时机 |
| --- | --- |
| identity.modeChanged | 模式变化 |
| identity.clientCreated、identity.clientDeleted | 应用增删 |
| identity.interkeyCreated、identity.interkeyRotated、identity.interkeyRevoked | 凭据生命周期 |
| identity.authorizeGranted、identity.authorizeDenied | 授权同意与拒绝 |
| identity.tokenIssued、identity.tokenRevoked | 令牌签发撤销 |
| identity.handshakeFailed | 旧方案失败事件，协议取消后不能直接恢复为待办 |
| identity.systemKeyEncryptionEnabled、identity.systemKeyEncryptionDisabled | 初版加密开关事件，后续已改托管语义 |
| identity.bindingCompleted、identity.bindingExpired | 绑定完成或超期 |

最终事件命名复用既有 auth.* 风格和实际注册表。metadata JSONB 可记录 client_id、scope、grant_type，永不索引且不得含凭据。

## 7. 未决与已知差异

| 事项 | 原记录与当前处理边界 |
| --- | --- |
| 后台 iCe ID 登录按钮 | 原只做前台登录对话框、未登录菜单；增加后台需评审首个 admin 用户名固定的防枚举设计 |
| 全局编号 | 复用 users.uid 或另建体系，原稿未定 |
| 产品层 | 2026-09-12 已批准，不再列未决 |
| 第二因素排期 | 原 P4，后续已有完成记录，见 MFA；不得把旧排期当新任务 |
| 从站数据合规 | 按需建用户不等于已完成跨站或跨境边界评审 |
| 主密钥长度 | 原“128 位”歧义，后续轮换明确为 128 字符，生成格式以保护规范为准 |
| 状态与接口版本 | 绑定时机、is_self、轮换状态的差异在控制台文档分别标注，实施前确认 |

## 8. 历史实现与旧方案

截至 2026-09-13 的补记：

| 阶段 | 历史完成范围 |
| --- | --- |
| P0 | 八张表、users 改动、密钥原语、directory、审计与 check:identity |
| P1 | OAuth 五端点、发现、JWKS、同意页、限流 |
| P2 | 从站回调、JIT、links、绑定迁移 |
| P3 | 控制台页面已合并，不能据此推断本页全部服务契约均验收 |
| P4 | Passkey、TOTP 服务、登录强制、前台账户安全、两个全站开关；单点登出与会话设备页未完成 |
| P5 | 2026-09-12 初版信封加密完成，后改密钥环与三类轮换 |

早期蝴蝶锁仅加密 secret 控件，使用 AES-256-GCM、内置 node:crypto、`enc:v1:<base64(iv|tag|ciphertext)>`。明文密文混读，空串不加密；开启最后写 enabled、关闭先写 enabled，为非事务迁移避免中断。该旧开关和读取方案已由密钥环替代，不作为现行实现指令。

初版信封结构为 SYSTEM_KEY 与恢复密钥分别经 HKDF 得到 KEK，包装同一 32 字节 DEK，DEK 加密设置。恢复密钥五组十六进制，如 a1b2-c3d4-e5f6-0718-293a，共 10 字节、80 bit，字符 0-9a-f；需本地包装数据和限流，不采用 Crockford base32。恢复路径意味着不能概括为“.env 丢失在所有模式均不可恢复”。后续包装与格式见密钥环规范。

历史探针 `probe-settings-encryption.ts` 有 48 条纯计算，`probe-settings-encryption-db.ts` 有 40 条写库断言。首版仅快照夹具，却全域迁移 secret，清理删除密钥导致验证码密钥永久不可读；备份和恢复范围须覆盖实际副作用，不仅覆盖夹具。本轮未重新执行。

旧实现定位：session.ts 的 createSession(userId, scope)、password.ts 的 scrypt、security-events.ts 的 recordEvent、security/context.ts 与 ip.ts、settings.ts、useModal、BESPOKE_PANELS，以及 admin-login.tsx 的 SiteSessionButton、signInWithSiteSession。路径仅作定位线索，现行签名按模块契约。
