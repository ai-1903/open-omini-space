# 蝴蝶锁与密钥环

本文规定数据保护、密钥保管、锁定、轮换与恢复。依据为 2026-09-12 分层决策及 2026-09-13 收尾记录；历史实现记录不代表本轮已复验。身份协议见 [身份中心](identity-center/spec.md)，存储凭据见 [Air Data](air-data.md)。

## 1. 分层与职责

| 层 | 对象 | 职责 |
| --- | --- | --- |
| 0 | `.env` 的 SYSTEM_KEY | 仅包装密钥环，不直接处理业务数据或派生签名身份 |
| 1 | data | 加密静态数据，由蝴蝶锁管理 |
| 1 | signing | ID Token 签名，身份中心管理 |
| 2 | 业务数据 | 使用第 1 层密钥加密 |

签名密钥随机生成并存入密钥环，与主密钥解耦；互联凭据、TOTP、secret 设置等使用 data。原 `deriveKey` 直接派生路径已按历史记录删除，SYSTEM_KEY 仅派生用途固定的包装 KEK。

数据持续加密，标准保护与高级保护只改变密钥保管方式，不是明文/密文开关。级别直接读取 `custodyOf("data")`，不得新建平行设置。迁移 0032 已删除 `security.encryption.enabled`、wrappedKey、recoveryWrappedKey 及描述符。

## 2. 格式与存储

业务密文格式：

```text
enc:v2:<keyId>:<base64(iv | tag | ciphertext)>
```

keyId 为 `<name>:<generation>`，如 data:3、signing:1。新写入使用 active 代，旧密文按 keyId 解密，轮换不要求立即重写全部数据。解析必须考虑 keyId 自带冒号，原实现使用 lastIndexOf；禁止按第一个冒号截断。

2026-09-12 决定不兼容旧业务 `enc:v1:`，读取时明确报错，不静默返回空值。该决定基于当时删档内测条件，不构成当前删除数据授权。`keyring_entries.wrapped` 的包装格式仍可为 enc:v1，与旧业务格式不同，分别由 looksSealed、looksSealedData 判断。

### `keyring_entries`

| 列 | 含义 |
| --- | --- |
| name | data、signing 等用途 |
| generation | 同 name 下递增代号 |
| key_id | 密文引用的逻辑标识 |
| wrapped | 已包装的密钥材料 |
| wrap_kind | system 或 recovery |
| status | active 或 retired |
| created_at、retired_at | 生命周期 |

同一逻辑密钥可有不同包装行；实际唯一性由数据库约束规定，不能将 key_id 理解为在多包装场景全表只能一行。主密钥轮换还按 wrapped_by 区分主密钥代。

正常托管切换为 replace：高级保护下 data 仅保留 recovery 包装，标准保护使用 system；signing 使用 system。转换期间及主密钥轮换可暂存多份包装，不等于长期保留两种托管方式。

## 3. 保护与解锁

| 模式 | data 保管 | 启动行为 |
| --- | --- | --- |
| 标准保护 | system 包装 | SYSTEM_KEY 可自动打开 |
| 高级保护 | recovery 包装 | 需恢复密钥解锁，解出的材料仅留进程内存 |

锁定以 `isLocked()` 实际能否取得密钥判断，不维护独立锁定标记。每个进程、开发/正式实例或副本分别解锁；重启或开发热重载丢失内存后需重新解锁。

| 入口 | 锁定行为 |
| --- | --- |
| 前台访客页面 | 401，unauthorized() 与 app/unauthorized.tsx，依赖 authInterrupts |
| `/dashboard/**` | 除解锁页外，307 导向解锁页 |
| 解锁页 | `/dashboard/butterflyLock/<随机串>` |

### 解锁流程

1. 访问后台，跳转到当前解锁路径。
2. 输入恢复密钥，按限流校验并打开 data。
3. 材料进入当前进程内存，调用 rotateUnlockPath 更换地址，旧地址返回 404。
4. 返回后台，前台恢复相应访问。

解锁页按 2026-09-12 决定不要求登录，避免锁定时验证码密钥不可读、12 小时管理员会话过期造成无法登录。恢复密钥本身是认证凭据，原设计为 80 bit，限流每网段每小时 10 次。

