# 身份中心前端设计与交接

配套：[总体规格](spec.md)、[控制台接口](console-service-api.md)、[第二因素](mfa.md)、[蝴蝶锁](../butterfly-lock.md)。本文保留 2026-09-12 页面设计和 2026-10-15 预览修订，未重新核验全部页面状态。

## 1. 模块职责

| 模块 | 责任 |
| --- | --- |
| 身份服务 | 表、迁移、OIDC 端点、well-known、`src/lib/identity/**` 与服务安全约束 |
| 控制台 | 页面、组件、Server Actions；调用身份服务，不直接查身份表 |
| 设置注册 | 统一维护 `registry.ts` 四处及 `nav-icons.ts`；界面提供 key、名称、控件、默认值 |
| 通用组件 | Modal、侧栏、反馈与安全输入框；变更需覆盖其他消费者 |

不恢复已取消的 interkey 自研端点。预览或待接入阶段可使用明确标注的夹具，但不得将界面展示称为真实服务验收。

## 2. 导航与路由

进入 `/dashboard/identity` 时整条侧栏替换为身份导航，不采用在原侧栏下折叠展开。`dashboard-shell.tsx` 的 sidebar、窄屏 bar 两处均按 pathname 切换；`identity-nav.tsx` 复用 `settings-nav.tsx` 结构，提供返回后台、独立仪表盘及仅展开当前组的 sections。

| 分组 | 页面 | 路由 |
| --- | --- | --- |
| 独立 | 仪表盘 | `/dashboard/identity` |
| 全局设置 | 基础文本 | `/dashboard/identity/general/branding` |
| 全局设置 | 外观设计 | `/dashboard/identity/general/appearance` |
| 全局设置 | 作用域与权限 | `/dashboard/identity/general/scopes` |
| 安全 | 密钥管理 | `/dashboard/identity/security/keys` |
| 安全 | Passkey | `/dashboard/identity/security/passkey` |
| 安全 | 双重验证 | `/dashboard/identity/security/2fa` |
| 安全 | 会话与设备 | `/dashboard/identity/security/sessions` |
| 安全 | 审计日志 | `/dashboard/identity/security/audit` |
| 应用与接入 | 产品管理 | `/dashboard/identity/apps/products` |
| 应用与接入 | 应用管理 | `/dashboard/identity/apps` |
| 应用与接入 | 授权记录 | `/dashboard/identity/apps/consents` |
| 应用与接入 | 站点互联 | `/dashboard/identity/interkeys` |
| 状态与诊断 | 端点信息 | `/dashboard/identity/status/endpoints` |
| 状态与诊断 | 连接测试 | `/dashboard/identity/status/diagnostics` |
| 不在侧栏 | 授权页预览 | `/dashboard/identity/preview/authorize` |

原指定前三组顺序保持；作用域、会话、审计、应用接入和诊断为补充设计。页面合并、拆分或导航改变需确认，不把初版“先建骨架”视为当前待办。

## 3. 页面职责与数据来源

| 页面 | 职责 | 来源 |
| --- | --- | --- |
| 仪表盘 | 模式、用户与应用数量、近 7 天登录授权、异常 | `getIdentityOverview()` |
| 基础文本 | 名称、图标、描述、版权及条款链接 | 设置系统 |
| 外观 | 授权页结构、草稿快速预览、独立预览入口 | `identity.appearance.*` |
| 作用域 | id、名称、说明、默认授予、敏感性 | `listScopes()` |
| 密钥管理 | 本站凭据置顶锁定、轮换与注入、其他凭据 | `listInterkeys()`、`rotateInterkeyAction()`、`injectIntoLocalAction()` |
| Passkey、双重验证 | 后续设计为全站总开关；本人凭据在前台管理 | MFA 规范，初稿自助页计划已被后续记录替代 |
| 会话与设备 | 查看、撤销活跃凭据 | `listIdentitySessions()`、`revokeSessionAction()` |
| 审计 | 身份事件筛选、分页与导出 | `listIdentityEvents()` |
| 产品 | slug、名称、图标、状态与 CRUD | `listProducts()`、`createProductAction()` 等 |
| 应用 | App ID、白名单域、回调、scope、secret 状态 | `listClients()`、`createClientAction()` 等 |
| 授权记录 | 用户、应用、scope、时间与撤销 | `listConsents()`、`revokeConsentAction()` |
| 站点互联 | RP 凭据、方向、最近使用与状态 | 与密钥管理共用服务 |
| 端点信息 | issuer 与可复制端点 | `getDiscoveryDocument()` |
| 连接测试 | 从站远端发现文档与 issuer 校验 | `testInterkeyConnectionAction()` |
| 授权预览 | 示例同意页，不发授权码与令牌 | `listScopes()`、已保存外观设置 |

本站产品和应用不可删除；客户端 secret、interkey secret 仅创建或轮换时显示一次，之后只显示已配置。本站 isSelf 对象置顶，界面隐藏删除入口，服务仍必须拒绝删除。

