import { NextResponse, type NextRequest } from "next/server";

import { apiResponse, ApiV1Error, requestId } from "@/lib/api-v1/protocol";
import { v1EndpointMethod } from "@/lib/api-v1/routes";
import { appsDomain } from "@/lib/apps/runtime-contract";
import { ADMIN_COOKIE } from "@/lib/auth/cookie-names";
import { isSecureProtocol } from "@/lib/security/cookie-security";
import {
  DEVICE_COOKIE,
  deviceCookieOptions,
  newDeviceId,
} from "@/lib/security/device";
import {
  closeMaintenance,
  hashSessionToken,
  readMaintenance,
  sameSession,
} from "@/lib/update/maintenance";

/**
 * 给还没有设备标识的访客发一个。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这是 `middleware.ts`，Next 16 把它改名成了 `proxy.ts`
 * ══════════════════════════════════════════════════════════════════════════
 * 同一份东西的两个名字：文件叫 `proxy`（或旧的 `middleware`），导出的函数叫 `proxy`
 * （或默认导出），配置类型是 `ProxyConfig`（旧的 `MiddlewareConfig`）。**只建一个**，
 * 不要同时存在 `proxy.ts` 与 `middleware.ts` —— 那会让 Next 报一个很难读的冲突。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么存在：签发设备标识
 * ══════════════════════════════════════════════════════════════════════════
 * 风险评分的三个信号里，「设备」那一路需要一个能跨请求认出同一台浏览器的值。服务端
 * 组件**不能**设 cookie（那是响应上的东西，而渲染是只读的），Server Action 能设但它要
 * 等到用户第一次提交 —— 那时评分已经要用了，来不及。
 *
 * 所以放在这一层：它在每个请求进入应用之前跑，只做一件事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  只在没有的时候发，不每次轮换
 * ══════════════════════════════════════════════════════════════════════════
 * 每次请求都换一个新 id 的话，每个人每次都算新访客 —— 评分里的「首次出现」永远停在
 * 现在，正向加分永远涨不起来，而症状是「分数一直是 300」，看不出是这里的问题。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 拿到 Set-Cookie 的那一次请求，自己读不到它
 * ══════════════════════════════════════════════════════════════════════════
 * cookie 写在**响应**上，而同一个请求里 `await cookies()` 读的是**请求**上的。所以一个
 * 全新访客的**第一次**请求里 `deviceId` 是 `null` —— 这是正常的，不是 bug。
 *
 * 下游（`context.ts` 与评分）必须容忍它：三个信号可以单独为空，也可以同时为空，那时
 * 这个访客不参与评分，而不是「属于某个默认的人」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 设 cookie 会让这一响应变成动态的
 * ══════════════════════════════════════════════════════════════════════════
 * 命中 matcher 的请求里，只要真的写了 cookie，这次响应就不能被静态缓存了。对这个站点
 * 没有影响 —— `(site)/layout.tsx` 本来就要读库里的维护模式，页面早就是动态的。
 * 但如果以后有人想把首页做成静态的，这里是原因。
 *
 * 另外：**这一层不读数据库**。它可能在受限运行时里跑，而且每个请求都会经过它。
 */

