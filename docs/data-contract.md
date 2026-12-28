# iCerya Data 数据契约

`iCerya Data` 是程序与数据之间的契约层，命名于 2026-09-13，标识为 `PROJECT_DATA_NAME`。消费者包括本站前后端、未来插件与官方扩展。目标是隔离数据库结构变化，稳定公开字段与访问方式。

实现：`src/lib/data/`。静态检查：`pnpm check:data`。探针：`scripts/probe-data-contract.ts`。命令在开发容器的项目目录执行。系统分层见 [总体架构](项目总体架构.md)。

## 1. 职责与访问边界

| 职责 | 归属 |
| --- | --- |
| 公开字段、命名、暴露策略、缓存标签 | iCerya Data |
| SQL、join、聚合、窗口函数、复杂分页 | 领域查询 |
| 身份验证、授权、事务、业务规则 | 领域服务 |
| 对象存储与 URL 映射 | [Air Data](air-data.md) |

`Requester` 只声明调用身份，不证明身份；省略时默认未登录访客。同一进程内无模块沙箱，授权须由调用链验证，行级过滤由查询执行，字段级投影集中维护。不得把契约层扩展为 ORM 或查询 DSL。

## 2. 文件职责

| 文件 | 职责与依赖 |
| --- | --- |
| `contract.ts` | 纯类型，声明契约形状 |
| `collections.ts` | 纯数据，登记集合与字段 |
| `project.ts` | 纯函数，唯一字段投影与条件派生入口 |
| `adapters.ts` | `server-only`，普通表查询及领域取数适配 |
| `index.ts` | `server-only`，提供 `list`、`get`、`invalidate` |

前三个文件禁止导入 `server-only`、Drizzle、Zod、React 或数据库模块，须可由纯 Node 脚本、CI 快照器及未来 SDK 独立加载。

## 3. 契约与投影规则

### 显式定义公开类型

不得从数据库整行通过 `Omit<typeof articles.$inferSelect, ...>` 等方式推导公开对象，避免新增列自动进入响应。

```ts
export type ArticleSummaryContract = {
  id: string;
  slug: string;
  title: string;
  publishedAt: string | null;
  coverUrl: string | null;
};
```

时间采用 ISO 字符串；媒体提供已解析地址或展示判断，不暴露无消费用途的外键。上例仅说明显式类型写法，完整集合字段以 `collections.ts` 为准。

### 集中投影

适配器可返回额外字段，但不得直接交付给消费者；输出必须经过 `project()`。字段选择只在 `project.ts` 执行。领域服务负责构造字段值，不自行复制一套字段裁剪逻辑。

`CollectionDescriptor` 支持可选的行条件派生：

```ts
redact?: (row: T) => Partial<T>;
```

`project()` 在字段投影后统一调用 `redact`。回调只接收契约对象，使用对外字段判断，返回覆盖值，不作为增删字段的接口。不得把内部字段条件隐藏在回调中。

评论集合 `COMMENT` 的规则为：

```ts
redact: (row) =>
  row.status === "locked" ? { content: "", hidden: true } : { hidden: false },
```

锁定评论对所有读者均隐藏正文，但保留占位行。`scripts/probe-comment-contract.ts` 的历史记录为 20 条纯函数断言，不访问数据库；本轮未重新执行。

### 领域所有权

契约和取数分别注册。`collections.ts` 登记全部集合；`adapters.ts` 仅实现无专属领域的表查询。身份、密钥、用户相关 SQL 留在各自领域，通过现有服务适配。

`pnpm check:identity` 约束 `identity_*`、`keyring_*`、`users` 的访问目录；精确允许列表以脚本为准。适配器不得通过集中注册绕过表级边界。

## 4. 接入与调用

1. 在 `collections.ts` 显式定义契约，并登记 `CollectionDescriptor`：`id`、`version`、`owner`、`title`、`fields`、`readable`、`writable`、`internal`。
2. 在适配器登记取数函数和涉及的 `tables`；专属领域提供函数，适配器不复制 SQL。
3. 执行 `pnpm check:data`，确保契约与取数同时登记。`internal` 说明有意不公开的列，供文档和守卫判断。

调用约束：

