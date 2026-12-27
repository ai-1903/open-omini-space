# iCe ID 第二因素接口与登录约束

配套文档：[总体规格](spec.md)、[前端交接](frontend-handoff.md)。本文描述 Passkey 与双重验证的数据模型、服务接口、HTTP 端点及集成约束。

2026-09-13 实现记录：服务、登录强制、前台安全页和后台总开关已完成；自助启停 2FA 后撤销其他会话未完成。本轮未核验代码，历史完成状态不代替当前验收，阶段来源见附录。

## 一、数据模型与存储边界

迁移 `0029` 包含四张 `identity_` 表，由 `pnpm check:identity` 纳管，仅允许 `src/lib/identity/**` 直接查询。

### TOTP 凭据

`identity_totp_credentials` 每个用户最多一条，确认前不启用。

| 列 | 约束 |
|---|---|
| `user_id` | 唯一索引 |
| `secret_encrypted` | 共享密钥密文；初版为 `enc:v1:`，后续密钥环格式见蝴蝶锁文档 |
| `algorithm` / `digits` / `period_seconds` | 逐行保存算法参数，不随默认值变更 |
| `confirmed_at` | `NULL` 表示尚未验证码确认，不算生效 |
| `last_used_step` | 防重放，只增不减 |

TOTP 需恢复共享密钥计算六位码，不能只存 sha256。算法参数按凭据原值校验，不随默认值改变。初版直接依赖 SYSTEM_KEY，后续加密与恢复遵循 [密钥环](../butterfly-lock.md)；旧格式不代表现行支持。

### 恢复码

`identity_recovery_codes` 每行一个码，使用 `used_at` 独立标记消耗状态，避免 jsonb 数组并发更新丢失，并支持剩余数量查询。

`code_hash` 全局唯一，不仅限用户内唯一；原接口设计理由为校验恢复码时可能尚未取得经认证的 `user_id`。

### Passkey 凭据

`identity_webauthn_credentials` 支持每用户多条。`credential_id` 与 `public_key` 保存 base64url 原字节，不解析。`counter` / `device_type` / `backed_up` 共同决定是否强制计数递增。

### WebAuthn 挑战

`identity_webauthn_challenges` 在数据库记录一次性状态。挑战明文保存，以便原样交给验证库比对，有效期五分钟；仅依赖加密 Cookie 无法证明挑战未被使用。

## 二、服务接口与身份来源

唯一对外门面为 `src/lib/identity/mfa/index.ts`。

```ts
// 状态
getMfaStatus(userId): Promise<MfaStatus>

// 双重验证
beginTotpEnrollment(userId)                        // 包装账号名与服务名解析
startTotpEnrollment({ userId, accountName, issuer })
confirmTotpEnrollment({ userId, code })            // 返回 { recoveryCodes }
verifySecondFactor({ userId, code })               // 返回 { method: "totp" | "recovery" }
disableTotp({ userId, code })
regenerateRecoveryCodes({ userId, code })          // 必须携带验证码
assertStepUp({ userId, rp, stepUp, action })

// Passkey
listPasskeys(userId)
startPasskeyRegistration({ userId, rp })           // 返回 { options, challenge }
finishPasskeyRegistration({ userId, rp, challenge, response, name, stepUp })
startPasskeyAuthentication({ userId, rp })         // 返回 { options, challenge }
finishPasskeyAuthentication({ rp, challenge, response })   // 返回 { userId, passkeyId }
removePasskey({ userId, passkeyId })
renamePasskey({ userId, passkeyId, name })

// 清理
pruneExpiredChallenges()
```

服务不自行读取会话。自助端点从会话取得 userId，登录从半会话取得身份，认证完成函数按挑战与响应返回 userId；不可概括为所有接口均需显式 userId。

### 敏感操作的验证要求

