import "server-only";

import { headers } from "next/headers";

import { isPrivateAddress } from "@/lib/security/private-address";
import { getCommittedSettingValue } from "@/lib/services/settings";

/**
 * 「站点地址」与「入站主机名」的比对 —— 不一致就把请求送回站点地址。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它借的是 WordPress 那套
 * ══════════════════════════════════════════════════════════════════════════
 * WordPress 把 `siteurl` / `home` 当绝对地址用在每一处生成的 URL 上，于是两者与
 * 实际访问域名不一致时，资源指到别处、`redirect_canonical()` 把人送走、后台进不去
 * ——「域名填错就整站全破」。效果是**站主不得不把它填对**。
 *
 * 我们不需要它那套绝对 URL（那会把 CDN、多域名一起打死），要的是同一件事：
 * **让「站点地址」变成一个不许填错的设置。**
 *
 * ── 它为什么是安全设计的一部分 ────────────────────────────────────────────
 *
 * 它本身不是安全边界 —— 它是让**另一个**判据立得住的前提。授权令牌里签着一个域名
 * （`dom`），客户端要把那一个与本站比对；而「本站是哪个域名」若只是一个随手可填的
 * 设置项，那个比对就没有约束力。把这个设置变成承重的，比对才有意义。
 *
 * 两者合起来的效果：抄一份数据库到别的域名，不改站点地址就会被送回原站（用不了），
 * 改了站点地址就与令牌里的域名对不上（掉激活）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️⚠️ 每一条判不准的分支都朝「不重定向」倒
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 这个功能的失败方式只有一种，而它很坏：**把一个正版用户关在门外，而他没有别的路
 * 进来改回设置**。所以这里通篇是 fail-open —— 读不到、解析不了、拿不准，一律放行。
 * 少重定向一次的代价是「这一条没生效」，多重定向一次的代价是「整站打不开」。
 *
 * 同样的道理，这里**没有开关**。一个「关掉它」的环境变量对逃生有用，对绕过也有用；
 * 而真实的逃生需求各有更准的判据：内网与反代自调用走私网放行，API 与阅读器走
 * 「不是导航就放行」，换域名换到一半则走改库 —— 改库正好就是判据本身，改完立刻生效。
 */

/** 站点地址的设置键。与设置系统里那一项同名。 */
const SITE_URL_KEY = "site.url";

/** 带上默认端口的写法要收敛掉，否则同一个主机名会被当成两个，转成一个死循环。 */
function comparableHost(host: string): string {
  return host.trim().toLowerCase().replace(/:(?:80|443)$/, "");
}

/** 从 Host 头里取主机名：去掉端口，IPv6 去掉方括号。取不出来给空串。 */
function hostnameOf(host: string): string {
  const trimmed = host.trim().toLowerCase();

  if (trimmed === "") {
    return "";
  }

  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");

    return end === -1 ? "" : trimmed.slice(1, end);
  }

  const colon = trimmed.lastIndexOf(":");

  if (colon === -1) {
    return trimmed;
  }

  const port = trimmed.slice(colon + 1);

  // 冒号后面不是数字，那多半是没带方括号的 IPv6，整串当主机名。
  return /^\d+$/.test(port) ? trimmed.slice(0, colon) : trimmed;
}

/**
 * 这个主机名**显然不是**一个对外的公网站点吗。
 *
 * ⚠️ 判不准时返回 `false`（当作公网），与 `isPrivateAddress` 的方向相反 —— 因为
 * 调用方是拿它决定「要不要放行」，而放行是宽松的那一侧。宽松错了的代价只是这一条
 * 没生效；把公网误判成本地才会漏掉本该发生的事。
 */
export function isNonPublicHost(host: string): boolean {
  const name = hostnameOf(host);

  // 取不出名字（空 Host、畸形的值）—— 宁可放行。
  if (name === "") {
    return true;
  }

  if (name === "localhost" || name.endsWith(".localhost")) {
    return true;
  }

  // 容器编排与内网里常见的后缀。它们不可能是对外的站点。
  if (name.endsWith(".local") || name.endsWith(".internal") || name.endsWith(".localdomain")) {
    return true;
  }

  // 带点的：可能是域名，也可能是个 IP。
  if (name.includes(".")) {
    return isPrivateAddress(name);
  }

  /*
    不带点的名字（`web`、`api`、`db`）—— 那是 Docker / K8s 的服务名。
    公网域名不可能没有点，所以这一支必然是内网。
  */
  return true;
}

/**
 * 把「站点地址」解析成一个可用的来源。读不到、空、解析不了、协议不是 http(s)
 * —— 一律给 `null`，调用方据此放行。
 */
export function parseConfiguredOrigin(configured: string | null): URL | null {
  if (configured === null) {
    return null;
  }

  const trimmed = configured.trim();

  if (trimmed === "") {
    return null;
  }

  let url: URL;

  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }

  return url.host === "" ? null : url;
}

/**
 * 这是不是一次**浏览器导航**。
 *
 * 只有导航才值得重定向。API 调用、webhook、RSS 阅读器、图片热链都不该被送走 ——
 * 它们不关心自己访问的是哪个域名，而把它们送走只会让别处的集成莫名其妙地坏掉。
 *
 * `Sec-Fetch-Mode` 是现代浏览器的权威信号：同源 fetch 是 `same-origin`，跨域是
 * `cors`，只有地址栏导航与点链接才是 `navigate`。没有它（老浏览器、curl、脚本）
 * 才退到 `Accept` 里找 `text/html`。
 *
 * ⚠️ 两个头都没有时**返回 false（不重定向）**。一个我们认不出来的客户端，宁可放行。
 */