- 页面和组件禁止导入 `@/lib/db`。
- 单项读取用 `get`，同次渲染通过 React `cache()` 复用；游标列表用 `list`，不隐式提供 `total`。
- 需要总数或 offset 分页时，显式调用领域查询并返回契约类型，投影仍经过 `project()`。
- 写入通过 Server Action、模块入口和领域服务执行，组件不得直接写库。
- 缓存标签由集合 `id` 经 `tagFor` 派生；写入后调用 `invalidate(descriptor)`，不另写平行标签。

## 5. 集合特定规则

文章详情契约 v8 提供 requiresEntitlement。受保护文章的公开正文与正文纯文本为空。按账号读取正文和试读由阅读服务处理。

### 文章

`ARTICLE` 与 `ARTICLE_SUMMARY` 的版本从 1 升至 2。公开详情字段包含 `viewCount`、`ageRating`、`expiresAt`、`watermark`、`showLicense`、`mlDisclosure`、`mlDisclosureCustom`、`customBanner`；摘要包含用于 sitemap 的 `updatedAt`。

`coverMediaId` 保留内部属性，公开形状为 `cover: { url, isVideo }`。需要媒体行时可按具有唯一索引 `media_url_unique` 的 URL 查询。旧 `listPublishedArticles`、`getPublishedArticleBySlug` 在调用方迁移后删除。

### 瞬息

`MOMENT` 和 `MOMENT_SUMMARY` 分别服务详情与列表；历史记录中两者字段相同，但独立演进。列表必须包含 `content`，因为时间流直接呈现正文。SQL 使用 `momentVisibility`，公开读取仅返回已发布内容。

- sitemap 使用 `list(MOMENT_SUMMARY, { limit })`，详情使用 `get(MOMENT, id)`。
- `listPublishedMomentsPage` 保留 offset 与 total 查询；探针 I、J 分别检查列表正文及与通用读取的可见性一致。
- 后台 `listAllMoments`、`getMomentById` 保留草稿读取。

附件 `moment_media` 未迁为通用集合。展示需要 `url`、`isVideo`、`alt`、`ageRating`、`id`；次序属于 `moment_media.sort_order`，解析后的数组可用位置表示，集合形式则须显式提供 `sortOrder`。归属须由连接集合键 `(momentId, mediaId)` 表达，不因展示需要而直接公开 `media_id`、`moment_id`。

### 评论

`toCommentShape()` 构造派生前的值，`project(COMMENT, …)` 执行投影与锁定规则。`createdAt` 使用 ISO 字符串；评论契约首次登记为 `version: 1`。

真实评论区读取仍由 `listArticleComments`、`listMomentComments`、`listWhisperThreads` 处理策略、悄悄话与树结构，通用 `list`、`get` 不替代业务查询。`comments.ts` 的 `.leftJoin(users, AVATAR_ON)` 是历史豁免；后续收敛需要批量头像服务，不属于已完成工作。

### 身份与用户

| 集合或字段 | 约束 |
| --- | --- |
| `identityProduct`、`identityClient`、`identityConsent`、`identityFederation` | 适配 `listProducts`、`listClients`、`listConsents`、`getFederation`，SQL 留在身份域 |
| `IdentityClientContract.hasSecret` | 只提供布尔判断；`clientSecretHash` 属于 `internal` |
| `IdentityFederationContract` | 仅 `id`、`label`、`issuer`、`clientId`，不包含解密后的 `clientSecret` |
| `USER`、`UserContract` | 原 `PublicUser` 的契约归属；`toPublicUser()` 经 `project(USER, …)` 输出 |
| 用户适配器 | 复用 `listUsersForAdmin`、`getUserById`；原始行可能含 `passwordHash`，投影必须剔除，探针 L 检查 |
| 用户集合读取 | 级别为 `editor`；公开页面仅投影已知用户，不提供公开用户枚举目录 |

## 6. 0.40 新增集合

以下集合随 0.40 新增，均登记在 `collections.ts`、取数在 `adapters.ts`（SQL 在各自领域服务），对外形状快照在 `src/lib/data/__snapshots__/`。集合版本从 1 起；形状变更时递增版本并更新本节。

公开字段显式列举，不从数据库整行推导；`page` 等详情集合的受保护正文规则与文章相同（取数、搜索、摘要、metadata 阶段隔离）。

