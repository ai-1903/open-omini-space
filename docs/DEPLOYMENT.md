# 部署与更新指南

本文介绍 Omini Space Community 的部署准备、运行配置与常规更新方式。

## 一、环境要求

- 数据库：PostgreSQL 16 或更高版本
- 运行方式（二选一）：
  - Docker + Docker Compose（推荐）
  - Node.js 20+、`pnpm` 与可访问的 PostgreSQL 实例
- 反向代理：Nginx、Caddy 或 Cloudflare Tunnel（生产环境请启用 HTTPS）

## 二、环境变量

复制 `.env.example` 为 `.env`，至少确认以下配置项：

| 变量名 | 说明 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 连接字符串 |
| `SITE_URL` | 站点对外访问地址（如 `https://example.com`） |
| `OMINI_TELEMETRY_DISABLED` | 默认开启；设为 `1` 或 `true` 可禁用匿名装机统计 |
| `OMINI_TELEMETRY_URL` | 可选，覆盖默认匿名装机统计接收端点 |

安全提示：切勿将 `.env`、数据库口令或主密钥提交至版本控制，也不要在公开日志中打印完整凭据。

## 三、启动与初始化

使用 Docker Compose 启动时，请按仓库内的 `docker-compose.yml` 与安装说明执行数据库迁移和应用启动；首次访问站点时，系统会引导完成管理员账号创建与站点基础设置。

若在本地开发环境调试：

```bash
pnpm install
pnpm db:migrate
pnpm dev
```

## 四、常规更新流程

社区版不内置自动在线升级。更新到新版本时，建议遵循以下步骤：

1. 备份数据：在更新前完整备份 PostgreSQL 数据库与上传目录（`uploads`）。
2. 拉取新版本：通过 `git pull` 或下载对应 Release 源码包。
3. 检查依赖与迁移：执行 `pnpm install`（或重新构建 Docker 镜像），并在确认备份完成后应用新增数据库迁移。
4. 重启并验证：启动新版本服务，访问首页、后台设置与登录流程，确认核心功能正常。
5. 异常回滚：若新版本启动失败，切回上一版本源码/镜像并按备份恢复数据库。

## 五、自检命令

在部署前或修改配置后，可运行以下命令检查代码与产物边界：

```bash
node scripts/check-community-artifact.mjs
```

该脚本会验证社区版源码与 `.next` 构建产物中未残留闭源模块目录、桩文件或受限路由。