1. 确认开启 TOTP 时立即返回恢复码，不延后生成。
2. 关闭 TOTP、重新生成恢复码均必须提供第二因素证明，已登录会话本身不足以授权。
3. 删除目标为最后一条 Passkey 且 TOTP 未开启时拒绝删除；已开启 TOTP 的账号可以删除最后一条 Passkey。
4. 账号已具备第二因素时，`finishPasskeyRegistration` 必须验证 `StepUpProof`；尚无第二因素时允许首次注册。

```ts
| { kind: "code"; code: string }                              // TOTP 或恢复码
| { kind: "assertion"; challenge: string; response: unknown } // WebAuthn 断言
```

两种证明均须支持，覆盖仅有 Passkey 的账号。

## 三、Passkey 计数与可信站点配置

### 同步型凭据计数

新旧任一计数大于 0 时，验证库要求新计数递增。同步型凭据跨设备可能不单调，`backed_up = true` 时按 0 传入、不写回计数；该兼容路径不具备单设备计数防克隆保证。

### rpID 不接受请求头回退

`mfa/relying-party.ts` 仅从 `site.url` 确定 rpID，不从请求头推导。未配置时返回 503，无法解析时明确失败，禁止回退到 `localhost` 或请求 origin，防止凭据绑定错误域名。站长必须先配置站点地址再使用 Passkey。

原记录中的 `resolveIssuer()` 在站点地址未配置时会回退请求 origin；该 issuer 行为不能复用于 rpID，也不表示 issuer 配错无安全影响。

## 四、登录集成与页面职责

以下为 2026-09-13 核实补记，不与初版未完成状态并列为现状。

### 登录与后台提权

| 入口 | 已记录行为 |
|---|---|
| `lib/auth/session.ts`：`beginLogin()` | 账号存在生效第二因素时，仅发半会话，不签发正式会话 |
| `lib/auth/login-challenges.ts` | cookie 为 `space_mfa_challenge`，有效期 5 分钟，最多 5 次尝试 |
| `completeMfaLogin()` | 验证后调用 `createSession(…, { mfaSatisfied: true })` |
| `lib/actions/auth.ts`：`signInWithSiteSession()` | 验证前台会话的第二因素状态，阻止免密提权绕过 |

半会话存于独立表，不进入 `sessions`。正式前台会话代表登录流程已完成。

### 自助页面与全站开关

| 入口 | 路由 | 权限与用途 |
|---|---|---|
| 前台账户安全 | `/account/id/<uid>/settings` 内的安全区块 | 所有登录用户管理本人凭据，已完成 |
| 后台双重验证 | `/dashboard/identity/security/2fa` | admin / editor 管理全站总开关 |
| 后台 Passkey | `/dashboard/identity/security/passkey`，原稿简写 `.../passkey` | admin / editor 管理全站总开关 |

普通用户不能访问后台，本人凭据管理在前台；自助端点不接受 userId，不重复建设后台本人凭据页面。原稿“八条”与下文按方法展开的数量不一致，不作为覆盖计数。

`identity.mfa.totpEnabled` / `identity.mfa.passkeyEnabled`（原稿简写 `.passkeyEnabled`）关闭时，凭据保留，但全站包括已启用用户均不再要求该因素：登录不要求、提权不要求、禁止新开启。只阻止开始启用，不阻止关闭。页面必须明确说明对既有用户的影响。

### 2026-09-13 加固记录与未完成项

- 迁移 `0036` 增加 `sessions.mfa_satisfied_at`。`requiresReverificationForElevation()` 拒绝在开启 2FA 前建立、尚未满足 MFA 的前台会话换取后台会话；`null` 必须视为未验证，不能仅判断 `=== false`。探针为 `probe-mfa-elevation.ts`。
- 管理员重置口令后，由 `lib/actions/users.ts` 撤销该用户全部会话。该调用置于 action 层，避免服务层导入 `auth/session` 形成循环依赖。
- 用户自行开启或关闭 2FA 后，其他既有会话仍不撤销，已列待办。提权校验不等同于注销其他会话，页面不得暗示旧登录已全部断开。

### 前端调用约束

