# 云集成与位置服务

本文记录云集成 App、位置服务网关、相关设置键与外部服务边界。界面依据见 [UI 设计规范](design-spec.md)，文案依据见 [文案规范](copy-style.md)。

## 入口

| 入口 | 地址 | 说明 |
| --- | --- | --- |
| 主侧边栏 | `/dashboard/cloud` | 云集成入口，位于浪漫绮绘之后；由 `apps.cloud.enabled` 控制显隐 |
| 功能管理 | `/dashboard/cloud` | 复用设置系统的分块表单，保存气象、地图、影视三类配置 |
| 关于 | `/dashboard/cloud/about` | 通用关于组件，只呈现图标、名称、版本与版权 |
| 位置服务 | `/dashboard/settings/security/location` | 「隐私与安全性」分组首项；未启用时盖蒙版并给出启用提示 |
| 云集成设置 | `/dashboard/settings/apps/cloud` | 同一批设置项的注册表页面 |

Live Text 调整：侧边栏落地页改为「一言」列表页（`/dashboard/live-text/texts`），原概览地址重定向到该页。

## App 标识

App 标识取 `lib/apps.ts` 的键名，显示名可改，标识稳定。请求来源通过请求头传递：

| 项 | 值 |
| --- | --- |
| 请求头 | `x-icerya-app-id` |
| 云集成标识 | `cloud` |
| 构造头 | `appOriginHeaders(appId)`（`lib/cloud/app-id.ts`） |
| 服务端校验 | `readAppOriginId(headers)`，缺失或未知返回 `null` |

云集成发出的天气、地图与影视请求均带该头；位置网关到本站地图端点同样携带。

## 设置键

全部键登记在 `lib/settings/registry.ts`，键名常量位于 `lib/cloud/settings.ts` 与 `lib/location/settings.ts`。

| 键 | 类型 | 默认值 | 暴露域 | 用途 |
| --- | --- | --- | --- | --- |
| `apps.cloud.enabled` | 布尔 | 否 | public | 云集成入口显隐 |
| `apps.cloud.searchApp` | 布尔 | 是 | public | 云集成作为搜索结果 |
| `apps.cloud.searchContent` | 布尔 | 是 | public | 云集成内容参与搜索 |
| `apps.cloud.order` | 有序列表 | 气象、地图、影视 | protected | 三类集成的呈现顺序 |
| `apps.cloud.weather.enabled` | 布尔 | 否 | public | 启用集成气象 |
| `apps.cloud.weather.provider` | 选择 | 和风天气 | protected | 气象服务提供方 |
| `apps.cloud.weather.apiHost` | 文本 | 空 | protected | 控制台分配的 API Host，每个账号唯一 |
| `apps.cloud.weather.developerId` | 文本 | 空 | protected | JWT 的 iss（开发者 ID） |
| `apps.cloud.weather.projectId` | 文本 | 空 | protected | JWT 的 sub（项目 ID） |
| `apps.cloud.weather.credentialId` | 文本 | 空 | protected | JWT 的 kid（凭据 ID） |
| `apps.cloud.weather.privateKey` | 密钥 | 空 | protected | Ed25519 私钥，只写；服务端签短时 JWT |
| `apps.cloud.weather.location` | 文本 | 北京 LocationID | public | 默认城市编号 |
| `apps.cloud.weather.locationName` | 文本 | 北京 | public | 天气组件显示的城市名 |
| `apps.cloud.map.enabled` | 布尔 | 否 | public | 启用集成地图 |
| `apps.cloud.map.provider` | 选择 | OpenMap | protected | 地图服务提供方，接口主机随选择自动切换 |
| `apps.cloud.map.apiKey` | 密钥 | 空 | protected | 高德密钥；仅选择高德时需要 |
| `apps.cloud.media.enabled` | 布尔 | 否 | public | 启用集成影视 |
| `apps.cloud.media.apiKey` | 密钥 | 空 | protected | TMDB 密钥 |
| `security.location.enabled` | 布尔 | 否 | protected | 启用集成定位 |
| `security.location.grants` | 自定义 JSON | 空数组 | protected | 授权记录，不参与种子写入 |

影视资料的返回语言不再单独设置：跟随站点声明语言（`site.language`，与 `<html lang>` 同源），服务层取 `getSiteConfig().language`。原 `apps.cloud.media.language` 键已从注册表移除，已有数据行由迁移 `0080` 删除。

## 位置网关

模块：`lib/location/gateway.ts`。浏览器定位与地图数据只允许经该模块发出，组件不直接调用 `navigator.geolocation`，也不自行拼装地图请求。