/**
 * 每次请求都跑，但绝大多数时候什么都不做。
 *
 * 两件事，按顺序：
 *
 *   一、**更新那一小段时间的门**。站主 2026-09-18 定：黑屏更新时，除了发起更新的
 *       那个会话之外全站 502。见下面那段。
 *   二、没有设备 cookie 就发一个。
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  if (request.nextUrl.pathname === "/api/v1" || request.nextUrl.pathname.startsWith("/api/v1/")) {
    const method = v1EndpointMethod(request.nextUrl.pathname);
    if (!method || request.method !== method) {
      const code = process.env.OMINI_APP_MANAGER_ENABLED !== "true" ? "MANAGER_NOT_INSTALLED"
        : method ? "METHOD_NOT_ALLOWED" : "ENDPOINT_NOT_FOUND";
      const response = apiResponse(requestId(), { error: new ApiV1Error(code) });
      if (method) response.headers.set("Allow", method);
      return new NextResponse(request.method === "HEAD" ? null : response.body, response);
    }
    return NextResponse.next();
  }

  const gated = await maintenanceGate(request);

  if (gated !== null) return gated;

  /*
    ⚠️ **把当前路径放进一个头里交给下游。**

    ── 为什么需要它 ────────────────────────────────────────────────────────
    蝴蝶锁锁定时，后台要把「除解锁页以外的**所有**后台页」送去解锁页 ——
    于是后台的布局必须知道「现在这条请求是不是解锁页本身」，否则它会把自己
    也送走，转成一个死循环。

    而 Next 的**服务端组件拿不到当前路径**（`usePathname` 是客户端的），
    布局只拿得到 `params` 与 `children`。中间件是唯一在渲染之前就知道路径的地方。

    ⚠️ 它**不读数据库**（那是这一层的既有约束，见文件头），只是把
    `request.nextUrl.pathname` 原样搬进请求头。开销是每个请求多一个字符串。

    ══════════════════════════════════════════════════════════════════════════
    ⚠️⚠️ 必须走 `NextResponse.next({ request: { headers } })`，**不能**
    `request.headers.set(...)` 之后再 `NextResponse.next()`
    ══════════════════════════════════════════════════════════════════════════

    后者**看起来对，而且没有任何报错** —— 但那个头**传不到下游**：
    `NextResponse.next()` 已经把请求头快照过去了，之后再改 `request.headers`
    改的是一份没人再读的对象。

    症状是：`headers().get("x-pathname")` 在下游永远是 `null`，于是后台布局
    认不出「这条请求就是解锁页」，把解锁页自己也重定向走 —— **一个 307 死循环**，
    而浏览器只报「重定向次数过多」，看不出是哪一层干的。

    （2026-09-12 实测撞到：curl 解锁页得到 307，而页面内容一直是那张停止服务页。）
  */
  const headers = new Headers(request.headers);
  headers.set(PATHNAME_HEADER, request.nextUrl.pathname);

  const response = NextResponse.next({ request: { headers } });

  if (request.nextUrl.pathname.startsWith("/dashboard/apps/")) {
    const domain = appsDomain(process.env.OMINI_APPS_DOMAIN);
    // 仅允许 App 专属源，重定向至主站的嵌入文档也会被浏览器拦截。
    response.headers.set("Content-Security-Policy", domain ? `frame-src https://*.${domain}` : "frame-src 'none'");
  }

  if (!request.cookies.has(DEVICE_COOKIE)) {
    response.cookies.set(
      DEVICE_COOKIE,
      newDeviceId(),
      /*
        ⚠️ 判据是**这一次请求**的协议，不是 `NODE_ENV` —— 见 `cookie-security.ts`。
        这一层不读数据库，所以它用不了「站点地址」那一份；`x-forwarded-proto` 是
        它唯一拿得到的证据，而 Next 保证它有值（连接不是 TLS 就填 `http`）。
      */
      deviceCookieOptions(
        isSecureProtocol(request.headers.get("x-forwarded-proto")),
      ),
    );
  }

  return response;
}

/**
 * 当前请求路径所在的请求头。
 *
 * ⚠️ **它是给服务端组件用的，不是给业务逻辑用的。** 服务端唯一需要它的地方是
 * 「锁定时，这条请求是不是解锁页」那一个判断 —— 别拿它去做路由。
 * 路由是文件系统的事，用头里的字符串做分支迟早会有一处的规则不一致。
 */
export const PATHNAME_HEADER = "x-pathname";

/* ---------------------------------------------------------------------------
   更新期间那道门
   --------------------------------------------------------------------------- */

/**
 * 站点正在换版本的那一小段时间里，只有发起更新的人进得来。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是 502，而不是一页「维护中」
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 502 是**上游不可用**，而这一刻的实情正是如此 —— 服务这个站的进程刚刚退出，
 * 另一个正在起来。与维护模式（那个是「我们主动不提供服务」，渲染一页 200 的屏）
 * 是两件事，不要混：那一个是我们想让你看到一句话，这一个是我们根本还没准备好。
 *
 * 📌 一个明确的 502 对爬虫与监控来说也是对的信号 —— 它们会退避重试，而一页
 * 200 的「维护中」会被当成正常内容收进去。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一窗什么时候关
 * ══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️ **只有发起者的一次「打开页面」才算数，轮询不算。**
 *
 * 那十几秒里，发起者那一页正在两秒一次地轮询 `/api/system/release` 等后端回来。
 * 把「发起者的任何请求」都当成「他回来了」，那条轮询会在后端一起来的那一刻就把门打开，
 * 而那时他手上的页面还是旧版本 —— 门开在一个还没换完的时刻，等于没开。
 *
 * 判据因此收成「`accept` 里有 `text/html`」：那是浏览器在**导航到一页**时才发的，
 * 而 `fetch` 发的是一个通配的 accept，或者 `text/x-component`。拉满之后那一句
 * `window.location.replace` 落的正是前者。
 *
 * ⚠️ 还有一条兜底：旗本身带一个到期时刻（默认十分钟）。没有它的话，一个点了更新就
 * 把笔记本合上的人会让站点**永久** 502 —— 而重启容器也不管用，旗在版本卷里。
 *
 * ── 这一层为什么不缓存那个文件 ────────────────────────────────────────────
 *
 * `proxy.ts` 有「不做 I/O」的既有约束，所以这里值得说清楚：读的是版本卷里一个
 * **通常根本不存在**的小文件（不存在时就是一次 ENOENT，比读还快）。缓存一秒能省下
 * 的那点开销，换来的是一扇**关不干脆**的门 —— 而这一窗总共只有十几秒，一次缓存过期
 * 就占掉它十分之一。不值得。
 */
