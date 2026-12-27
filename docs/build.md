# 构建与发布指南

适用于本仓库 Docker standalone 产物。更新包布局、安装和恢复见 [A/B 更新](update.md)，协作与授权见 [工程规约](../AGENTS.md)。本指南不构成构建、迁移或发布授权。

## 1. 环境与版本

Node、pnpm 在 OrbStack 开发或隔离工具容器内运行。以下 pnpm 命令均在挂载本次源码、具备项目依赖的容器项目目录执行；Docker 命令在宿主仓库根目录执行。先确认 context、容器、挂载、数据库目标及工作目录，不借用安装实例构建源码。

| 标识 | 来源 | 更新规则 |
| --- | --- | --- |
| 产品版本 | `package.json` | 由用户批准；更新日志按远端发布流程处理，不自动重写 `src/lib/changelog.ts` 历史 |
| `internalBuildId` | 根目录 `build.json` | 正式构建时经批准递增，只增不减；初始要求从 10 起 |

两者纳入版本控制，不能依赖个人 shell 环境。开发构建不注入内部版本 ID；运行时版本需与预期产物核对，`unknown` 不能作为正确版本验收。

全站英文字体（Lexend Deca、Inter、JetBrains Mono）的 woff2 字面随仓库放在 `src/app/fonts/`，构建期不再向 fonts.googleapis.com 请求；Docker 构建环境到 Google Fonts 的连接不稳定时，构建仍可完成。英文字族可在「设置 - 外观 - 外观效果 - 英文字体」切换为 Lexend Deca、系统字体或 Inter；中文与等宽字体不受该设置项影响。许可证原文在同目录 `OFL-*.txt`。

## 2. 构建与部署类型

| 类型 | 方式 | 版本 ID | 数据边界 |
| --- | --- | --- | --- |
| 开发 | `docker-compose.yml`，dev、源码挂载 | 不注入 | 默认应用 6600，共享开发数据不可删除 |
| 全新安装测试 | 独立且获准的空数据栈，standalone | 不递增 | 需从空卷验证安装，不得误用共享卷 |
| 正式构建 | `docker-compose.prod.yml`，runner | 经批准递增 | 默认应用 5500；部署与更新另行验收 |

端口及卷名以实际 Compose 和环境变量为准。`down` 后 `up` 不会清空旧卷；重建镜像也不等于切换已有 A/B 槽中的运行代码。

全新安装测试须先明确目标栈、卷清单、备份、销毁范围与恢复方案，取得删档授权后再准备空环境。本文不提供默认删除数据库或上传卷的命令。

## 3. 构建档案与模块开关

档位（edition）是运行期的授权概念，由激活服务器下发；产物携带哪些模块是构建期决定，打包之后改不了。档位到模块开关的映射只有一份数据：`scripts/build-profiles.mjs`。新增一档（团队版、工作室版等）只改该文件，两个打包脚本与 `pnpm check:profiles` 随之生效。

| 档位 | 中文名 | AI 模块 | 状态 |
| --- | --- | --- | --- |
| `release` | 正式版 | 不含 | 可用 |
| `beta` | 内部测试版 | 携带 | 可用 |
| `advanced` | 高级版 | 携带 | 可用 |
| `education` | 教育版 | 不含 | 可用 |
| `special` | 特别版 | 携带 | 可用 |
| `team` | 团队版 | 携带 | 预留，打包时拒绝 |
| `studio` | 工作室版 | 携带 | 预留，打包时拒绝 |

模块开关以 `--build-arg AI_MODULE=0|1` 递给 `docker build`，`Dockerfile` 的 builder 层接住，`next.config.ts` 的 env 段注入，`src/lib/channel.ts` 读取。`APP_CHANNEL` 不随档位变化。正式版不含该模块，与稳定通道的既定行为一致；教育、高级、特别版在稳定通道下此前按通道默认值剔除了该模块，现由档案显式携带。

### 同一包内的档位组合

一个包只能带一份模块取值，故同一包内的档位必须同属一份档案。跨档案的组合（例如 `release,advanced`）在打包时被拒绝，并列出分两次打包的命令。未传 `--editions` 时，内测通道（`--build-channel insider`）按通道推导为 `beta`；其余通道默认取全部可用档位，因正式版与其余档位的档案不同仍会被拒绝，稳定通道打包时须显式写明档位。

`scripts/build-install-bundle.mjs` 按 `--edition` 取档位，包名与既有形状一致。未显式给出时按构建通道推导：内测取 `beta`，其余取 `release`，故不传该参数时产物与改动之前一致。同名产物仍按「同一构建号重复出包」拒绝，故同一构建号打多个档位需分目录或显式加 `--force`。

命令示例（在工具容器项目目录执行，不构成发布授权）：