### 页面（`pageSummary`、`page`，v4）

- 归属域 `site`，`readable: "public"`、`writable: "editor"`。前台公开地址是根下的整条路径（由 `(site)/[...path]` 兜底解析；slug 可含 `/` 形成父子路径），后台由 `pages.ts` 动作读写。
- `pageSummary`：`id`、`slug`、`title`、`subtitle`、`showTitle`、`showSubtitle`、`excerpt`、`template`（页面模板 id，例如 `system.default`；替换旧 `app` 字段）、`sortOrder`、`publishedAt`、`updatedAt`。不含正文；`status`、`content`、`contentFormat`、`formData`、`createdAt` 属于 `internal`。
- `page`：摘要字段 + `content`、`contentFormat`（`markdown` / `lexical`）、`formData`（模板声明的表单值，键为模板 YAML `forms` 的 `route`）、`seoTitle`、`seoDescription`、`createdAt`。正文按 `contentFormat` 解释，与文章同一条渲染管线。
- 版本从 v1 升至 v3：摘要与详情都新增 `subtitle`，详情新增 `formData`，`app` 改为 `template`。
- 版本从 v3 升至 v4：摘要与详情都新增 `showTitle`、`showSubtitle`，取值为前台是否显示页面标题与副标题的开关，默认显示；隐藏只影响前台渲染，文字仍保存在库中。
- 模板可用性由注册表判定；不可用时前台显示「该功能已关闭」提示页（200），读取侧仍返回模板 id。
- 取数只返回已发布页面（`getPublishedPage` / `listPublishedPages`）；草稿与未发布状态不出该层，草稿存在性不通过公开读取泄露。
- 排序：前台索引按 `sortOrder` 升序，后台列表按 `updatedAt` 倒序；游标不透明。

### The Monument（`monumentEntry`，v1）

- 归属域 `site`，`readable: "public"`、`writable: "editor"`。
- 字段：`id`、`title`、`message`、`kind`（`annual` / `single`：每年同月同日或单日）、`startsOn`、`endsOn`、`level`（`normal` / `zero`，`zero` 当天触发 0 级纪念日效果）、`enabled`、`sortOrder`、`updatedAt`。
- 公开读取只返回当天命中且启用的条目（站点时区与月日区间判断在取数层），消费方不再自行判断「今天是否生效」。

### 旅闻纪行（`travelRecord` v5、`travelRecordSummary` v3）

- 归属域 `site`，`readable: "public"`、`writable: "editor"`。公开根地址由设置 `apps.travel.publicPath` 决定（默认 `/travel`，可改为站内单段路径），详情地址为 `<根地址>/<id>`，旅迹表无 slug 列。
- 旅迹即票券：票务字段直接位于旅迹上（列表与详情都返回），`transportKind` 取 `train` / `flight` / `ship` / `driving` 或 `null`；`carrier`、`code`、`departure`、`arrival`、`departAt`、`arriveAt`、`gateway`、`logo`、`ticketBackground`、`departureCode`、`arrivalCode` 均为字符串或 `null`，其中 `departAt` / `arriveAt` 是 UTC ISO 字符串，`departureCode` / `arrivalCode` 是航班三字码（写入侧宽松：trim 后转大写、长度上限 8，不强制三位），`logo` / `ticketBackground` 是已解析的图片地址。`seat` 不再是契约字段。
- `travelRecordSummary`（v3）：`id`、`title`、`region`、`country`、`cover`、`tag`、`startedOn`、`endedOn`、`summary`、`sortOrder`、`updatedAt` + 上述票务字段。不含正文与绑定内容；`published`、`content` 属于 `internal`。
- `travelRecord`（v5）：列表摘要字段 + `content` + 每票绑定字段 + 绑定内容 `articles`、`essays`。绑定字段为 `boundArticleCategoryIds: string[]`、`boundEssayTopicIds: string[]`、`boundTags: string[] | null`（空数组表示未绑定，`boundTags` 为 `null` 表示未设置）；服务层按本旅迹的绑定字段过滤内容：文章命中任一绑定分类或任一 `boundTags` 关键词（大小写不敏感、完整词相等、与分类取并集），随笔只看 `boundEssayTopicIds`。绑定内容只含已发布条目，按 `publishedAt` 倒序、各最多 50 条；文章项形状为 `{ id, title, slug, href, summary, cover, publishedAt }`，随笔项为 `{ id, title, slug, href, summary, publishedAt }`（随笔无封面字段）；`href` 由服务层拼好（`/posts/<slug>`、`/essays/<slug>`），`summary` / `cover` / `publishedAt` 可空。全局绑定设置已移除，绑定关系不再来自设置。
- 见证（`travel_witnesses`）不再进入公开契约：`witnesses` 字段从详情移除，前台不再展示独立见闻；数据表保留用于兼容，后台见证动作暂保留但前台无调用方。
- 公开读取只取 `published = true` 的旅迹（服务层 where 钉着），按 `sortOrder` 升序；草稿与不存在在单条读取上同为 `null`。