export function isBrowserNavigation(input: {
  accept: string | null;
  fetchMode: string | null;
}): boolean {
  const mode = (input.fetchMode ?? "").trim().toLowerCase();

  if (mode !== "") {
    return mode === "navigate";
  }

  return (input.accept ?? "").includes("text/html");
}

export type CanonicalInput = {
  /** 入站 `Host` 头。拿不到就是 null。 */
  requestHost: string | null;
  method: string;
  pathname: string;
  /** 含前导 `?`，没有就给空串。 */
  search: string;
  accept: string | null;
  fetchMode: string | null;
  /** 「站点地址」设置的值。没配过或读不到就是 null。 */
  configuredSiteUrl: string | null;
};

/**
 * 该不该把这次请求送回站点地址。要给一个跳转目标，不要就给 `null`。
 *
 * 这是整个功能的全部判断，纯函数、没有 I/O —— 每一条分支都由
 * `scripts/probe-site-host.ts` 咬住。**加分支之前先想清楚失败的那一侧是
 * 「没生效」还是「打不开」，后者一律不许出现。**
 */
export function canonicalRedirectTarget(input: CanonicalInput): string | null {
  // 只处理导航会用的那两个方法。POST 被送走会丢请求体。
  if (input.method !== "GET" && input.method !== "HEAD") {
    return null;
  }

  const configured = parseConfiguredOrigin(input.configuredSiteUrl);

  if (configured === null) {
    return null;
  }

  /*
    配置指着一个非公网地址时不跳 —— 与请求侧的同一条判据。

    触发点：site.url 的出厂默认值是 http://localhost:3000（见注册表里 site.url 的
    说明，该值是一个占位，由初始化向导改写成真实地址）。向导还没走到该步时库里就是该值，
    于是第一次用真实域名访问会被送回 localhost，而访客必然打不开。

    为什么本地全新部署时看不到：彼时请求主机本身即非公网（localhost:5500），
    请求侧先挡掉，两条判据从不分叉。唯有请求侧是公网域名、配置侧仍是占位值时才露出来，
    也就是第一次用真域名访问的时候。

    失败的一侧是「没生效」而不是「打不开」，所以可以加。
  */
  if (isNonPublicHost(configured.host)) {
    return null;
  }

  const host = input.requestHost;

  if (host === null || host.trim() === "") {
    return null;
  }

  // 内网、回环、容器服务名：探针、反代自调用、开发栈都走这一条。
  if (isNonPublicHost(host)) {
    return null;
  }

  if (!isBrowserNavigation({ accept: input.accept, fetchMode: input.fetchMode })) {
    return null;
  }

  /*
    ⚠️ 这一条是防死循环的，别删。

    已经对上了就绝不能重定向 —— 否则浏览器会在两个域名之间来回跳，而症状是
    「重定向次数过多」，看不出是哪一层干的。默认端口也要一并收敛：一个站点的
    `Host` 可能是 `example.com:443`，而设置里写的是 `https://example.com`。
  */
  if (comparableHost(host) === comparableHost(configured.host)) {
    return null;
  }

  return configured.origin + input.pathname + input.search;
}

/**
 * 读一次请求与设置，给出该跳到哪里。
 *
 * ── 路径为什么是参数 ──────────────────────────────────────────────────────
 *
 * 因为服务端组件**拿不到当前路径**（`usePathname` 是客户端的）。根布局从
 * `x-pathname` 头里把它读出来再传进来 —— 那个头是 `proxy.ts` 为蝴蝶锁的解锁页
 * 判断而写的，这里接着用，不必再补一层。
 *
 * ⚠️ **查询串会丢。** 它不在任何一个头里，而为了它去改 `x-pathname` 的含义会连累
 * 那唯一一个已有消费者。跨域名跳转时丢掉 `?next=…` 是可以接受的代价；真需要时再
 * 单独加一个头，别动 `x-pathname`。
 *
 * ⚠️ **任何异常都吞掉并返回 `null`。** 这个函数在根布局里跑，每个页面请求都会经过；
 * 它抛一次错的意思不是「这次没重定向」，而是「整站 500」。而它要防的事情里，
 * 没有一件比「站点能用」更重要。
 */
export async function resolveCanonicalRedirect(pathname: string): Promise<string | null> {
  try {
    const [headerList, configured] = await Promise.all([
      headers(),
      getCommittedSettingValue<string>(SITE_URL_KEY, ""),
    ]);

    return canonicalRedirectTarget({
      requestHost: headerList.get("host"),
      /*
        布局只在文档请求上渲染，也就是 GET / HEAD。真正需要挡住的是 POST ——
        Server Action 的提交不能被跳走，那会连请求体一起丢。而它挡在这里是多余的：
        Server Action 只在人已经在本站页面上时才发得出来，而那时域名早就对上了。
      */
      method: "GET",
      pathname,
      search: "",
      accept: headerList.get("accept"),
      fetchMode: headerList.get("sec-fetch-mode"),
      configuredSiteUrl: configured,
    });
  } catch {
    return null;
  }
}