```bash
# 更新包：正式版一档
pnpm release:pack --editions release

# 更新包：携带 AI 模块的档位合并为一包
pnpm release:pack --editions advanced,special

# 安装包：按档位构建镜像
node scripts/build-install-bundle.mjs --edition education

# 只推导参数，不碰 docker
pnpm release:pack --editions release --dry-run
node scripts/build-install-bundle.mjs --edition education --dry-run
```

自检：

```bash
pnpm check:profiles
```

覆盖注册表形状、解析结果（成立、冲突、预留、不认识的档位、空输入、去重）、参数映射两侧，以及两个脚本与 `Dockerfile`、`next.config.ts` 的接线。改动档位取值或删掉一处接线，退出码为 1。

### 待同步的打包界面（OS-X）

本仓库只登记参数契约，不修改 Xcode 工程。以下差异需在打包界面另行处理，位置为 `OS-X/iCeryaDevOA/iCeryaDevOA/Core/Release.swift`：

| 位置 | 现状 | 需要同步 |
| --- | --- | --- |
| `LicenseEdition` 档位枚举 | release、advanced、education、special | 与注册表对齐；`beta` 未出现在界面，`team`、`studio` 待启用后再加 |
| 更新包命令的 `--editions` | 拼单档位取值 | 取值随注册表；档位为多档时须同属一份档案 |
| 安装包命令 | 无档位参数 | 新增 `--edition <档位>`；不传时按通道推导，内测取 `beta`，其余取 `release` |
| 安装包的 `--skip-build` | 可复用已有镜像 | 携带 AI 模块的档位被拒绝复用，界面需提示或改为默认不勾选 |
| 更新包的 `--from local` | 可与任意档位组合 | 携带 AI 模块的档位被拒绝，界面需限制该组合 |
| 构建号与包名 | 同名产物被拒绝 | 同一构建号打多个档位需分目录或加 `--force`，界面需提示 |

## 4. 当前混淆策略

2026-09-13 决策：保留基础混淆，复杂混淆、V8 字节码和加密加载计划无限期暂停。不得自行移除 `pnpm obfuscate` 或重启暂停路线。

| 项目 | 状态 |
| --- | --- |
| 基础混淆 | `scripts/obfuscate.mjs`，Docker 构建中的 `pnpm build && pnpm obfuscate` |
| V8 字节码 | 暂停；需评估 Next 服务端 ESM 与加载方式兼容 |
| 加密与运行时解密 | 暂停；密钥随可执行软件存在，不承诺不可提取 |
| 整体模块混淆、chunk 图改名 | 暂停，见第 8 节历史限制 |

分发环境中的混淆用于增加读取和修改成本，不提供不可还原保证。基础逐文件混淆不能可靠隐藏跨 chunk 导出名。产物可运行与业务标识符不可读须分别验证。

`obfuscate` 就地修改产物，不包含在 `preflight` 或 `preflight:release` 中。官方镜像构建包含该步骤；使用本地产物打包时必须明确执行构建与混淆，并遵守目标平台限制。默认打包流程见更新指南，不以历史产物体积推定已混淆。

## 5. 构建与验收步骤

1. 确认批准的版本、构建 ID、代码基线及未提交差异。
2. 核对当前测试计划、隔离数据及清理条件，执行适用的静态检查和探针。
3. 构建正式产物，检查混淆、环境文件清理、许可证和原生依赖。
4. 按安装或 A/B 更新流程部署到获准环境，不直接把镜像重建当成安装新版本。
5. 检查运行版本、页面与 API、日志、媒体、数据库和保护状态。

Docker 构建命令在宿主仓库根目录执行：

```bash
docker compose -f docker-compose.prod.yml build
```

静态检查在开发容器项目目录执行，按改动范围选择：

```bash
pnpm typecheck
pnpm lint
pnpm check:data
pnpm check:identity
pnpm check:settings
pnpm check:routes
pnpm check:time
pnpm check:colors
pnpm check:motion
pnpm check:install
pnpm check:profiles
pnpm check:ai-artifact
```

AI 模块在构建期剔除：正式构建不认 `.ai` 后缀，AI 页面与端点不参与构建；编辑器与图库里的 AI 入口换成桩实现，AI 目录因此不进依赖图。两个方向都由产物证明：

```bash
AI_MODULE=0 pnpm build && pnpm check:ai-artifact --expect off
AI_MODULE=1 pnpm build && pnpm check:ai-artifact --expect on
```

`postbuild` 按本次构建的开关自动执行同一份检查，方向取自环境变量；不带参数直接执行时同样取自 `AI_MODULE`。产物目录缺失时按未执行处理并退出 0，`--require` 改为失败。

查看 preflight 计划：

```bash
pnpm preflight -- --list
```