## 4. 实现接入位置

1. `src/lib/nav.ts`：`NavIconName` 和 NAV 登记 identity 链接、prefix 匹配。文件保持纯数据，禁止导入 Lucide、Zod、React。
2. `src/components/dashboard/nav-icons.ts`：补全 NAV_ICONS 映射。
3. `dashboard-shell.tsx`：sidebar、bar 两处身份导航判据。
4. `identity-nav.tsx`：身份导航。
5. `src/lib/site-routes.ts`：每个 page.tsx 对应 private 路由登记；`pnpm check:routes` 双向检查文件与清单。
6. 页面位于 `src/app/dashboard/identity/**/page.tsx`，组件为 `src/components/dashboard/identity-*.tsx`。

页面复用现有 header、h1、说明及 Module，不假设存在全局 PageHeader。字号、字距等以 [UI 规范](../design-spec.md) 为准，不复制旧示例中的负字距。layout 提供统一保护，页面及动作仍按 requireEditor 结果处理身份。Next 16 的 params 为 Promise；notFound、redirect 的控制流异常不得被普通 catch 吞掉。

蝴蝶锁唯一设置入口为 `/dashboard/settings/security/encryption`，面板 `src/components/dashboard/butterfly-lock.tsx`，登记在 `BESPOKE_PANELS["security/encryption"]`；动作 `src/lib/actions/butterfly-lock.ts`、服务 `src/lib/services/settings-encryption.ts`。不得重复创建身份页入口。界面称蝴蝶锁，代码 encryption 键名保持兼容。

## 5. 设置注册

每项需提供 key、group、section、label、description、control、default、exposure 和长度/取值约束。例如下列为注册数据格式，不是新增设置指令：

```text
key: identity.branding.displayName
group: identity
section: branding
label / description: 按文案规范
control: text
default: "iCe ID"
exposure: private | protected | public
```

原稿控件清单为 `text`、`secret`、`textarea`、`number`、`boolean`、`select`、`steps`、`color`、`image`、`checkbox-list`、`json`、`timezone`、`media-list`、`radio`、`sortable-list`、`custom`；当前支持以 Control union 为准。

数组控件登记 MULTI_VALUE_CONTROLS，只写秘密登记 SECRET_CONTROLS。secret 使用初值空、密码不回显、留空不保存、传 props 前裁剪、`clearSettingSecretAction` 清除的完整链路，不能重复实现局部安全逻辑。

## 6. 交互约束

### 绑定迁移

超期未绑定需限制操作。初稿 Modal 不支持 `dismissable: false`，需要扩展 ModalOptions、条件渲染 Close、处理 Esc/遮罩；该状态未经本轮核验，不声明已完成。真正强制在服务端：超期未绑定的写操作拒绝。界面需保留批准的可达退出路径，不能只靠弹窗控制权限。

### 授权页预览

2026-10-15 修订记录：

- 外观页顶部快速预览随表单草稿更新，不要求保存。
- 打开预览页在新窗口访问固定 `/dashboard/identity/preview/authorize`。
- 独立页读取已保存的 identity.appearance.*、identity.branding.*；保存后刷新取得最新值，layout、theme、accent、clientLogo 查询参数可临时覆盖。
- 独立预览不导入 action、不产生授权凭据，按钮不可点击但保留 hover、focus、active。
- 与同意页共用 IdentityConsentPreview，按站点图标、连接图标、应用图标顺序呈现；应用图标缺失回退站点图标，再缺失使用字母。

旧稿的 `getAuthorizationPreviewData()` 与“顶部完整实时预览”未存在，不恢复该接口承诺。

## 7. 依赖、复用与验收

原阶段依赖为 P0 后接真实服务签名与设置注册；导航、布局、路由清单及通用 Modal 可独立准备。历史 P0/P4 状态不作为现行排期，完成情况见总体规格与 MFA。后台登录按钮、全局账号编号、跨站数据合规等待决按决策来源确认；产品层已批准，不能继续列为未定。

复用入口：

| 能力 | 文件或接口 |
| --- | --- |
| 侧栏 | `settings-nav.tsx` |
| 列表与设置布局 | `moments/page.tsx`、`comments/page.tsx`、`settings/[group]/[section]/page.tsx` |
| 确认反馈 | `useModal()`、`modal.confirm({ variant: "warning", … })` |
| 密钥输入 | `src/components/ui/secret-field.tsx` |
| 排序 | sortable-list 控件 |
| 定制设置 | BESPOKE_PANELS |
| 图标 | NAV_ICONS 的 Record 约束 |
| 前台 SSO 入口 | `user-menu.tsx` 与 `auth-dialog.tsx`，两处文案和行为一致 |

验收须覆盖真实服务、角色与会话、空值与失败、密钥一次性显示、系统对象保护、响应式和键盘操作。界面夹具不替代后端授权、写入或完整流程验收。历史侧栏并行分支与固定人员分工不再作为开发前置。
