# 部署与更新指南

本文介绍 Omini Space Community 的自托管部署、数据库迁移与镜像覆盖升级方式。

社区版采用标准的 Docker 镜像覆盖升级模式：应用代码随镜像更新，数据库与上传文件保存在独立命名卷中，不包含商业版的持久化 A/B 版本卷与后台一键在线升级功能。

## 一、环境要求

- 数据库：PostgreSQL 16 或更高版本（Compose 默认使用 `postgres:18-alpine`）
- 运行方式（二选一）：
  - Docker + Docker Compose（推荐）
  - Node.js 20+、`pnpm` 与可访问的 PostgreSQL 实例
- 反向代理：Nginx、Caddy 或 Cloudflare Tunnel（生产环境请启用 HTTPS）

## 二、环境变量

复制 `.env.example` 为 `.env`，至少确认以下配置项：

| 变量名 | 说明 |
| --- | --- |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Docker Compose 使用的 PostgreSQL 凭据（生产环境请修改默认口令） |
| `DATABASE_URL` | PostgreSQL 连接字符串（本地开发时使用） |
| `APP_PORT` | 对外暴露的站点端口，默认 `5500` |
| `SYSTEM_KEY` | 可选，全站主密钥（用于加密敏感设置）。可通过 `keygen` 命令生成 |
| `TZ` | 站点时区，默认 `Asia/Shanghai` |
| `OMINI_TELEMETRY_DISABLED` | 默认开启；设为 `1` 或 `true` 可禁用匿名装机统计 |
| `OMINI_TELEMETRY_URL` | 可选，覆盖默认匿名装机统计接收端点 |

安全提示：切勿将 `.env`、数据库口令或主密钥提交至版本控制，也不要在公开日志中打印完整凭据。

## 三、首次部署（Docker Compose）

```bash
# 1. 启动数据库并等待就绪
docker compose -f docker-compose.prod.yml up -d --wait db

# 2. 构建应用镜像
docker compose -f docker-compose.prod.yml build app

# 3. （可选）生成全站主密钥并写入 .env 中的 SYSTEM_KEY
docker compose -f docker-compose.prod.yml run --rm --no-deps app keygen

# 4. 执行数据库迁移（必须在启动应用前完成）
docker compose -f docker-compose.prod.yml run --rm --no-deps app migrate

# 5. 启动应用（默认监听 http://localhost:5500）
docker compose -f docker-compose.prod.yml up -d --wait app
```

首次访问站点时，系统会自动跳转至初始化向导（`/oobe`），引导完成管理员账号创建与站点基础设置。

若在本地开发环境调试：

```bash
pnpm install
pnpm db:migrate
pnpm dev
```

## 四、常规升级（镜像覆盖模式）

升级到新版本时，请按以下顺序操作：

1. 备份数据：完整备份 PostgreSQL 数据库与上传卷（`open-omini-space-uploads`）。
2. 获取新版本：执行 `git pull` 或拉取新版本预构建镜像。
3. 构建或拉取镜像：
   ```bash
   docker compose -f docker-compose.prod.yml build app
   # 若使用自建镜像仓库，改为：docker compose -f docker-compose.prod.yml pull app
   ```
4. 执行新增迁移：
   ```bash
   docker compose -f docker-compose.prod.yml run --rm --no-deps app migrate
   ```
5. 覆盖重启应用：
   ```bash
   docker compose -f docker-compose.prod.yml up -d --wait app
   ```
6. 验证与回滚：访问首页、后台设置与登录流程确认正常；若新版本启动异常，切回上一版本代码/镜像并按备份恢复数据库。

## 五、自检命令

在部署前或修改配置后，可运行以下命令检查代码与产物边界：

```bash
node scripts/check-community-artifact.mjs
```

该脚本会验证社区版源码与 `.next` 构建产物中未残留闭源模块目录、桩文件或受限路由。