随机路径只降低地址可记忆性，后台跳转对所有请求开放，不构成保密或授权边界。原界面要求为深灰背景、半透明白输入框、白字，仅显示“密码”，字段 name 为 key；保留该交互决定，但不能把视觉伪装描述为安全保证。

代理向布局传递 `x-pathname` 时必须使用 `NextResponse.next({ request: { headers } })`。仅修改 request.headers 再 next() 无法传递，可能使解锁页自身陷入 307 循环。前台锁定检查置于读取设置之前。

### 托管切换顺序

- `rewrapToRecovery`：先插 recovery 包装，再删 system。
- `rewrapToSystem`：先插 system 包装，再删 recovery。

禁止反序删除唯一可用包装。服务入口为 enableAdvancedProtection、disableAdvancedProtection、getProtectionState；设置读写经 sealValue("data", …)、openValue，不依赖已删除的加密开关。

## 4. 数据密钥轮换

生成 data:n+1，按当前托管方式包装，标 active，旧代标 retired。新写入使用新代，旧值继续按 keyId 使用旧代。retired 表示停止新写入，不等于材料已销毁。

销毁前须统计所有引用；可重加密剩余值，计数归零后才允许删除旧代。删除数据库行时必须同步清除进程内 resolve、ensure 缓存，否则旧材料仍能解密。

| 入口 | 职责 |
| --- | --- |
| `src/lib/keyring/index.ts` 的 rotateKey | 新增新代、退役旧代 |
| `src/lib/services/key-rotation.ts` | 跨域清点、重写、删除汇总，不直接写领域 SQL |
| `src/lib/services/settings.ts` | countSealedByKeyId、reencryptSealedToCurrent |
| `src/lib/identity/protected-values.ts` | 身份域受保护值 |
| `src/components/dashboard/butterfly-lock.tsx` | 数据密钥面板 |
| `scripts/probe-key-rotation.ts` | 历史记录 26 条断言 |

清点由各域提供，身份表仍受 check:identity 约束。重写必须按已知密文直接加密，不能复用依赖描述符的 sealForWrite；描述符删除不能导致密文被写回明文。

已记录限制：轮换体检只覆盖密钥环，未逐个试解全部受保护值；可取得密钥不证明密文本身完整。该项仍为待补充，不因历史“轮换完成”关闭。

## 5. 签名密钥轮换

1. 生成新 signing，立即加入 JWKS，保留旧公钥。
2. 新 ID Token 使用新密钥签名。
3. 至少等待 ID Token 生命周期（历史为 1 小时），实施宽限期为 24 小时。
4. 按 retired_at 自动停止发布旧公钥；材料销毁另需显式操作。

先移除旧公钥会破坏有效令牌验证，禁止反序。`isPublishable(entry, now)` 为可测试判据；`publishableSigningJwks()`、`rotateSigningKey()` 位于 `src/lib/identity/oauth/jwt.ts`，`src/app/.well-known/jwks.json/route.ts` 返回多密钥数组。

停止发布和 removeGeneration 销毁分别处理。测试应使用纯函数时钟验证，避免为每次检查在共享库新增代。

## 6. 主密钥应急轮换

SYSTEM_KEY 仅在泄漏等明确需要时轮换，需单独授权、备份及恢复条件。目标是重新包装密钥环，不重写业务数据。

原设计要求先审计受保护值是否可解密；现有体检覆盖限制须同时核对，不能把密钥环可解等同全部数据可读。

1. 按逻辑 keyId 审计，至少存在一份可解包装；任意 keyId 全部不可解时停止。
2. 生成新版本材料，如 `v2:<128字符>`，仅显示一次。
3. 旧主密钥解出材料，新主密钥新增包装；暂不删除旧包装。
4. 更新目标环境配置并重启，验证实际使用新材料、业务读取与全部副本。
5. 确认后显式清除 wrapped_by 指向旧主密钥的包装；旧材料仍可解数据时不能宣布应急轮换完成。

并存期间可恢复旧环境配置，降低错误切换造成永久丢失的风险。审计按 keyId 汇总，不能要求当前主密钥打开全部并存包装，否则新旧版本切换两侧均无法完成。

