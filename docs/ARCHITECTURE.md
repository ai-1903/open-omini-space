# 架构说明

Omini Space Community 基于 Next.js App Router、React、TypeScript、PostgreSQL 与 Drizzle ORM 构建，遵循核心清晰、边界明确、按需装配的工程原则。

## 目录概览

```text
src/
  app/                 页面与 API 路由（App Router）
    (site)/            前台公开站点（文章、专栏、随笔、瞬息、相册、用户中心）
    dashboard/         管理后台（内容、媒体、设置、统一身份中心、系统日志）
    api/               公开与内部接口（含统一身份中心 OIDC/OAuth 端点）
    .well-known/       OIDC 发现文档与 JWKS 端点
  components/          共享 UI 组件与交互视图（基于 Base UI 与 Tailwind CSS）
  lib/
    auth/              本地会话、角色权限与登录挑战
    data/              公开数据契约与显式字段投影
    db/                Drizzle schema、迁移守卫与数据库访问
    identity/          统一身份中心（OIDC / OAuth 2.0 / 联邦 / MFA）
    keyring/           蝴蝶锁密钥环与加密基础设施
    modules/           可选模块接缝（社区版均为零副作用实现）
    search/            进程内全文搜索（MiniSearch）
    services/          领域服务层（内容、存储、统计、邮件等）
    settings/          设置注册表、校验与工作副本/已发布隔离
    telemetry/         可选的非阻塞匿名装机统计
```

## 关键设计约束

1. 显式公开数据投影：对外输出的数据形状由 `src/lib/data/` 显式列举，避免直接整表透出内部字段。
2. 工作副本与已发布分离：后台设置编辑读取工作副本，前台策略与公开接口仅读取已发布设置。
3. 模块接缝零残留：闭源商业能力（Payment、Membership、Feedback、AI、Reading 与商业激活）通过 `src/lib/modules/` 接缝与核心解耦。在社区版中，对应业务源码、页面路由与 API 端点均已物理移除，接缝文件仅保留安全的空实现；历史数据库迁移与表定义暂保留为兼容基线，不包含任何读写入口。
4. 统一身份中心原生完整：社区版完整保留本地账户安全、通行密钥 / TOTP 双因素认证及 OIDC / OAuth 2.0 能力，开箱即可作为自托管身份提供方使用。
5. 匿名统计透明可控：`src/lib/telemetry/install-ping.ts` 默认开启，仅在进程启动后发送一次匿名版本与随机装机 ID（设置 `OMINI_TELEMETRY_DISABLED=1` 或 `true` 即可关闭），超时 3 秒、不采集域名或用户信息、失败不影响启动。

## 产物边界校验

`scripts/check-community-artifact.mjs` 会在构建前后校验源码目录与 `.next/app-path-routes-manifest.json`，确保社区版不包含任何闭源模块目录、桩文件或受限路由。
