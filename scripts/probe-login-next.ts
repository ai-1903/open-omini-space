/**
 * 回跳目的地白名单的探针。
 *
 *   npx tsx scripts/probe-login-next.ts
 *
 * 纯函数，不读库、不起服务、不需要环境变量。
 *
 * 判红方式：把 safeNextPath() 里的 `//` 判断、反斜杠判断或空白判断去掉，对应的
 * 几条会红。
 */

import {
  ADMIN_LOGIN_PATH,
  dashboardLoginHref,
  dashboardReturnPath,
} from "../src/lib/auth/dashboard-routes";
import {
  LOGIN_PAGE_PATH,
  loginPageHref,
  safeNextPath,
} from "../src/lib/auth/login-next";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail === "" ? "" : `  ${detail}`}`);
  }
}

function accept(label: string, value: string): void {
  ok(`${label}：通过`, safeNextPath(value) === value, String(safeNextPath(value)));
}

function reject(label: string, value: string | null | undefined): void {
  ok(`${label}：被拒`, safeNextPath(value) === null, String(safeNextPath(value)));
}

console.log("\n一、合法的站内相对路径");

accept("账号页", "/account");
accept("文章页带查询与锚点", "/posts/hello?from=mail#top");
accept("根路径", "/");

console.log("\n二、不安全的值一律拒");

reject("协议相对地址", "//evil.com");
reject("带协议的绝对地址", "https://evil.com");
reject("反斜杠绕过", "/\\evil.com");
reject("路径中段的反斜杠", "/a\\b");
reject("换行", "/account\nSet-Cookie: x=1");
reject("回车", "/account\r\nx");
reject("制表符", "/account\tx");
reject("NUL 字节", "/account\u0000");
reject("不带前导斜杠", "account");
reject("空串", "");
reject("只有空格", " ");
reject("前导斜杠后接空格", "/ account");
reject("javascript 协议", "javascript:alert(1)");
reject("data 协议", "data:text/html,<script>1</script>");
reject("null", null);
reject("undefined", undefined);

console.log("\n三、拼装地址");

ok("无目的地时落到登录页", loginPageHref() === LOGIN_PAGE_PATH);
ok(
  "非法目的地时不带参数",
  loginPageHref("//evil.com") === LOGIN_PAGE_PATH,
  loginPageHref("//evil.com"),
);
ok(
  "合法目的地被编码",
  loginPageHref("/account?tab=1") === "/login?next=%2Faccount%3Ftab%3D1",
  loginPageHref("/account?tab=1"),
);
ok("null 目的地不带参数", loginPageHref(null) === LOGIN_PAGE_PATH);

console.log("\n四、后台登录回跳");

ok(
  "后台深链接的查询参数与锚点得以保留",
  dashboardReturnPath("/dashboard/articles?status=draft#list") === "/dashboard/articles?status=draft#list",
);
ok(
  "后台深链接会被编码到登录地址",
  dashboardLoginHref("/dashboard/articles") === `${ADMIN_LOGIN_PATH}?next=%2Fdashboard%2Farticles`,
);
for (const path of [
  "/account",
  "//evil.com/dashboard",
  "/dashboard/../account",
  "/dashboard/%2e%2e/account",
  "/dashboard/login/",
]) {
  ok(`拒绝后台回跳目的地 ${path}`, dashboardReturnPath(path) === "/dashboard");
}

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
