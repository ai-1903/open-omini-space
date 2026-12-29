# @omini/app-sdk

Omini light 层 App 的开发者工具包，包含 `manifest.json` 与桥接协议的类型定义，以及零依赖的浏览器桥接客户端。本包不引入任何运行时依赖，类型与实现均为纯 TypeScript。

## 目录

- `src/types.ts`：清单、API v1 响应与桥接协议类型。
- `src/bridge-client.ts`：`createOminiBridgeClient`，供嵌入 iframe 的 App 页面与宿主通信。
- `examples/hello-app/`：可直接参考的最小示例 App。

## 编写一个 light 层 App

light 层 App 的前端代码打包为静态产物，由宿主在独立源（`*.apps.<domain>`）托管。技术栈不限，以下任一方式均可：

1. 用 TypeScript、React、Vue 或任意前端框架编写页面，构建工具（如 Vite、esbuild）将产物输出到 `dist/`。
2. 或用纯 HTML、CSS、JavaScript 直接编写到 `dist/`，示例见 `examples/hello-app/dist/`。
3. 将 `manifest.json`、`templates/*.yaml`、`dist/` 打包为 `.omniapp` 归档（标准 `.tar.gz`），布局如下：

```text
my-app.omniapp  (.tar.gz)
├── manifest.json
├── dist/
│   ├── dashboard/index.html      # 后台入口页
│   └── pages/hello.html          # 页面模板入口页
└── templates/
    └── hello.yaml                # 可选的页面模板声明
```

`ui.dashboardEntry.path` 与 `ui.pageTemplates[].entryPath` 都是相对 `dist/` 的路径，不能包含 `..` 或查询协议。

## manifest.json 字段

`schema` 固定为 `omini.app-manifest/v1`。未知的新增字段在解析时会被忽略，便于向前兼容。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schema` | 是 | 固定 `omini.app-manifest/v1`。 |
| `id` | 是 | 小写点分标识，至少三段，如 `dev.example.hello`，最长 64 字符。 |
| `name` | 是 | 展示名称，最长 120 字符。 |
| `version` | 是 | 版本号，如 `1.0.0`。 |
| `build` | 否 | 正整数构建号，上限 1,000,000,000。 |
| `author` | 否 | 作者或团队名称，最长 120 字符。 |
| `platform` | 否 | 目标平台：`x86-64`、`arm` 或 `unified`。 |
| `homepage` | 否 | `http://` 或 `https://` 页面地址，最长 512 字符。 |
| `license` | 否 | 许可证标识，如 `MIT`，最长 80 字符。 |
| `apiVersion` | 是 | 固定 `v1`。 |
| `coreVersionRange` | 是 | 兼容的宿主版本范围，如 `>=0.60.0 <1.0.0`。 |
| `runtimeTier` | 是 | 当前固定为 `light`。 |
| `trustTier` | 是 | 包声明的信任等级：`store`、`developer`、`trust-domain` 或 `sideload`；最终等级以管理器验签结果为准。 |
| `description` | 否 | 简介，最长 500 字符。 |
| `permissions.coreScopes` | 是 | 请求的数据读取范围，最多 32 项。 |
| `permissions.userScopes` | 是 | 请求的用户授权范围，最多 32 项。 |
| `ui.dashboardEntry` | 否 | 后台入口：`label`、可选 `icon`（字母数字与连字符）、`path`。 |
| `ui.publicNamespace` | 否 | 公开命名空间，格式 `/apps/<name>`。 |
| `ui.pageTemplates` | 否 | 页面模板列表，每项含 `id`、`file`（以 `templates/` 开头）、`entryPath`，最多 25 项。 |
| `ipc.exports` | 是 | 对外暴露的能力列表，无内容时写空数组。 |
| `ipc.imports` | 是 | 依赖的其他 App 能力列表，无内容时写空数组。 |
| `extra` | 否 | 开发者自定义扩展区，对象类型，管理器不解析也不校验内部键值。 |

## 页面模板 YAML

模板使用 `icerya.page-template/v1`。light 层模板只能声明一个 `app-iframe` 块，且 `appId`、`entryPath` 必须与清单对应：

```yaml
schema: icerya.page-template/v1
id: dev.example.hello.page
label: Hello 示例页面
owner: dev.example.hello
version: 1
body: HIDE
chrome:
  siteChrome: true
  width: content
  toc: false
blocks:
  - type: app-iframe
    appId: dev.example.hello
    entryPath: /pages/hello.html
    height: 480
    autoResize: true
```

`id` 必须以 `<App id>.` 开头，`owner` 必须等于 App id。`chrome.width` 取 `content`、`article` 或 `wide`。

## 使用桥接客户端

后台入口页运行在跨源 iframe 内。页面加载后调用 `sendReady()` 向宿主声明就绪，宿主随即发送 `host:init`，携带主题、语言与上下文。客户端会校验每条入站消息的 `event.origin === hostOrigin` 且 `event.source === window.parent`。

```ts
import { createOminiBridgeClient } from "@omini/app-sdk";

const bridge = createOminiBridgeClient({
  hostOrigin: "https://your-site.example", // 必须是 https:// 源，本机开发可为 http://localhost:<port>
});

bridge.onInit((init) => {
  // init.theme: "light" | "dark"，init.locale，init.context.appId
  document.documentElement.dataset.theme = init.theme ?? "light";
  void bridge.resize(document.body.scrollHeight);
});

bridge.sendReady();

await bridge.toast("success", "已保存。");
await bridge.navigate("/dashboard/apps/dev.example.hello/records");
const grant = await bridge.getUserToken(); // { token, expiresIn }，需用户确认
const response = await bridge.apiRequest({
  path: "/api/v1/meta",
  timestamp: String(Math.floor(Date.now() / 1000)),
  nonce: "<32-128 位十六进制随机数>",
  signature: "<86 位 base64url 签名>",
});
```

方法与载荷约束：

| 方法 | 说明 |
| --- | --- |
| `onInit(handler)` | 注册初始化回调；若宿主通知已到达则立即补发。 |
| `sendReady()` | 发送 `app:ready` 事件。 |
| `resize(height)` | `height` 为 80 到 4000 的整数，仅模板开启 `autoResize` 时生效。 |
| `toast(level, message)` | `level` 取 `info`、`success`、`warning`、`error`；`message` 为 1 到 180 字符；宿主限制每秒一次。 |
| `navigate(path)` | 仅接受当前 App 后台下的站内路径。 |
| `getUserToken()` | 请宿主要求用户确认后签发委托令牌。 |
| `apiRequest(input)` | 经宿主转发只读 API v1 请求，返回 `ApiV1Response<T>`；`input` 需包含 `path`、`timestamp`、`nonce`、`signature`，可选 `token`。 |
| `dispose()` | 移除消息监听并拒绝所有未完成请求。 |

`hostOrigin` 不允许为空或 `"*"`，也不允许带路径，否则创建客户端时抛出 `OminiBridgeError`。请求默认 10 秒超时，可通过 `timeoutMs` 调整。

## 示例

`examples/hello-app/` 是完整的最小示例：

- `manifest.json`：声明后台入口与一个页面模板；
- `templates/hello.yaml`：对应的 `app-iframe` 模板；
- `dist/dashboard/index.html`：发送 `app:ready` 并渲染宿主下发的主题与语言；
- `dist/pages/hello.html`：页面模板槽位中的静态页面。

示例页面不依赖构建工具，直接以内联脚本演示协议。正式项目建议引入本包的 `createOminiBridgeClient`，不要在业务代码中自行拼接消息。