### 浪漫绮绘（`romanceEntrySummary`、`romanceEntry`，v3）

- 归属域 `site`，`readable: "public"`、`writable: "editor"`。前台只有自定义根路径下的列表（默认 `/romance`，可由设置 `apps.romance.publicPath` 改成站内单段路径；详情是弹窗），不设独立详情路由；`published` 属于 `internal`，未发布条目只在控制台可见。
- `romanceEntrySummary`（列表卡片）：`id`、`kind`、`title`、`creator`、`year`、`cover`、`status`、`recommendation`、`progress`、`genres`、`platforms`、`videoSpecs`、`rating`、`externalUrl`、`sortOrder`、`updatedAt`。不含 `description` / `review`。
- `romanceEntry`（详情）：摘要字段 + `description`（短描述）与 `review`（长评）。
- `kind` 取 `movie` / `novel` / `anime` / `game`；`recommendation` 取 `recommend` / `neutral` / `negative` 或 `null`；`platforms` 是游戏平台键数组、`videoSpecs` 是影视规格键数组（均自由文本、不锁枚举，服务端去重，每列最多 8 个、单值 ≤32 字符）；`portraitCover` 是竖版封面地址（瀑布流卡片用，`cover` 仍是横版主封面）；`backdropUrl` / `backdropEnabled` 是详情背景图与开关；`seriesTotal` / `seriesWatched` 是总集数与已看集数；`production` 是制作方数组；`attributes` 是自由布尔键对象（例如 4K / HDR / 杜比标记）；`status` 是自由文本（「看过」「在读」「想玩」随类型变化，≤40），不是枚举；`rating` 为 1–10 的整数，`null` 表示未评分；`progress` 是进度文本（≤40）；`genres` 是题材标签数组；`year` 是整数年份。
- `status` 是自由文本，不锁枚举（写入不做限制）。前端推荐选项由 `lib/settings/romance-status.ts` 提供：`ROMANCE_STATUS_OPTIONS` 与按类型的 `ROMANCE_STATUS_OPTIONS_BY_KIND`（键 `watching` / `planned` / `completed` / `cleared` / `dropped` / `backlog`，标签随类型显示「观看中 / 阅读中 / 游玩中」等）。
- 数据 App：`exportRomanceData` 按 betaDevuki media-log 结构导出（对象键=标题，字段映射：`img` 对应 `portraitCover`，`bg.url` / `bg.isOn` 对应 `backdropUrl` / `backdropEnabled`，`allSeries` / `watched` 对应 `seriesTotal` / `seriesWatched`，`years` 对应 `year`，`aniTag` 对应 `genres`，`Des` 对应 `description`，`Attribute` 对应 `attributes`，`url` 对应 `externalUrl`）；`importRomanceData` 反向导入，默认未发布，逐条错误带序号。动作层限制载荷 2MB 与 2000 条。
- 页面设计（`apps.romance.design*` 八键：`title` / `subtitle` / `eyebrow` / `copyMovies` / `copyBooks` / `copyAnime` / `copyGames` / `theme`）属于设置项，不进入契约集合，也不在设置页渲染；读写由动作层 `fetchRomanceDesign` / `saveRomanceDesign` 完成。旅闻的 13 个 hero 键同理，只供 `/dashboard/travel/design` 使用。
- 公开读取只返回已发布且设置 `apps.romance.categories` 启用的类型，可再按类型、状态、题材、`platforms` / `videoSpecs` 包含关系过滤，按 `sortOrder` 升序、`id` 升序游标分页；关闭 App 或类型全不选时公开列表与详情为空。无 `publishedAt` 列，最近更新时间看 `updatedAt`。

