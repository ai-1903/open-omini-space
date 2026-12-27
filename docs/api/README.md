# iSpace 接口标准

本文规定前台、控制台与协议入口之间的接口边界、返回形状、权限和登记流程。实现以本文与[接口目录](catalog.md)为准；接口名与签名先登记后实现。

基线为 `main` 提交 `82feb08`，0.40 开发起点。接口变更须同步[接口目录](catalog.md)与[修正登记](remediation.md)。

## 一、适用范围

本文约束三类接口：服务端读取、写入动作、协议端点。数据库结构、领域服务内部实现、缓存与查询优化属于后端规范，不在本文重复。

调用方包括前台页面、控制台页面、客户端组件与外部服务。任何执行角色新增接口前先读本文与接口目录。

## 二、三个接口面

| 接口面 | 代码位置 | 调用方 | 约束 |
| --- | --- | --- | --- |
| 读取 | `src/lib/data/`、`src/lib/services/` | 服务端组件、写入动作、协议端点 | 客户端组件不得导入；公开字段显式投影；权限由调用链证明 |
| 写入 | `src/lib/actions/` | 页面与客户端组件 | 文件声明 `"use server"`；入口鉴权；返回 `ActionResult<T>`；不写 SQL |
| 协议 | `src/app/api/` | 浏览器、外部服务 | 只用于协议、实时、轮询与回调；除协议规定外使用统一响应包装 |

获取数据的默认方式：服务端组件直接调用领域服务或数据契约；交互后的读取调用已登记的 Server Action；不得为内部数据新增 HTTP 端点。

## 三、接口登记

新接口先在[接口目录](catalog.md)登记，再实现。登记内容至少包含名称、接口面、入参、返回、权限、错误、调用方与状态。

以下行为禁止：

1. 为单个页面或组件新增 `/api/**` 数据端点。
2. 在已登记接口之外新增同语义入口，形成两套并行实现。
3. 客户端组件导入 `@/lib/db`、`@/lib/services/` 或其他 `server-only` 模块。
4. 绕过接口目录直接导出新的 Server Action 或 Route Handler。
5. 已过时接口继续被新代码调用而不登记修正。

触达旧接口时按本标准统一：先迁移调用方，再删除或合并旧接口，并在[修正登记](remediation.md)记录原因与完成条件。

## 四、返回形状

### 写入动作

统一使用 `ActionResult<T>`（`src/lib/errors.ts`）：

```ts
type ActionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: ActionErrorCode;
      message: string;
      fieldErrors?: FieldErrors;
    };
```

规则：

- 预期失败以返回值表达，不抛异常；只有数据库不可用等意外错误向上抛出。
- `message` 用于界面展示；`code` 用于界面分支，取值受类型约束。
- 表单校验失败使用 `fieldErrors`；提交成功数据放入 `data`，无返回值时使用 `ActionResult<void>`。
- 部分成功须单列失败对象与原因，不得只返回成功或只回传总数。

### 协议端点

应用类协议端点使用统一包装：

```json
{ "ok": true, "data": {} }
```

```json
{ "ok": false, "error": { "code": "unauthorized", "message": "…" } }
```

规则：

- HTTP 状态与业务结果分别判断；不得以解析成功认定业务成功。
- OAuth、MFA、身份联邦与外部回调保持对应协议规定的形状，不套用本包装。
- 错误响应只包含安全可展示信息，不返回内部堆栈、SQL、凭据或完整签名地址。
- 需要轮询或流式响应的端点声明 `cache-control`，并按协议设置状态码。

### 服务端读取

服务端读取直接返回领域契约类型或数据契约投影，由页面处理空态与未授权。读取失败不得返回空数组冒充「无数据」。

## 五、权限

- 写入动作在入口调用 `requireEditor()` 或对应角色检查；对象归属与业务不变量在服务层检查。
- 页面隐藏、按钮禁用与客户端状态不构成授权。
- 协议端点按协议鉴权；新增匿名写接口须单独评审并登记理由。
- 会话读取只发生在动作层与路由层，服务层不读取请求上下文。
- 权限拒绝使用既有 `FORBIDDEN` 或对应 HTTP 状态，不伪装为成功或空结果。

## 六、命名