完整 `pnpm preflight` 及 `pnpm preflight:release` 可能写库、写文件、联网或构建。先审核清单、必需级别及环境，不能当作纯只读检查。

### 已知验收限制

详见 [工程审查](reports/工程审查-2026-10-19.md) E05 至 E08：

- 当前探针发现只包含 `.ts`，不自动纳入 `.tsx` 和 SQL。
- 执行期间网络错误可能被改判为跳过，必需检查未执行时退出零不代表发布通过。
- 部分探针结束钩子可能覆盖失败退出码。
- `.preflight.lock` 的 PID 检查和写入非原子；已有活跃持锁者时退出 2，不能保证同时启动互斥。

修复前人工确保同一工作树仅一批执行；共享数据库的不同工作树不得同时运行写库探针。清理陈旧锁前确认主机、进程和任务，不按文件年龄直接删除。

### 迁移生成与数据库验收

`pnpm db:generate` 比较代码 schema 与迁移快照，可能写入 `drizzle/`，不是无副作用门槛。仅在获准生成文件的工作树执行，评审新增 SQL 与快照；不能据此证明目标数据库已升级。

目标数据库另查迁移身份、列、约束和真实读写，迁移数量相等不能证明一致。已应用迁移不可重写。不得为通过文档验收运行迁移或 `db:push`。

## 6. 空库初始化顺序

以下为流程，不是可直接执行的生产脚本；数据库 URL、容器和权限必须先核定。

1. 配置目标环境，保存数据库凭据、密钥及恢复资料。
2. 在目标 Compose 栈启动数据库，等待真实健康。
3. 在具备依赖的工具容器内执行获准的 `pnpm db:migrate`，确认连接的是目标栈；不要直接使用 `.env` 中指向开发库的连接串。
4. 仅在适合初始化的空环境执行获准的 `pnpm db:seed`，检查必要设置；不能只凭设置行数判断迁移完成。
5. 启动应用，核对启动日志及初始化向导；应用曾在缺表状态启动时，迁移后另确认是否需要重启。

启动数据库与应用的 Compose 命令分别为：

```bash
docker compose -f docker-compose.prod.yml up -d db
docker compose -f docker-compose.prod.yml up -d --build app
```

两条命令之间仍需完成已批准的迁移与初始化。停止重建不会替代迁移与初始化；不同安装形态的自动迁移能力须按实际入口另核，不能概括为“迁移均在启动时执行”。

## 7. 运行验收

- 后台版本信息中的 appVersion、internalBuildId 与预期一致，同时核对当前 A/B 槽。
- 页面、登录、后台、媒体及相应 API 无意外 500，状态符合各端点的认证、方法和业务契约。
- 日志可定位失败，不以“无 error 字样”单独判断成功。
- 数据库为目标实例，上传共享路径正确，保护与迁移状态可靠。
- Linux 目标平台原生依赖及图片优化可用；构建成功不替代运行验收。

默认正式构建栈的只读检查示例：

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://localhost:5500/api/identity/mfa
docker compose -f docker-compose.prod.yml logs --tail=50 app
```

未经认证的端点可按约定返回 401 或 405，不能机械要求所有请求为 200。实际端口不同需使用目标环境地址。

## 8. 混淆历史与恢复条件

以下为 2026-09-12 至 09-13 的原验证记录，本轮未重新执行。

| 试验 | 结果与限制 |
| --- | --- |
| 基础混淆接入 | 466 文件，10.9 MB 至 16.4 MB；独立 standalone 的 `/`、`/posts`、`/trice`、`/dashboard`、`/api/identity/mfa` 返回预期状态，记录无日志错误 |
| 跨 chunk 导出名 | `sealValue` 等仍可读，逐文件处理无法安全配对其他 chunk 的导入导出；renameGlobals 试验未解决，已恢复配置 |
| 引号内全局改名 | 提取 1254 个导出名，改写 4647 处，业务名检索归零，但五条路由均 500；因 data、content、title 同时是业务字符串，已撤销实现 |
| 后续方向 | 整体模块处理或基于 chunk 图配对改名未实现；不能将字符串全局替换视为解决方案 |

恢复高级方案前须重新获得授权，保留上述反例，并建立真实 standalone 自动回归。不得混淆依赖中的动态 require 或自检，不假定 ESM 可直接转为 bytenode；依赖变更需处理容器 node_modules 与锁文件一致性。客户端、服务端、字节码及加密加载应分阶段验证，不能用开发服务器正常代替发行产物验收。

## 9. 发布边界

版本批准、构建成功、包体合格、迁移完成、应用健康和发布完成分别记录。更新使用 [A/B 更新指南](update.md)，数据库恢复独立评审；本指南不授权推送、发布、删卷或修改共享环境。
