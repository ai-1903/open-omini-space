import { readFileSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";

/**
 * 读一份 package.json 的版本号。
 *
 * 在**构建期**求值一次，结果由 Next 内联进产物 —— 这是必要的，因为生产镜像是
 * `output: "standalone"` 的产物，里面只有一个被裁剪过的 `node_modules`，运行时的
 * 进程看不到完整的依赖树，`require("next/package.json")` 未必还在。
 *
 * 读不到就返回 "unknown" 而不是抛错：一个显示「未知」的信息面板，比一个因为读不到
 * 版本号而无法构建的站点好得多。
 */
function readVersion(...segments: string[]): string {
  try {
    const manifest = path.join(process.cwd(), ...segments, "package.json");
    const parsed = JSON.parse(readFileSync(manifest, "utf8")) as {
      version?: string;
    };
    return parsed.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * 内部版本 ID —— **只在正式构建时读**。
 *
 * ⚠️ 它放在**仓库根目录的 `build.json`** 里，而不是某个环境变量里：
 * 站主要「我说了算」，那就得是一个**看得见、能复核、进版本库**的东西 ——
 * 一个躺在某台机器 `~/.zshenv` 里的变量，事后没人说得清这个产物是哪一次构建。
 *
 * ⚠️ **开发服务器不注入它**（注入空串）：那个号码是给运维认「这是第几次正式
 * 构建」的，而开发服务器根本不是一次构建。把它也填上，等于让一个没有意义的值
 * 看起来有意义。
 *
 * 读不到就返回空串而不是抛错 —— 与 `readVersion` 同一条判断：
 * 一个显示「未知」的信息面板，比一个因为读不到构建号而无法构建的站点好得多。
 */
function readInternalBuildId(): string {
  try {
    const manifest = path.join(process.cwd(), "build.json");
    const parsed = JSON.parse(readFileSync(manifest, "utf8")) as {
      internalBuildId?: number | string;
    };

    if (parsed.internalBuildId === undefined) return "";

    return String(parsed.internalBuildId);
  } catch {
    return "";
  }
}

/** 依赖包的版本号，从 node_modules 里读。 */
const packageVersion = (name: string) => readVersion("node_modules", name);

/** 根 `package.json`，进程启动时读一次。读不到就是空对象。 */
const rootManifest = (() => {
  try {
    return JSON.parse(
      readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
    ) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
  } catch {
    return {};
  }
})();

/**
 * YAML 的**普通标量**可以原样写的形状。
 *
 * 需要它是因为 `@base-ui/react`：YAML 里 `@` 是一个保留指示符，**不能**出现在标量的
 * 开头，所以那类名字必须带引号，否则整份文档语法不合法。
 */
const PLAIN_YAML_KEY = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

function yamlKey(name: string): string {
  return PLAIN_YAML_KEY.test(name) ? name : JSON.stringify(name);
}

/**
 * 一份依赖清单 → YAML 文本。
 *
 * ── 为什么是 YAML，以及为什么值用 `JSON.stringify` ──────────────────────
 * 这份文本是给站主看的（后台「自定义配置项」里的一项只读值），YAML 比一行 JSON 好读。
 *
 * 而**值的写法**直接用 `JSON.stringify`：JSON 的双引号标量是 YAML 双引号标量的子集，
 * 转义规则完全一致。手写一套 YAML 转义是这里最容易出错的地方 —— 一个含引号或反斜杠
 * 的版本范围就能让整份文档解析不了，而 `JSON.stringify` 不可能写错。
 *
 * 排序是必要的：键序在 JSON 里不属于内容，但在这里它就是看到的东西，而 `package.json`
 * 的书写顺序每次 `pnpm add` 都可能变。
 */
function toYaml(entries: Record<string, string>): string {
  return Object.entries(entries)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, range]) => `${yamlKey(name)}: ${JSON.stringify(range)}`)
    .join("\n");
}

