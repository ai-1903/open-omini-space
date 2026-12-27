# Air Data 存储设计

Air Data 管理本地、外链和对象存储的统一访问；iCerya Data 管理数据的公开形状，两者独立。品牌标识为 `STORAGE_NAME`，命名依据为 2026-09-23 决策。

文档编号 `ICERYA-SED-AIRDATA-001`。设计于 2026-09-23 评审通过；实现进度记录更新至 2026-09-29，历史变更至 1.3。本文保留要求、已记录实现及未完成事项，本轮未重新进行存储验收。

实现入口：`src/lib/services/storage.ts`。`pnpm check:data` 不覆盖本层，探针见第 7 节。相关规范：[数据契约](data-contract.md)、[蝴蝶锁](butterfly-lock.md)、[构建](build.md)。

## 1. 范围与职责

| 范围 | 内容 |
| --- | --- |
| 存储后端 | 本地与 S3 兼容对象存储，包括 R2、腾讯云 COS |
| 统一访问 | 目标选择、读取回退、写入、删除、错误映射 |
| 配置与保护 | 目标表、凭据加密、后台配置与 API |
| 不包含 | 存量对象搬迁、腾讯云 CI、数据契约层、`storage/exports` 日志导出 |

对象的键形如 `gallery/<mediaId>/<16字节hex>.webp`，公开地址由存储层映射。数据字段归 iCerya Data，读取授权归业务域。更换存储厂商不应要求修改 `src/lib/data/`。

约束来源为 2026-09-23 需求：使用本站映射地址；保护资源使用私有桶；一份实现覆盖 S3 兼容后端；不迁移存量文件，新旧后端并存；凭据由蝴蝶锁保护；离线和内网不在服务范围；禁止引入 GPL、AGPL 代码；依赖须兼容 Docker standalone。后续允许普通内容使用公有读目标，照片仍强制私有，具体规则见第 3 节。

部署假设为有持久卷的 Docker 常驻进程，非 serverless；对象存储需网络可达。历史性能观察使用 Cloudflare，不能据此推定所有部署均有边缘缓存。

## 2. 架构与接口

```mermaid
flowchart TB
    Consumer[业务服务与媒体路由] --> API[storage.ts 统一接口]
    API --> Selector[目标选择与读取回退]
    Selector --> Local[localBackend]
    Selector --> S3[s3Backend]
    Local --> Disk[storage/uploads]
    S3 --> Bucket[配置的对象存储目标]
```

| 组件 | 职责 |
| --- | --- |
| `storage.ts` 导出层 | `urlForKey`、`keyFromUrl`、`putObject`、`removeObject`、`statObject`、`openObject`；键校验及 Content-Type 推断 |
| 选择层 `backend()` | 读取目标配置、选择写入目标、组织读取与删除路径 |
| `localBackend` | 本地持久文件 |
| `s3Backend` | SigV4 请求及基本操作 |
| `signedFetch()` | 唯一签名实现入口，采用 `aws4fetch` |
| 配置与动作 | `storage-backends.ts` 服务、action、validation 及后台配置页 |

原设计的消费者清单为两个路由 `uploads`、`ice-img`，以及 `avatars`、`gallery`、`media-upload`、`media`、`photo-derivatives`、`signed-image`、`site-assets`、`linker/model` 八个服务。接口兼容为默认约束；已批准的相册私有上传扩展例外见下。

### 后端契约

```ts
export type StorageBackend = {
  put(key: string, body: Buffer): Promise<void>;
  stat(key: string): Promise<{ size: number } | null>;
  open(
    key: string,
    range?: { start: number; end: number },
  ): Promise<ReadableStream<Uint8Array> | null>;
  remove(key: string): Promise<void>;
};
```

- 导出层及后端内部均校验键：最多三段，字符集受限，明确排除 `.`、`..`。
- `range` 为闭区间，与 HTTP、S3 Range 对齐。
- `remove` 对对象不存在按成功处理，不把其他失败视为成功。
- 不提供 `removePrefix`；2026-09-23 核查的删除均按已知 URL 执行。

### 上传契约

```ts
export async function putObject(options: {
  directory: string;
  extension: string;
  body: Buffer;
  requirePrivate?: boolean;
}): Promise<{ url: string; key: string; backendId: string | null }>;
```

`backendId` 标明落点，null 表示本地。2026-09-23 批准新增 `requirePrivate` 与返回字段，涉及相册、派生图和上传通道；其余调用方不传时保持原行为。新增后端不得继续扩大导出签名或改动无关消费者。