async function maintenanceGate(request: NextRequest): Promise<NextResponse | null> {
  const window = await readMaintenance();

  if (window === null) return null;

  const token = request.cookies.get(ADMIN_COOKIE)?.value;
  const mine = token !== undefined && sameSession(hashSessionToken(token), window.session);

  if (mine) {
    // 是他回来了，而且是一次真的「打开页面」—— 这一窗到此为止。
    if (request.headers.get("accept")?.includes("text/html") === true) {
      await closeMaintenance();
    }

    return null;
  }

  return new NextResponse(MAINTENANCE_HTML, {
    status: 502,
    headers: {
      "content-type": "text/html; charset=utf-8",
      // 这一页是瞬时的，任何一层都别把它留下来。
      "cache-control": "no-store",
      // 说清多久之后可以再来。爬虫与监控读这一条。
      "retry-after": "30",
    },
  });
}

/**
 * 给「别人」看的那一页。
 *
 * ⚠️ **样式全部内联、不引任何构建产物。** 这一页是在应用**起不来**的时候发出去的：
 * 那次渲染没有经过 React，`/` 也不该是它去求的东西 —— 让它依赖一份正在被替换的
 * CSS 文件，等于让一条本来就窄的路再多一个塌掉的理由。
 *
 * ⚠️ **所以这里也只能写死颜色。** 主题 token 是一层跑在应用里的 CSS 变量，而这一页
 * 根本不经过应用 —— 这不是「偷懒没接 token」，是这一页**没有** token 可接。同样理由
 * 的先例见 `components/site/maintenance-notice.tsx`，两个都在 `check:colors` 的基线里。
 * 📌 反过来说：这两个值要是改了，得跟着改基线，否则守卫会红 —— 那是它该做的事。
 *
 * 📌 文案按站主 2026-09-18 的口径：更新那一屏**一个字都没有**。但那是**发起者**看到的
 * 东西（他知道自己在干什么）；这一页是给**别人**看的，他们需要知道发生了什么，
 * 否则只会以为站挂了。
 */
const MAINTENANCE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>站点正在更新</title>
<style>
html,body{height:100%;margin:0}
body{display:grid;place-items:center;background:#000;color:#fff;
font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
main{max-width:22rem;padding:2rem;text-align:center}
h1{margin:0 0 .75rem;font-size:1rem;font-weight:500}
p{margin:0;font-size:.8125rem;line-height:1.7;color:rgba(255,255,255,.55)}
</style>
</head>
<body>
<main>
<h1>站点正在更新</h1>
<p>它马上就会回来。请过一会儿再刷新。</p>
</main>
</body>
</html>
`;

/**
 * 哪些请求要经过它。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要一个排除名单
 * ══════════════════════════════════════════════════════════════════════════
 * 不排除的话，**每一个静态资源请求**都会跑一遍这个函数，并且（对没有 cookie 的访客）
 * 给它们也挂上 `Set-Cookie` —— 那会：
 *
 *   - 让图片、字体这些本该被缓存的东西变成不可缓存
 *   - 在每个资源响应上多一个没用的头
 *   - 白白增加每个页面加载的函数调用次数
 *
 * 排除的是三类：Next 自己的构建产物（`_next/static`、`_next/image`）、上传的媒体
 * （`uploads/`，那下面全是图片与视频）、以及按扩展名认得出的静态文件。
 *
 * ⚠️ `ice-img/`（相册的临时链接）**必须跟着 `uploads/` 一起排除**。两者端的是同一批
 * 文件，而 `uploads/` 之所以在这里，是因为蝴蝶锁锁定期间已上传的图**仍然要能看**
 * （否则前台整页裂图）。漏掉 `ice-img/` 的后果是同一件事换了个入口又发生一遍 ——
 * 而且它只在**锁定期间**出现，平时怎么点都是好的。
 *
 * ── 为什么按扩展名而不是按目录 ────────────────────────────────────────────
 * `favicon.ico`、`robots.txt`、`sitemap.xml` 这些东西散在根上，而它们都是文件而不是
 * 页面。用扩展名一次覆盖，比逐个列出来更不容易漏。
 */
export const config = {
  matcher: [
    "/api/v1/:path*",
    "/dashboard/apps/:path*",
    "/((?!_next/static|_next/image|_next/webpack-hmr|favicon.ico|uploads/|ice-img/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|txt|xml|webmanifest)$).*)",
  ],
};