### 音乐舱（`musicTrack`，v1，预备）

- 归属域 `site`，`readable: "public"`、`writable: "editor"`。
- 字段：`id`、`title`、`artist`、`album`、`audioUrl`、`cover`、`lyrics`、`durationSeconds`、`sortOrder`、`enabled`、`updatedAt`。公开读取只返回启用中的曲目（SQL 过滤），禁用曲目留在后台。
- `lyrics` 为公开文本；列 `notNull default ''`，空串表示无歌词。集合版本 `version: 2`（v1 无歌词字段），写入由 `createMusicTrack` / `updateMusicTrack` 的 `with` 接受，单条上限 100000 字符。
- 动作面已实现（见[接口目录](api/catalog.md)「现行」）；前台播放器接线在第二阶段，后台 App 菜单启用后才允许对外呈现。

### 推流优化不入契约

`traffic_events` 是 append-only 的内部统计表（`kind`、`path`、`referrer_host`、`occurred_at`），只服务控制台聚合（入站、阅读、热门页面、来源根域名），不登记为公开集合：该表无对外消费方，且行级数据（具体访问路径与时间）无公开价值。聚合读取由 `services/traffic.ts` 提供，控制台经动作层读取。

### 文章专栏

专栏公开详情按连接表排序，专栏与文章均须已发布。服务端读取为专栏页面提供显式字段投影。正文由现有文章入口读取，专栏接口只返回标题、地址、摘要和发布时间。专栏接口与分页见[文章专栏接口](articles/columns-api.md)。

### App API v1

`src/lib/data/api-v1.ts` 显式登记 App 可读集合，执行行级限制后复用集合投影与脱敏回调。受保护的文章与私密随笔从查询阶段排除。用户资料读取通过用户领域服务选取已授权用户的契约字段。App 注册、管理器配对、模板原文和防重放状态属于内部数据，无集合读入口。

## 7. 明确排除的集合

- `identity_links`、`identity_totp_credentials`、`identity_recovery_codes`、`identity_webauthn_credentials` 按 `user_id` 用于绑定或第二因素流程，不提供全量列出接口。
- `keyring_entries` 不开放通用密钥材料读取路径。
- `site_settings` 为 `key` 对应 `jsonb value`，各键形状、秘密属性及公开策略由 `SETTINGS`、`SECRET_CONTROLS` 管理。不得为套用静态 `fields` 引入设置域依赖或第二份描述符；如需公开接口，应在设置域从注册表派生。

排除原因登记在 `scripts/check-data.ts` 的 `NOT_PLANNED`。检查输出分别列出未接入与明确排除的表，不能把未知进度隐藏为已覆盖。

## 8. 决策与迁移记录

| 日期或阶段 | 结果 |
| --- | --- |
| 2026-09-12 需求 | 数据库结构变更不得过度影响外部接口；消费者包含本站模块 |
| A，`fcc6ff5` | 建立契约、集中投影及 `check:data` |
| B | 文章列表、详情及 sitemap 接入，后扩为版本 2 |
| 2026-09-13，C | 瞬息、评论、身份中心、用户接入；设置明确不迁入普通集合 |
| 0.40 | 页面（`pageSummary` / `page` v1）、The Monument（`monumentEntry` v1）、音乐舱（`musicTrack` v2，含 `lyrics`）、旅闻纪行（`travelRecord` v5、`travelRecordSummary` v3）、浪漫绮绘（`romanceEntrySummary` / `romanceEntry` v3）接入 |
| 2026-10-29 | 页面契约 v3：新增副标题、模板标识与表单值；slug 支持父子路径 |
| 2026-11-05 | 页面契约 v4：新增标题与副标题显示开关（`showTitle`、`showSubtitle`） |

改造前调查记录为 33 张表、约 521 处直接数据库调用、62 个文件、17 个客户端组件直接导入 schema 类型。以上为历史基线，不代表当前统计。原评论方案缺少条件值派生，后由 `redact` 决策解决；现行规则见第 3 节。