- `beginTotpEnrollment()` 返回 `otpauthUri`，前端负责二维码。初版未引入二维码库；本文不对后续依赖作推断。
- 密钥、`otpauth://` 链接、恢复码、挑战仅在生成时返回一次，不提供列表回显。数据库保存密文或摘要不等于允许再次向用户披露。
- `start*` 函数必须先将挑战落库再返回，调用方不得绕过封装直接调用 `issueChallenge`。

## 五、HTTP 端点与错误

所有端点位于 `/api/identity/mfa/**`，以会话 Cookie 识别用户，不使用 Bearer；响应统一为 `cache-control: no-store`。

| 方法 | 路径 | 用途 |
|---|---|---|
| `GET` | `/api/identity/mfa` | 状态 |
| `POST` | `/api/identity/mfa/totp` | 开启第一步，密钥仅返回一次 |
| `PUT` | `/api/identity/mfa/totp` | 开启第二步，恢复码仅返回一次 |
| `POST` | `/api/identity/mfa/totp/disable` | 关闭，必须携带验证码 |
| `POST` | `/api/identity/mfa/totp/recovery-codes` | 重发恢复码，必须携带验证码 |
| `GET` | `/api/identity/mfa/passkeys` | 凭据列表 |
| `POST` / `PUT` | `/api/identity/mfa/passkeys/registration` | 注册两步 |
| `POST` / `PUT` | `/api/identity/mfa/passkeys/assertion` | step-up 断言两步 |
| `PATCH` / `DELETE` | `/api/identity/mfa/passkeys/[id]` | 改名或移除 |

错误体采用 `{ error, error_description }`，与 OAuth 端点形状一致，但错误码独立。

| 状态码 | 条件 | 处理 |
|---|---|---|
| 401 | 未登录 | 登录 |
| 409 | 未开启、已开启、最后一条凭据限制、验证码已使用等状态冲突 | 按具体状态处理，不直接重复请求 |
| 400 | 验证码错误、挑战过期等请求问题 | 重新验证或发起流程 |
| 503 | 未配置站点地址 | 配置 `site.url` |

端点无指定用户参数，身份仅来自会话；禁止添加 `?userId=`。管理员重置他人第二因素必须另设具备角色校验的端点，不得扩大自助接口权限。

### TOTP 重放错误

验证码不可重用，last_used_step 只增不减。相同时间步重复操作返回 code_already_used（409），提示等待下一个码，约 30 秒；不得误报为验证码错误。

## 六、验证命令与环境

以下为历史验证命令，本轮未运行。在获准的隔离开发容器项目目录执行，pnpm 复用已安装 tsx，不使用 npx 临时下载。数据库验证写库，使用两个夹具用户并逐行还原；先确认专用库及清理范围，HTTP smoke 需要对应服务。

```bash
# 纯函数：113 条；不含 RFC 6238 附录 B 六组官方向量 × 三种算法
NODE_OPTIONS=--conditions=react-server pnpm exec tsx scripts/probe-identity-mfa.ts

# 数据库：67 条，写开发库，逐行还原
NODE_OPTIONS=--conditions=react-server pnpm exec tsx scripts/probe-identity-mfa-db.ts

# HTTP：11 条；需要服务
pnpm exec next dev --port 5501
BASE_URL=http://localhost:5501 \
  NODE_OPTIONS=--conditions=react-server pnpm exec tsx scripts/smoke-identity-mfa-api.ts
```

原环境端口 `6600` 已由开发容器占用，HTTP 验证使用 `5501`。

## 附录：初版范围与后续决策来源

2026-09-12 要求先准备 API、接口和用户数据库。该轮完成迁移 0029 的四张表、`src/lib/identity/mfa/` 服务、`/api/identity/mfa/` 下端点、9 条审计事件与 113 + 67 + 11 条断言；后台当时为 IdentityPlaceholder，登录强制与前台安全页未接入。

同日后续决定只在前台提供本人凭据管理，不重复建设后台自助页。2026-09-13 补记确认登录与前台安全页完成，后台两页改为全站总开关，并增加提权与重置口令加固。来源为本页原有分阶段记录；初版「UI 与登录集成都未完成」仅为历史状态。