以下命令在获准的工具容器项目目录执行，会涉及密钥与数据库，禁止在普通文档检查中运行：

```bash
pnpm master:rotate --status
pnpm master:rotate
pnpm master:rotate --finish
```

status 检查状态；普通模式体检、生成新密钥、新增包装；finish 在切换确认后删除旧包装。完成前须人工确认进程已重启，脚本不能证明“改了环境文件并且已加载”。

实现入口：`kekFromSystemKeyMaterial`、auditKeyring、rewrapToNewMaster、dropMasterGeneration；服务 `src/lib/services/master-rotation.ts`，脚本 `scripts/rotate-master-key.ts`。

## 7. 安全边界与已知限制

高级保护的目标是降低静态备份、磁盘或误传泄漏的风险；已解锁进程内存在密钥，运行中服务器被控制后不能承诺数据安全。

| 获得的材料 | 标准保护 | 高级保护 |
| --- | --- | --- |
| 数据库备份 | 原稿列为数据可读风险；仅凭本文不能证明脱离 SYSTEM_KEY 即可解密 | data 仅 recovery 包装时，缺恢复密钥不能按该链解密 |
| 数据库及 `.env` | system 包装可解，保护数据存在泄漏风险 | data 无 system 包装时，仍缺恢复密钥 |
| 数据库、`.env`、恢复密钥 | 存在完整解密材料 | 存在完整解密材料 |
| 已解锁运行进程被控制 | 内存或运行接口可能暴露材料 | 同样不能抵御进程控制 |

原稿“单独数据库在标准保护下全部泄漏”与 system 包装机制缺少一致前提，本轮保留为待核验差异，不据此强化安全承诺。恢复密钥位数和限流属于设计参数，不替代密码学评审。

媒体端点、公开数据投影和日志还有各自访问边界；页面锁定不能代替所有路由授权。迁移未知或标记写失败的问题见 [工程审查 E01、E02](reports/工程审查-2026-10-19.md)。

## 8. 开发与验证约束

- ensure() 可懒建 data:1 或 signing:1，具有持久化副作用；不能把共享初始代视为探针残留删除。
- `probe-identity-jwt` 因签名密钥在库而需要数据库，不能当纯环境变量测试。
- 格式变化同步数据库 check；迁移 0031 修正了 `identity_totp_credentials_secret_prefixed`。
- 工作树中的 Compose 相对挂载可能切换开发源码；容器操作显式选择主工作树 Compose，禁止在错误目录 renew 匿名卷。
- 原探针按 CJS 转换，顶层 await 不支持；采用 main().catch(...)，错误不能由收尾钩子覆盖。
- 密钥、材料、恢复码与签名 URL 不写日志；仅在生成流程披露一次，验证不输出真实秘密。

验收分别覆盖标准与高级保护、进程重启、错误恢复密钥与限流、共享路径、托管写失败、旧代引用统计、缓存清除、JWKS 宽限期和主密钥新旧包装切换。用专用数据验证清理范围，不能只保存夹具却执行全域迁移。

## 9. 历史实现记录

以下为 2026-09-12 至 09-13 原记录，不表示本轮执行结果。

| 阶段 | 记录 |
| --- | --- |
| 表与约束，迁移 0030 | `999b208` |
| seal 原语及 enc:v2 | `9c90844` |
| 恢复密钥、KEK 移入 keys，删除旧 settings/encryption | `3f6d12c` |
| 多代试解、懒建与内存状态 | `93f7b8d` |
| federation、self-hosting、MFA 改密钥环 | `9ae004f` |
| signing 存储化，删除 deriveKey | `6e14cde` |
| 标准与高级托管切换 | `279fc09` |
| 401、后台跳转、一次性解锁路径 | `a30a71b` |
| data 轮换与缓存修正 | `7f93167`、`24f4e84` |
| 主密钥轮换 | `6051378` |
| signing 双钥宽限 | `95701c8` |
| 探针与文档收尾 | 2026-09-13 完成记录 |

初版稳定解锁路径已被“成功解锁即轮换”决定替代；旧单公钥 JWKS 计划已被双钥宽限实现记录替代。后续任务不依赖 Cherry Studio 私有任务列表，未完成项在本文及决策登记中维护。