| 接口 | 返回 | 说明 |
| --- | --- | --- |
| `configureLocationGateway({ grants, prompt, persist })` | void | 由 Provider 注入授权记录、权限弹窗与持久化通道 |
| `requestLocationPermission(request)` | `"always" \| "denied"` | 已有始终允许时直接返回；拒绝会记录，后续请求可再次询问 |
| `requestCurrentPosition(appId, options?)` | 坐标 | 唯一允许调用浏览器定位的入口；按拒绝、超时、不可用分类 |
| `requestMapData(appId, query)` | 地点列表 | POST 到 `/api/location/map`，请求头携带来源 App ID |
| `locationPermissionFor(appId, capability)` | 三态 | 已始终允许、已拒绝、尚未询问 |
| `subscribeLocationGateway(listener)` | 退订函数 | 授权记录变化通知 |

Provider：`components/location/location-gateway-provider.tsx`，在页面树中挂载一次。未挂载时网关按拒绝处理，属于失败关闭。权限模态窗复用全站 `ModalProvider`，通用组件位于 `components/feedback/permission-modal.tsx`，两个按钮为「始终允许」与「拒绝」。

授权持久化：记录写入设置键 `security.location.grants`，不新增数据表，无需迁移。服务端读取与写入在 `lib/services/location.ts`，写入口为 `lib/actions/cloud.ts` 的 `saveLocationGrant`、`deleteLocationGrant`、`setLocationIntegrationEnabled`、`fetchLocationGrants`。

## 外部服务

服务端客户端位于 `lib/services/cloud/`，统一走 `http.ts`：超时八秒、目标地址只接受 http(s)、拒绝凭据段与回环/私网主机、重定向判失败、响应限制体积并校验 JSON。

| 服务 | 模块 | 端点 | 失败分类 |
| --- | --- | --- | --- |
| 和风天气 | `weather.ts` | API Host 下的 `/v7/weather/now`、`/v7/weather/3d` | 未启用、未配置、配置无效、上游拒绝、超时、形状损坏 |
| OpenMap | `map.ts` | `https://nominatim.openstreetmap.org` 的 `/search`、`/reverse` | 同上，另含请求参数无效 |
| 高德地图 | `map.ts` | `https://restapi.amap.com` 的 `/v3/geocode/geo`、`/v3/geocode/regeo`、`/v3/place/text` | 同上 |
| TMDB | `media.ts` | `https://api.themoviedb.org/3` 的 `/search/multi`、`/search/movie`、`/movie/{id}` | 同上 |

接口主机不再由站主填写：地图与 TMDB 的主机由服务选择自动决定，和风天气使用控制台分配的 API Host（每个账号唯一，无法推导）。和风天气已停止发放 API KEY，改用 Ed25519 JWT 认证；服务端用配置的私钥按请求签发 15 分钟令牌，`Authorization: Bearer` 发出，私钥与令牌不进入返回值、页面数据与日志。

天气读取对外函数：`getWeatherSnapshot()`（`lib/services/cloud/weather.ts`），返回 `WeatherResult`；形状定义在 `lib/cloud/weather.ts`，含实时读数与三日预报。

外部端点：`GET /api/cloud/weather`、`GET /api/cloud/media`、`POST /api/location/map`，均要求后台会话；地图端点额外要求来源 App 标识。

## 验证与边界

- 静态检查：`pnpm exec tsc --noEmit`、`pnpm exec eslint`、`pnpm check:settings`、`pnpm check:api`、`pnpm check:routes`。
- 联网验收：和风天气、高德地图与 TMDB 需真实密钥，未在开发环境执行；错误分类与响应形状校验由代码路径保证，未做真实第三方验收。
- 浏览器交互（权限模态窗、未启用蒙版、禁用后撤销）未在本文档声明的范围内自动验收，由交付流程统一执行。
- 前台搜索接入未实现：`searchApp` 与 `searchContent` 仅登记，暂不产生搜索结果。

## 界面状态与复用组件

设计依据：未收到集中设计稿，复用后台设置页与 App 外壳的既有模式。功能管理复用 `SettingsSectionForm`、`Card`、`SortableListField`、`SecretField`、`Switch`；关于页复用 `Card`；位置服务页复用 `Card`、`Switch`、`Button`、全站 `ModalProvider` 与权限模态窗；导航复用 `AppFrame`、`AppNav`。

| 状态 | 表现 |
| --- | --- |
| 集成定位未启用 | 内容盖蒙版且不可交互，蒙版内提供启用入口，挂载时另有一次模态提示 |
| 授权记录为空 | 说明尚无授权记录，不给创建入口 |
| 首次申请权限 | 权限模态窗，两个按钮为始终允许与拒绝 |
| 拒绝后再次申请 | 重新询问，不因旧拒绝直接失败 |
| 保存失败 | Toast 显示服务端消息，表单保留输入 |
| 外部服务未启用或未配置 | 返回明确错误码，页面显示对应提示，不显示为成功 |
| 窄屏 | 表单与卡片单列排列，导航收为可横向滚动的条（沿用 App 外壳规则） |