## 3. 目标选择与访问形态

每个对象存储目标独立保留配置，避免换桶后旧对象失去访问路径。

| 操作 | 选择规则 |
| --- | --- |
| 普通写入 | 按顺序选择首个启用目标；无启用目标时写本地 |
| `requirePrivate` 写入 | 只选择启用的私有读写目标；无符合目标时写本地 |
| 读取 | 遍历全部目标，最后本地；只在未命中 null 时回退，异常向上传递 |
| 删除 | 已知所属目标时按归属删除；停用不取消已有对象的删除路径 |
| 停用 | 仅退出新写入候选，仍参与读取与删除 |

读取将启用目标排前属于性能选择，不能排除停用目标。目标不可用时整条读取失败，不跳过并伪装未命中。

| `access` | 含义 | 访问限制 |
| --- | --- | --- |
| `private` | 私有读写，默认 | 仅本站授权读取端点 |
| `public-read` | 公有读、私有写 | 持有对象地址者可读取，不能视为受保护资源 |

本地始终存在、私有读写，不登记为可删除目标。普通内容可选择公有读目标；相册照片不得进入公有读目标。

公开文件链接的解析规则（媒体与文件管理的源直链、任何把对象路径交给持有人直接取用的位置）：

| 目标形态 | 公开链接 |
| --- | --- |
| 配置了 `cdn_url` | `{cdn_url}/{path_prefix}/{对象键}`，不带桶名与服务地址 |
| 未配置 `cdn_url` | 不产生公开链接；继续使用站内 `/uploads` 地址，由读取端点端出字节 |
| 私有目标 | 不产生公开链接；签名地址指向服务地址，不经过 CDN |
| 本机存储或外链 | 保持站内 `/uploads` 地址或原始外链地址 |

对象服务的裸域名是服务商要求的内部地址，不直接交给访客；缺少 CDN 配置时不把访客引向服务地址。

写入对象存储时显式带 `Content-Type`（由键的扩展名推出）。对象存储不会按扩展名推导类型，缺省会存成 `application/octet-stream`，浏览器拿到后 SVG 不按图片渲染。SVG 因此也不走 CDN 重定向，统一由 `/uploads` 读取端点按 `image/svg+xml` 端出，历史上传的旧对象同样适用。

CDN 基址视为桶根：CDN 以桶为源站时，回源路径就是桶内键，与桶在服务地址里的寻址形态无关。基址可以带路径段，首尾斜杠在读写两侧归一。

### 相册与图片选择器

- 相册上传按通道强制 `requirePrivate`，无私有目标时使用本地。
- 选择器 `privateAccess` 默认 false，保持既有消费者行为；true 时只显示私有目标与本地资源，并提供 Banner。
- 界面过滤不构成授权边界，相册服务端入库仍须验证来源目标。原记录标为未完成，不能仅凭选择器过滤关闭该项。
- 将含相册引用对象的目标改为公有读时，必须拒绝，或在明确警告后取得显式确认。原记录标为设计要求、尚未实现。

`media.backend_id` 以外键关联目标；历史 null 表示本地。记录归属用于选择器筛选和精确删除，避免逐行网络探测。目标只允许停用，不提供删除入口，外键采用 `on delete restrict`。

## 4. 配置与 S3 适配

### `storage_backends`

| 列 | 类型 | 语义 |
| --- | --- | --- |
| `id` | uuid | 主键 |
| `label` | text | 可识别名称 |
| `endpoint` | text | 对象存储端点 |
| `bucket` | text | 桶名 |
| `region` | text | R2 使用 `auto`，COS 使用实际区域 |
| `access_key_id` | text | 访问标识 |
| `secret_access_key` | text | `enc:v2:` 密文 |
| `path_prefix` | text | 空值表示桶根 |
| `cdn_url` | text | 公开文件链接的 CDN 基址；空值表示不产生公开链接，前台继续用 `/uploads`（迁移 0078） |
| `access` | enum | `private`、`public-read`，默认 private |
| `enabled` | boolean | 默认 true |
| `sort_order` | integer | 选择与读取顺序 |
| `created_at` | timestamp | 创建时间 |

不提供 `path_style` 列，按 endpoint 主机名是否以桶名开头推断：COS 的 `https://<桶>-<APPID>.cos.<区域>.myqcloud.com` 使用虚拟主机式，R2 的 `https://<账号ID>.r2.cloudflarestorage.com` 和 MinIO 主机加端口使用路径式。旧记录规定 URL 无法解析时回退路径式；配置校验不能因此接受非法 endpoint。