const nextConfig: NextConfig = {
  experimental: {
    /*
      Server Action 的请求体上限。
      
      ── 为什么必须显式设置 ──────────────────────────────────────────────────
      Next 的默认值是 **1 MB**，而评论配图的上传走的就是 Server Action。于是任何超过
      1 MB 的图片都会在**进入我们的代码之前**被框架拒掉 —— 服务层那一整套「大小上限 +
      文件头校验」看起来都对，却永远走不到，而站主会以为是自己设的上限没生效。

      ── 这个值必须 ≥ 设置里能配的最大值 ─────────────────────────────────────
      「评论 → 媒体上传」允许站主把上限设到 50 MB（`MAX_COMMENT_IMAGE_MAX_SIZE`，以 KB
      计是 51200）。**这里比它小的话，站主能配出一个服务端永远不接受的上限** —— 而那
      正好是这个项目最不想留下的那种「看起来配上了、实际没生效」的状态。52 MB 是 50 MB
      再加上 multipart 的头部开销。

      放大它确实放宽了「任何人都能往这个端点灌一个几十 MB 的请求」这条线。这是必要的
      代价：要允许上传 50 MB 的图片，传输层就得允许 50 MB 的请求体。真正拦住滥用的是
      鉴权（上传要求登录）与文件头校验，不是这个数字。
    */
    serverActions: { bodySizeLimit: "52mb" },

    /*
      ⚠️ **这一行是为了让「锁定时前台返回真 401」能成立。**

      蝴蝶锁的高级保护下，重启之后服务端手上没有能打开数据的钥匙 —— 前台必须
      **停止服务**，而不是渲染出一堆读不出设置的空页面。

      Next 的页面与布局**没有办法自己设置状态码**（渲染就是渲染），但它给了一个
      专门的出口：`unauthorized()`（`next/navigation`）会中断渲染，交给
      `app/unauthorized.tsx` 来画，**并带上 401**。这正是我们要表达的那件事。

      ⚠️ 它归 `experimental` 管，默认关着；关着的时候 `unauthorized()` 不是 401
      而是一个 500。所以这个开关**不是可选项**，是那段代码的前提。

      （对比一下另一条路：维护模式用的是「渲染一页 200 的维护屏」。那是它自己的
      选择 —— 维护是「暂时不提供」，而锁定是「这台机器现在读不出数据」，
      后者对爬虫与监控来说必须是个错误。）
    */
    authInterrupts: true,

    /*
      客户端路由缓存的复用窗口。

      默认值是 dynamic: 0，含义是动态路由的 RSC 载荷一取到就不再复用，于是每次导航
      都要回服务端重新渲染一遍。而控制台每个路由都是动态的（布局里有 await connection()），
      实测单次渲染约 39 毫秒 CPU，单核封顶约 39 请求每秒 —— 来回点侧边栏很快就能把
      队列排满。

      放宽之后，窗口内再次进入同一路由直接复用浏览器里已有的一份，不发请求、不重渲染。
      写入依然即时生效：Server Action 里的 revalidatePath 会清掉对应的一段，所以
      「保存完再回来看」看到的是新值，不是缓存的旧值。

      调大更省也更旧，调小反之。该数字是两端唯一的旋钮。
    */
    staleTimes: { dynamic: 60, static: 300 },
  },

  /*
    注入给「关于此服务器」与「软件更新」两页的只读信息。

    `env` 会在构建时把这些值原地替换进代码，所以它们是**常量**而不是运行时读取 ——
    这正是想要的：构建时间本就该定格在构建那一刻，重启进程不该让它变。

    注意开发模式下这个文件每次启动才求值一次，所以 `BUILD_TIME` 显示的是开发服务器
    启动的时间。界面上标注为「构建时间」，在生产构建里是准确的。
  */
  env: {
    APP_VERSION: readVersion(),

    /*
      ⚠️ **只有正式构建才有值。** `NODE_ENV` 在 `next build` 时是 production、
      在 `next dev` 时是 development —— 所以开发服务器拿到的是空串，
      而界面那边据此决定显不显示这一项。
    */
    APP_BUILD_ID:
      process.env.NODE_ENV === "production" ? readInternalBuildId() : "",
    /*
      发行通道 —— `insider` 内部测试版，其余一律按 `stable` 正式版算。

      此处刻意不判合法性、也不给默认值：认不出的值该落成什么，是
      `lib/channel.ts` 的决定（一律退回 `stable`），不是配置文件的。
      配置文件只负责把宿主环境里的字符串传下去，语义只有一处。

      不要照 `APP_BUILD_ID` 的做法按 `NODE_ENV` 判。该项判的是
      「本次是不是正式构建」（开发服务器不报构建号）；通道判的是「产物是
      给谁用的」，与开发/正式无关 —— 开发服务器一样可以是内测通道。
    */
    APP_CHANNEL: process.env.APP_CHANNEL ?? "",
    /*
      AI 模块开关，构建期常量。

      开发服务器与内测通道默认携带，正式构建默认不携带；`AI_MODULE` 环境变量
      可显式覆盖两侧（"1" 携带，"0" 关闭）。正式版排除 AI 模块靠的是正式构建
      注入空串，部署之后改环境变量打不开。

      空串按未指定处理，而不是按关闭处理：Dockerfile 的 builder 层在未传构建
      参数时会把该变量置为空串，若空串即关闭，内测构建会因漏传参数而丢掉 AI 模块。

      与 `APP_BUILD_ID` 的判据不同：本项按通道决定携带与否，不看单个 NODE_ENV。
      内测构建在 production 下同样携带。
    */
    AI_MODULE: "0",
    /*
      Space 上该「用 iCerya ID 激活本站」的入口地址。

       其必须在客户端可读：`window.open` 要在点击的同一个同步栈里打开一个窗口，
      而当时尚未取得票据（票据要等一次网络往返），因此「不带票据的入口地址」只能
      是 bundle 里的一个字面量。注入通道与 `NEXT_PUBLIC_` 前缀无关，`"use client"`
      组件同样读得到（理由同 `APP_CHANNEL`，见 `lib/channel.ts` 文件头）。

       此处不许放任何密钥 —— 注入的值会原样进浏览器的 JS bundle。一个入口地址不是
      密钥；票据是运行时才拿到、且只拼在窗口地址上。

      留空时由 `lib/activation/identity.ts` 落到默认值：语义（默认值是什么）只有一处，
      配置文件只负责把宿主环境里的字符串传下去。
    */
    SPACE_ACTIVATION_ENTRY: process.env.SPACE_ACTIVATION_ENTRY ?? "",
    NEXT_VERSION: packageVersion("next"),
    REACT_VERSION: packageVersion("react"),
    BUILD_TIME: new Date().toISOString(),

    /*
      依赖清单，序列化成 YAML 之后再注入。

      注入的是**序列化好的文本**而不是 `JSON.stringify` 过的对象：不然读的那一端要么
      自己解析 JSON（那就得再决定用哪种排版显示），要么把一整行 JSON 原样印出来。

      两个字段分开传而不是合成一份带 `dependencies:` / `devDependencies:` 两级缩进的
      YAML：它们在后台是**两项**、各带自己的值类型与说明，而不是一份文档里的两节。

      这一项是「告知」性质 —— 后台只读，站主要改依赖得去动 `package.json`。
    */
    /*
      开发登录入口（欢迎页的本机开发登录与 `devDearAiLogin`）。

      构建期常量，不是运行期开关。`next build` 时注入空串，`next dev` 时注入 "1"；
      取值在构建时被原地替换成字面量，正式产物里存下的是空串，部署时改环境变量
      （含 `NODE_ENV`）都打不开该入口。与 `APP_CHANNEL` 同一条判断：某条路径在不在
      产物里，由构建决定。

      不直接读 `process.env.NODE_ENV`：取值要依赖框架在编译期折叠环境变量，而
      「正式版不可用」的保证不该建立在框架行为上。
    */
    DEAR_AI_DEV_LOGIN: process.env.NODE_ENV === "production" ? "" : "1",

    DEPENDENCIES_YAML: toYaml(rootManifest.dependencies ?? {}),
    DEV_DEPENDENCIES_YAML: toYaml(rootManifest.devDependencies ?? {}),
  },

  // Emits a self-contained server plus a trimmed node_modules, which the
  // Dockerfile's `runner` stage copies directly. See Dockerfile for details.
  output: "standalone",

  // Fail the build on a type error rather than shipping it to production.
  typescript: { ignoreBuildErrors: false },

  // Base UI ships ESM-only packages; let Next transpile them for the
  // server runtime instead of choking on the export syntax.
  transpilePackages: ["@base-ui/react"],



  /*
    ⚠️ **`qrcode.react` 必须被追踪进 standalone 产物。**

    2026-09-12 撞到：开发栈与正式栈都报
    `Module not found: Can't resolve 'qrcode.react'`。

    ── 它为什么漏了 ────────────────────────────────────────────────────────
    用它的 `components/account/security-panel.tsx` 是 `"use client"`：
    它的代码**被打进了客户端 bundle**（查过，`.next/static/chunks` 里有），
    所以构建本身不报错。但那个组件**在服务端也要被渲染一次**（SSR）——
    服务端那一侧要真的 `require` 它，而 `output: "standalone"` 的产物里
    只有**被追踪到**的那些包（这个镜像里顶层一共 4 个）。
    于是：构建过、客户端也对、**只有服务端运行时找不到**。

    ⚠️ 它属于 `co-work.md` 坑 31 那一族（「宿主全绿、容器里 Module not found」），
    但**成因不同**：那条是容器里的匿名卷旧了，这条是**产物里根本没打进去**。
    两者的症状一模一样，别混。

    📌 判据：**加了新依赖之后，不能只在宿主上 `pnpm install` 就算完** ——
    开发栈要 `docker compose up -d --renew-anon-volumes app`（坑 31），
    而**正式产物要额外确认它进了 standalone**。
  */
  outputFileTracingIncludes: {
    "/**": ["./node_modules/qrcode.react/**"],
    "/oobe": ["./LICENSE"],
    "/dashboard/settings/general/legal/*": ["./LICENSE"],
  },

  /*
    ══════════════════════════════════════════════════════════════════════════
      构建机上的东西不要被打进产物：运行时数据，以及密钥
    ══════════════════════════════════════════════════════════════════════════

    Next 的文件追踪**看得懂字面量路径**，而这个项目里有两处正是字面量：

      lib/services/storage.ts   path.join(process.cwd(), "storage", "uploads")
      lib/env-file.ts           join(process.cwd(), ".env")

    于是它会在构建机上把这两样都收进 `.next/standalone/`。实测出来的后果：

      standalone/storage/uploads/  构建机上那个相册（27 MB 的图片）
      standalone/.env              库口令、SYSTEM_KEY —— 全站主密钥

    ⚠️ **后者是要命的那一个。** 发布包里带上 `.env`，等于把库口令与全站主密钥
    发给每一台装了这个更新的机器；而 `SYSTEM_KEY` 一泄漏，那边用加密存着的东西
    就都能解开。

    而且它**只在某些机器上发生**：Docker 那条路上有 `.dockerignore` 挡着（`storage`
    与 `.env*` 都不在构建上下文里，`next build` 也就看不见它们），所以镜像一直是
    干净的 —— **只有本机构建会中招，而本机构建正是打发布包时走的那条路。**

    ⚠️ 2026-09-17 由打包脚本的自检抓出来。在那之前它一直没被发现。

    ⚠️ **这里的 `./storage/**` 管不到 `.env`，两件事长得像、成因不同。**

    `storage/` 是被**追踪**进去的（路径是字面量），所以这个排除项有效，实测清掉了。
    而 `.env` 不是被追踪的 —— 是 `next build` **自己拷**的，所以排除项对它无效
    （试过 `./.env` 与 `./.env.*` 两种写法，都没用）。那一份由 `postbuild` 那一步删，
    见 `scripts/strip-standalone-env.mjs`。

    📌 `scripts/build-release.mjs` 里另有一道同样的排除，而且自检会**拒收**带上
    这两样的包。三处都留是有意的，各挡一层：配置挡追踪、postbuild 挡构建产物、
    脚本自检挡发布包 —— 而包不一定总是从本机这份产物打的。
  */
  outputFileTracingExcludes: {
    "/**": ["./storage/**"],
  },

  // The dev server is also reachable over the LAN (e.g. from a phone) and from
  // the Compose container, which Next otherwise flags as a cross-origin request.
  allowedDevOrigins: ["localhost", "127.0.0.1"],

  /*
    Docker 里那个「读到的源码是错的」问题不在这里配置，在 docker-compose.yml ——
    容器里的 dev server 跑 webpack 而不是 Turbopack。原因写在那边那段注释里。

    这里留一条给将来的人：如果你把那个 `command` 改回 Turbopack，那个毛病会回来。
    症状是报错指向源码里根本不存在的东西（一个早就删掉的变量、一句语法正确的代码
    被说成「字符串未闭合」），而 `cat` 出来、在宿主上跑 `tsc`，全都是对的 ——
    因为问题不在你的代码里，而在 bind mount 上不可靠的文件监听。`touch` 一下那个
    文件能临时治好，但下一处还会再来。
  */

  /**
   * 运行时上传的媒体，按「不可信内容」下发响应头。
   *
   * ── 防的是什么 ──────────────────────────────────────────────────────────
   * `/uploads/` 下的文件是管理员上传的，但「管理员上传的」不等于「安全的」：
   * 站点图标允许 SVG，而 SVG 是一种可以内嵌脚本的文档格式。它作为 `<img src>` 加载
   * 时脚本不会执行，但有人**直接访问**那个 URL 时，浏览器会把它当成一个普通文档
   * 渲染 —— 于是一段由上传者控制的脚本以本站源的身份运行。那是一个存储型 XSS。
   *
   * `sandbox` 让直连的响应以唯一源加载并禁止脚本、表单与插件。这是**浏览器强制**
   * 的，不依赖我们是否想到了某一个具体的攻击写法。`lib/services/site-assets.ts` 里
   * 的 `inspectSvg()` 是第二道，负责把明显的问题在上传时就说出来。
   *
   * ── 为什么不影响正常显示 ────────────────────────────────────────────────
   * 响应头里的 CSP 只对**作为文档加载**的响应生效。这些文件平时是 `<img>` / `<video>`
   * 的子资源，那条路径根本不看这个头。所以这层保护对正常渲染是零成本的。
   *
   * ── 为什么带 img-src 与 style-src ───────────────────────────────────────
   * SVG 可能内联 `style="…"` 或引用内嵌的 data: 图片，禁掉它们会让一部分正常图标
   * 变成空白 —— 而它们都不构成脚本执行面，没有必要挡住。
   */
  async headers() {
    /*
      ⚠️ 两条路径共用**同一份**头，不要各写一遍。

      `/ice-img/**` 端的是同一批文件（相册的临时链接指的还是 `storage/uploads`
      下面的东西），所以「按不可信内容下发响应头」这条理由对它逐字成立 ——
      而两处各抄一份的话，迟早有一处漏掉，那时症状是「某一条路径上的 SVG 能执行脚本」。
    */
    const untrustedMediaHeaders = [
      {
        key: "Content-Security-Policy",
        value:
          "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; sandbox",
      },
      // 阻止浏览器「猜」类型 —— 没有它，一个内容其实是 HTML 的文件可能被按
      // HTML 渲染，绕过上面那条 CSP 的前提。
      { key: "X-Content-Type-Options", value: "nosniff" },
    ];

    return [
      { source: "/uploads/:path*", headers: untrustedMediaHeaders },
      { source: "/ice-img/:path*", headers: untrustedMediaHeaders },
    ];
  },

};

export default nextConfig;