接口名与签名以[接口目录](catalog.md)登记为准。新增接口的命名由项目维护者确认后登记；仓库内不复制命名规约。

同一语义只保留一个接口名。

## 七、版本与兼容

- 内部接口不按路径版本化；公开 HTTP 协议需要版本时使用 `/api/v1/…`。
- 破坏性变更按「新增接口、迁移调用方、删除旧接口」顺序进行，禁止长期双写。
- 数据契约集合的公开形状变更时递增集合版本，并更新 `docs/data-contract.md`。
- 接口迁移期间，旧调用方与兼容结果须在修正登记中列出。

## 八、0.40 接口规划

0.40 新增能力先补齐接口，再开发页面。接口名、入参、返回与权限的完整签名见[接口目录实施计划](catalog.md)第五节；调用方不得按未定稿签名编写代码。

| 能力 | 接口 | 接口面 | 状态 |
| --- | --- | --- | --- |
| 页面 | `fetchPages`、`fetchPage`、`createPage`、`updatePage`、`deletePage`、`setPageStatus` | 写入 | 现行（动作 + 数据契约已实现） |
| 推流优化 | `fetchTrafficOverview`、`fetchTrafficTimeseries`、`fetchTopPages`、`fetchTopReferrers`、`recordInboundVisit` | 写入 | 现行（动作已实现；迁移 0068 应用后可用） |
| The Monument | `fetchMonumentEntries`、`createMonumentEntry`、`updateMonumentEntry`、`deleteMonumentEntry` | 写入 | 现行（动作已实现；迁移 0068 应用后可用） |
| 旅闻纪行 | `fetchTravelRecords`、`fetchTravelRecord`、`createTravelRecord`、`updateTravelRecord`、`deleteTravelRecord`、旅迹见证读写 | 写入 | 现行（动作与数据契约已实现） |
| 音乐舱 | `fetchMusicTracks`、`createMusicTrack`、`updateMusicTrack`、`deleteMusicTrack`、`reorderMusicTracks` | 写入 | 现行（动作与数据契约已实现，前台接线待第二阶段） |
| 主题与外观 | 沿用设置接口 `saveSettingsAction`、`saveStructuredSettingAction` | 写入 | 现行 |
| Air Code | 不新增动作，沿用设置接口 `saveStructuredSettingAction`、`saveCustomSettingAction`、`deleteSettingAction` | 写入 | 现行（值类型由设置注册表提供） |
| 产品名替换 | 无接口，使用 `src/lib/brand.ts` 与 `src/lib/apps.ts` 常量 | — | 现行 |
| 路径判定 | `checkPathAvailability` | 写入（交互式读取） | 现行（动作已实现，保存侧共用内核） |

参数与返回形状见接口目录登记；下面为两种典型调用形状：

```ts
updatePage({ for: pageId, with: patch }): Promise<ActionResult<PageSummary>>
fetchPages({ in: "dashboard", matching: keyword, limit: 20 })
```

## 九、验收

接口变更的交付须包含：

1. 接口目录与修正登记的更新。
2. 调用方清单与兼容性说明。
3. `pnpm check:api` 通过；该检查已实现（`scripts/check-api.ts`）并纳入静态基线，校验登记、端点、集合与客户端导入边界。
4. `pnpm typecheck`、`pnpm lint` 与相关 `check:*` 通过。
5. 主要成功路径、失败路径与权限路径的实际验证结果；未执行项单列。
6. 0.40 新接口的运行期判据由 `scripts/probe-api.ts` 覆盖（服务层与数据契约读路径、匿名信标路径判定、夹具清理）；动作层的请求级成功/失败/权限路径按页面另行验证并记录。

新增 `/api/**` 端点须在接口目录登记用途、鉴权方式与响应形状，否则视为私拉接口。

## 十、变更流程

1. 提出接口需求：领域、名称、调用方、数据来源与权限。
2. 中间执行官确认接口面与签名，登记接口目录。
3. 后端执行官补齐领域服务与数据结构。
4. 中间执行官实现动作或协议端点。
5. 前端执行官接入界面。
6. 主执行者复核接口目录与实现一致，执行静态检查与必要的行为验证。

接口需求不允许由前端或后端单方面实现后再补登记；先登记后实现。