保存时校验 endpoint、bucket、access_key_id、secret_access_key 完整性；`cdn_url` 可为空，非空时须为 http(s) 地址，长度上限 300。
原稿中“access 为 s3”与上述 access 枚举冲突，不作为可用枚举值；配置校验的精确判据需另核实现。region 空值按原设计保存为 auto，但 COS 必须填写实际区域，不能将 auto 用于所有厂商。

### 凭据

多目标凭据由密钥环直接处理，不套用单值设置控件：

```ts
import { sealValue, openValue } from "@/lib/keyring";

await sealValue("data", secretAccessKey);
await openValue(row.secretAccessKey);
```

密文格式为 `enc:v2:<keyId>:<base64>`，与设置域的 `sealForWrite` 使用相同 data 密钥。设置域只有登记在 `SECRET_CONTROLS` 的控件走保护链；text 或无描述符的自定义项不能假定会加密。

### 签名、寻址与超时

签名统一封装在 `signedFetch()`，2026-09-23 决定采用 MIT 许可、无下游依赖的 `aws4fetch`，历史已验 R2 与 COS。自写约 150 行 SigV4 和 Apache-2.0 的 `@aws-sdk/client-s3` 为历史候选，不构成当前选型。

- R2 region 为 auto，空值与 us-east-1 可按兼容逻辑归一；COS 使用实际区域，如 ap-beijing。
- 区域或签名错误可能均返回 403；错误诊断保留服务端 `<Code>`，解析失败时保留 HTTP 状态，禁止诊断过程掩盖原错误。
- R2 的 CRC-64/NVME 仅支持全对象，CRC-32、CRC-32C、SHA-1、SHA-256 支持组合式。AWS SDK v3 从 3.729.0 默认发送全对象校验和，需按兼容要求处理；当前方案不主动发送该校验和。
- 单次 PUT，不实现分片上传。历史站点格式上限为 50 MB，S3 单次 PUT 上限为 5 GB。若引入分片，S3 非尾片至少 5 MB，R2 还要求非尾片等长。
- 对象存储调用须有超时，原设计建议 8 秒；幂等读取可重试一次，写入不自动重试。历史链路采样为 1 至 7 秒，不据偶发超时单独归因。

## 5. 失败、安全与性能

### 错误模型

| 类别 | 条件 | 读取响应 |
| --- | --- | --- |
| `not_found` | HTTP 404、NoSuchKey 等确定不存在 | 404 |
| `unreachable` | 连接、DNS、超时失败 | 503 |
| `unauthorized` | 凭据或权限失败，HTTP 401、403 | 503 |
| `malformed` | 响应损坏或配置错误 | 503 |

仅 not_found 可映射 404。历史本地 stat 将全部异常视为不存在的行为不能作为新后端标准；EACCES 等故障应与未命中区分。结构化日志记录类别、键和后端名，禁止包含 Access Key、Secret、完整签名 URL；浏览器响应不得包含凭据。

### 保护与读取入口

| 端点 | 用途 |
| --- | --- |
| `/uploads/<key>` | 永久地址，文章、瞬息、评论媒体 |
| `/ice-img/<token>` | 72 小时签名地址，相册 |

签名链接保护以对象不能绕过本站读取为前提；公有读目标不具备该保证。`next.config.ts` 对上述路径设置 sandbox CSP、nosniff；桶直链不会继承本站响应防护，SVG 上传尤其需要保留该边界。

标准保护可自动解密。高级保护在解锁前无法读取 data 密钥，解锁后恢复；切换级别只改变密钥保管方式，不重写凭据密文。媒体路由不由页面布局门禁覆盖，proxy matcher 排除 uploads、ice-img，因此锁定期间仍会执行请求；无法解密存储凭据时返回 503，不得伪装 404。前台锁定 401 与后台跳解锁页属于各自页面行为。

### 性能与缓存

2026-09-23 生产观察：首页服务端渲染 32 至 137 ms，媒体 Cloudflare 首次 MISS、后续 HIT。`/uploads/` 的缓存头为 `public, max-age=31536000, immutable`；webp、jpg、mp4、svg 属于当时默认缓存扩展名。观察不保证持续命中，实际受失效和边缘策略影响。媒体响应不得新增 Set-Cookie 破坏缓存。

对象存储未命中边缘时由容器回源并转发，该代价已纳入设计，不作为公开受保护桶的依据。可选 `storage.health` 只读探测尚待确认。

## 6. 已记录实现与待办

以下为截至 2026-09-29 的文档记录，本轮未重测。

