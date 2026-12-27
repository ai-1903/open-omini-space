/**
 * 站点地址与入站主机名的比对：该放行的放行，该送走的送走。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-site-host.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它守的是「不许把正版用户关在门外」
 * ══════════════════════════════════════════════════════════════════════════
 * 这个功能只有一种坏法，而它很坏：一次本不该发生的 308，会让**整站打不开**，而人
 * 进不去后台也就改不回设置。所以下面**「放行」那一组的条数远多于「送走」那一组** ——
 * 那不是凑数，那是这个功能的全部安全性所在。
 *
 * 判据是纯函数，不连数据库、不发请求。输入全部构造出来。
 */

import {
  canonicalRedirectTarget,
  isBrowserNavigation,
  isNonPublicHost,
  parseConfiguredOrigin,
  type CanonicalInput,
} from "@/lib/site-host";

let pass = 0;
let failed = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass++;
    return;
  }

  failed++;
  console.error(`  FAIL  ${label}${detail === "" ? "" : `  (${detail})`}`);
}

function section(name: string): void {
  console.log(`\n${name}`);
}

/** 一次「正常浏览器访问一个公网域名上的页面」。各用例只改它关心的那一项。 */
const NAVIGATION: CanonicalInput = {
  requestHost: "evil.example",
  method: "GET",
  pathname: "/posts/hello",
  search: "",
  accept: "text/html,application/xhtml+xml,*/*;q=0.8",
  fetchMode: "navigate",
  configuredSiteUrl: "https://good.example",
};

function target(patch: Partial<CanonicalInput>): string | null {
  return canonicalRedirectTarget({ ...NAVIGATION, ...patch });
}

function main(): void {
  /* ------------------------------------------------------------------ */
  section("该送走的：域名对不上，而且是一次浏览器导航");

  check("公网域名对不上 -> 送到站点地址", target({}) === "https://good.example/posts/hello", String(target({})));
  check("路径被原样保留", target({ pathname: "/a/b/c" }) === "https://good.example/a/b/c");
  check("根路径也对", target({ pathname: "/" }) === "https://good.example/");
  check("HEAD 一样处理", target({ method: "HEAD" }) === "https://good.example/posts/hello");

  /* ------------------------------------------------------------------ */
  section("该放行的：分不清或不该管的（这一组才是重点）");

  // —— 配置读不到 / 写坏了 ——
  check("站点地址没配过", target({ configuredSiteUrl: null }) === null);
  check("站点地址是空串", target({ configuredSiteUrl: "" }) === null);
  check("站点地址只有空白", target({ configuredSiteUrl: "   " }) === null);
  check("站点地址解析不了", target({ configuredSiteUrl: "这不是地址" }) === null);
  check("站点地址协议不是 http(s)", target({ configuredSiteUrl: "ftp://good.example" }) === null);
  check("站点地址只有个协议", target({ configuredSiteUrl: "https://" }) === null);

  // —— 入站主机拿不到 ——
  check("Host 头缺失", target({ requestHost: null }) === null);
  check("Host 头是空串", target({ requestHost: "" }) === null);

  // —— 内网、回环、容器名 ——
  check("localhost", target({ requestHost: "localhost:3000" }) === null);
  check("localhost 不带端口", target({ requestHost: "localhost" }) === null);
  check("*.localhost", target({ requestHost: "app.localhost" }) === null);

  /*
    —— 配置侧指着一个非公网地址 ——

    本组为新增，把已经发生过一次的线上故障咬住：site.url 的出厂默认值是
    http://localhost:3000，而初始化向导还没走到该步时库里就是该值。此时请求侧是
    真实域名（公网）、配置侧是占位值，两条判据第一次分叉 —— 修之前会把访客送回
    localhost，而访客必然打不开。

    本地全新部署时看不到：彼时请求主机本身即非公网，上面几条先把请求挡掉。
  */
  check(
    "配置是 localhost 占位值时不跳",
    target({ configuredSiteUrl: "http://localhost:3000" }) === null,
    String(target({ configuredSiteUrl: "http://localhost:3000" })),
  );
  check(
    "配置指向回环地址时不跳",
    target({ configuredSiteUrl: "http://127.0.0.1:5500" }) === null,
  );
  check(
    "配置指向内网地址时不跳",
    target({ configuredSiteUrl: "http://192.168.1.10" }) === null,
  );
  check(
    "配置是容器服务名时不跳",
    target({ configuredSiteUrl: "http://web:3000" }) === null,
  );
  check(
    "配置指向公网域名时照旧跳",
    target({ configuredSiteUrl: "https://good.example" }) === "https://good.example/posts/hello",
  );
  check("回环 IP", target({ requestHost: "127.0.0.1:6600" }) === null);
  check("私网 IP", target({ requestHost: "192.168.1.5" }) === null);
  check("10.x", target({ requestHost: "10.0.0.7:3000" }) === null);
  check("172.16/12", target({ requestHost: "172.20.3.4" }) === null);
  check("IPv6 回环", target({ requestHost: "[::1]:3000" }) === null);
  check("容器服务名（不带点）", target({ requestHost: "web:3000" }) === null);
  check("另一个容器服务名", target({ requestHost: "icerya-app" }) === null);
  check(".local 后缀", target({ requestHost: "nas.local" }) === null);
  check(".internal 后缀", target({ requestHost: "api.internal" }) === null);

  // —— 不是浏览器导航 ——
  check("API 调用（cors）", target({ requestHost: "evil.example", fetchMode: "cors" }) === null);
  check("同源 fetch", target({ fetchMode: "same-origin" }) === null);
  check("子资源（no-cors）", target({ fetchMode: "no-cors" }) === null);
  check(
    "没有 Sec-Fetch-Mode，Accept 里也没有 html（curl / 阅读器）",
    target({ fetchMode: null, accept: "application/json" }) === null,
  );
  check(
    "两个头都没有（认不出来的客户端）",
    target({ fetchMode: null, accept: null }) === null,
  );
  check(
    "只有老式 Accept:*/*（图片热链）",
    target({ fetchMode: null, accept: "*/*" }) === null,
  );

  // —— 非 GET/HEAD ——
  check("POST 不送走（会丢请求体）", target({ method: "POST" }) === null);
  check("PUT 不送走", target({ method: "PUT" }) === null);
  check("DELETE 不送走", target({ method: "DELETE" }) === null);

  /* ------------------------------------------------------------------ */
  section("该放行的：已经对上了（这一条防死循环）");

  check("主机名一致", target({ requestHost: "good.example" }) === null);
  check("大小写不同也算一致", target({ requestHost: "GOOD.example" }) === null);
  check("前面有空格", target({ requestHost: "  good.example  " }) === null);
  check(
    "设置里带默认端口、请求里不带",
    target({ requestHost: "good.example", configuredSiteUrl: "https://good.example:443" }) === null,
  );
  check(
    "请求里带默认端口、设置里不带",
    target({ requestHost: "good.example:443", configuredSiteUrl: "https://good.example" }) === null,
  );
  check(
    "http 的 80 端口同理",
    target({ requestHost: "good.example:80", configuredSiteUrl: "http://good.example" }) === null,
  );
  check(
    "站点地址带路径也照样对上",
    target({ requestHost: "good.example", configuredSiteUrl: "https://good.example/" }) === null,
  );

  /* ------------------------------------------------------------------ */
  section("端口不是默认值时，它是主机名的一部分");

  check(
    "非默认端口不一样 -> 送走",
    target({ requestHost: "good.example:8080", configuredSiteUrl: "https://good.example" }) ===
      "https://good.example/posts/hello",
  );
  check(
    "非默认端口一样 -> 放行",
    target({ requestHost: "good.example:8080", configuredSiteUrl: "https://good.example:8080" }) === null,
  );

  /* ------------------------------------------------------------------ */
  section("发送目标的形状");

  check("目标里不带原来那个域名", !String(target({})).includes("evil.example"));
  check("目标以站点地址为源", String(target({})).startsWith("https://good.example/"));
  check(
    "http 的站点地址也照做",
    target({ requestHost: "evil.example", configuredSiteUrl: "http://good.example" }) ===
      "http://good.example/posts/hello",
  );

  /* ------------------------------------------------------------------ */
  section("零件：isNonPublicHost");

  check("公网域名 -> false", isNonPublicHost("example.com") === false);
  check("多级域名 -> false", isNonPublicHost("blog.example.com") === false);
  check("数字域名 -> false", isNonPublicHost("123.example.com") === false);
  check("公网 IP -> false", isNonPublicHost("8.8.8.8") === false);
  check("localhost -> true", isNonPublicHost("localhost") === true);
  check("裸名字 -> true", isNonPublicHost("web") === true);
  check("空串 -> true（拿不准就放行）", isNonPublicHost("") === true);
  check("IPv6 带括号 -> true", isNonPublicHost("[::1]:8080") === true);

  /* ------------------------------------------------------------------ */
  section("零件：isBrowserNavigation");

  check("navigate -> true", isBrowserNavigation({ accept: null, fetchMode: "navigate" }));
  check("NAVIGATE 大小写无关", isBrowserNavigation({ accept: null, fetchMode: "Navigate" }));
  check("cors -> false（哪怕 Accept 里有 html）", !isBrowserNavigation({ accept: "text/html", fetchMode: "cors" }));
  check("没有 Mode 时看 Accept", isBrowserNavigation({ accept: "text/html", fetchMode: null }));
  check("没有 Mode、Accept 也没有 -> false", !isBrowserNavigation({ accept: null, fetchMode: null }));

  /* ------------------------------------------------------------------ */
  section("零件：parseConfiguredOrigin");

  check("正常地址解析得出", parseConfiguredOrigin("https://a.example")?.host === "a.example");
  check("末尾斜杠不影响 origin", parseConfiguredOrigin("https://a.example/")?.origin === "https://a.example");
  check("null 给 null", parseConfiguredOrigin(null) === null);
  check("坏值给 null", parseConfiguredOrigin("a.example") === null);

  /* ------------------------------------------------------------------ */

  console.log(
    `\n${failed === 0 ? `全部通过（${pass} 项）` : `有 ${failed} 项失败，通过 ${pass} 项`}`,
  );

  process.exit(failed === 0 ? 0 : 1);
}

main();