| 项目 | 状态与来源 |
| --- | --- |
| 目标表、`media.backend_id` | 完成，`e94c6d1`，迁移 0062 |
| 对象存储、寻址、区域与错误 | 完成，`6f11a5d`、`254615a` |
| 选择层、读取与 requirePrivate | 完成，`0556834`、`669409c` |
| 停用后的读取与删除 | 完成，`4163452` |
| 故障映射、媒体写入 backend_id | 与选择层同批 |
| 配置服务与界面 | 2026-09-25 合入，`feat/storage-settings`、`feat/storage-ui`，`e893c36`、`6521699` |
| 相册来源服务端校验 | 原记录未完成 |
| 含照片目标改公有读的拦截或确认 | 原记录未实现 |
| 连通性测试动作、防盗链空 Referer 策略 | 原记录未定 |
| 凭据保护专用探针 | 原记录未写 |

Cloudflare Hotlink Protection 的历史覆盖为 gif、ico、jpg、jpeg、png，不含本站 webp 派生图；防盗链需单独评审 WAF 规则，不能假设内置开关已覆盖。

## 7. 测试与验收

测试分层：签名已知向量、键校验及 Range 换算的单元测试；真实桶读写删除与故障集成；后台上传、前台读取、删除后失效的端到端；既有探针及适用 `pnpm check:*` 回归。

| 探针 | 历史覆盖与状态 |
| --- | --- |
| `scripts/probe-storage-s3.ts` | R2、COS 各 16 项，四操作、错误及区间 |
| `scripts/probe-storage-targets.ts` | 19 项，目标表到读写、私有上传、停用后访问 |
| `scripts/probe-storage-local.ts` | 19 项，本地回归 |
| `scripts/probe-storage-credentials.ts` | 计划项，原记录未写；不得作为已执行命令 |

真实桶探针必须使用非空 `S3_PREFIX`，仅修改此前缀及本次创建的数据库行；结束清理对象和行。绕过服务直接写表后显式调用 `invalidateTag(STORAGE_TARGETS_TAG)`，避免缓存造成假结果。

验收判据：

1. 启用并选中对象存储的上传只写目标桶，本地 uploads 不因该上传增长；本地回退按第 3 节验证。
2. 旧对象通过 uploads、ice-img 两入口可读。
3. Range 返回 206，字节闭区间正确。
4. 桶不可达返回 503，并有可定位日志。
5. 删除媒体清理 thumb、medium 派生对象，确认不可再读。
6. 私有目标不带授权无法直接访问桶对象。
7. 停用的行为在界面明确，旧对象仍可读、可删。
8. 凭据列为 enc:v2 密文，不泄漏到响应和日志。

新增后端与依赖需进入 standalone 验证。发布前另验私有选择器、来源绕过、目标访问形态变更和凭据锁定路径；未完成项不能由历史绿色结果代替。

## 8. 风险与历史决策

| 风险 | 控制与状态 |
| --- | --- |
| 故障误报 404 | 错误分类及失败回归 |
| 凭据明文或泄漏 | 密钥环、响应裁剪、日志与专用探针 |
| 停用导致旧对象失联 | 读取删除包含全部目标 |
| 公有读泄露相册照片 | 私有上传、选择器及尚待完成的服务端校验 |
| 厂商差异与原生依赖 | R2、COS 真实桶及 standalone 验证 |
| 并行修改冲突 | 按存储层、配置 API、界面划定文件归属 |
| Cookie 破坏边缘缓存 | 媒体响应回归 |

| 日期 | 决策或变更 |
| --- | --- |
| 2026-09-23，1.0 | 初版，编制记录为桃子；原单配置方案后被多目标替代 |
| 2026-09-23，1.1 | 多目标表、访问形态、私有选择器、backend_id、requirePrivate；批准 aws4fetch、外键、只停用不删除 |
| 2026-09-23，1.2 | 评审通过，补寻址与厂商区域规则、探针及实现差异；私有访问默认关闭 |
| 2026-09-24 | 目标异常整条失败，仅 null 回退；来源校验仍待完成 |
| 2026-09-25，1.3 | 上传通道判定归存储层；停用只影响写入，修复旧对象访问 |
| 2026-09-29 | 修正配置与界面已合入状态 |

历史实施阶段为 M0 接口定稿及 backend 异步化，M1 存储、配置、界面并行，M2 R2/COS 联调，M3 防盗链、文档、验收。原固定人员分工与人日估算不作为现行开发依赖。原评审记录为管理员、雪梨、清月，技术决定以本节和相应契约为准。
