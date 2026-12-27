/**
 * 统一身份中心 · OAuth 纯逻辑的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-oauth.ts
 *
 * 不联网、不碰数据库、不写任何东西。测的是 `lib/identity/oauth/` 下四个文件。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个探针的重点是**回调地址**那一节
 * ══════════════════════════════════════════════════════════════════════════
 * `redirect_uri` 校验是 OAuth 里最经典的漏洞点，而**它的失效方式极其安静**：
 * 一个「宽松一点」的实现在正常流程下表现完全正确 —— 接入方照常登录，没有任何
 * 报错。只有在有人**故意**构造地址时才会现形。
 *
 * 所以 A 段的用例不是"测功能"，是**把已知的攻击写法一条条摆出来**：
 * 后缀混淆、`@` 混淆、大小写、末尾斜杠、路径穿越、fragment、
 * 协议降级、白名单域越界。每一条都必须被拒。
 *
 * 一条「稍微宽松」的规则会让下面这些用例里的某一个变成 ✓ —— 那时候
 * 这个探针的价值就体现出来了。
 */

import {
  oauthStatusFor,
  toOAuthErrorResponse,
  type OAuthErrorCode,
} from "@/lib/identity/oauth/errors";
import { checkRedirectUri } from "@/lib/identity/oauth/redirect";
import {
  challengeFromVerifier,
  isWellFormedVerifier,
  verifyPkce,
} from "@/lib/identity/oauth/pkce";
import {
  disallowedScopes,
  formatScope,
  hasDuplicateScopes,
  parseScope,
} from "@/lib/identity/oauth/scope";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

/* -------------------------------------------------------------------------- */
/* A. 回调地址：已知的攻击写法都得被拒                                             */
/* -------------------------------------------------------------------------- */

section("A. 回调地址 —— 精确匹配");

const REGISTERED = ["https://app.example.com/oauth/callback"];
const ORIGINS = ["https://app.example.com"];

function verdict(uri: string, registered = REGISTERED, origins = ORIGINS) {
  return checkRedirectUri(uri, registered, origins);
}

{
  check("登记过的地址放行", verdict("https://app.example.com/oauth/callback").ok);
}

section("A2. 回调地址 —— 差一个字符就不行");

{
  const nearMisses: ReadonlyArray<[string, string]> = [
    ["路径多一段", "https://app.example.com/oauth/callback/extra"],
    ["路径少一段", "https://app.example.com/oauth"],
    ["末尾多一个斜杠", "https://app.example.com/oauth/callback/"],
    ["主机名大小写不同", "https://APP.example.com/oauth/callback"],
    ["路径大小写不同", "https://app.example.com/OAuth/callback"],
    ["端口显式写出", "https://app.example.com:443/oauth/callback"],
    ["查询串多一个参数", "https://app.example.com/oauth/callback?x=1"],
  ];

  for (const [name] of nearMisses) {
    check(`${name} → 拒绝`, !verdict(nearMisses.find(([n]) => n === name)![1]).ok);
  }

  /*
    反方向也要有：**登记里带末尾斜杠、请求里没有** —— 同样必须拒。

    上面那一版把这条写进了 nearMisses，但用的地址**就是登记值本身**，
    于是「应被拒绝」当场变成失败。**夹具错了就修夹具**，不是把它删掉了事：
    少了这一条，一个「顺手把末尾斜杠去掉再比」的实现就没人拦得住。
  */
  check(
    "登记里带末尾斜杠、请求里没有 → 拒绝（不做规范化）",
    !verdict(
      "https://app.example.com/oauth/callback",
      ["https://app.example.com/oauth/callback/"],
      ORIGINS,
    ).ok,
  );
}

section("A3. 回调地址 —— 攻击写法");

{
  /*
    后缀混淆：把受信任的域名当作**子域名**。
    这是最好用也最常被漏掉的一种 —— 一个用 `startsWith` 或正则不严的实现
    会放行它。
  */
  check(
    "后缀混淆（app.example.com.evil.com）→ 拒绝",
    !verdict("https://app.example.com.evil.com/oauth/callback").ok,
  );

  /*
    `@` 混淆：`https://<userinfo>@<host>` 里的 userinfo 部分常被人眼当主机名。
    浏览器实际会连 `evil.com`。
  */
  check(
    "@ 混淆（app.example.com@evil.com）→ 拒绝",
    !verdict("https://app.example.com@evil.com/oauth/callback").ok,
  );

  /* 前缀混淆：受信任域名作为子串出现在最前面。 */
  check(
    "前缀混淆（app.example.com.evil.com 的另一种写法）→ 拒绝",
    !verdict("https://app.example.comevil.com/oauth/callback").ok,
  );

  /* 路径穿越：规范化之后才等于登记值，但**我们不做规范化**。 */
  check(
    "路径穿越（/oauth/../oauth/callback）→ 拒绝",
    !verdict("https://app.example.com/x/../oauth/callback").ok,
  );

  /* fragment 没有合法用途。 */
  check(
    "带 # 片段 → 拒绝",
    !verdict("https://app.example.com/oauth/callback#x").ok,
  );

  /* 协议降级：http 会把授权码明文送出去。 */
  check(
    "协议降级到 http（登记里是 https）→ 拒绝",
    !verdict("http://app.example.com/oauth/callback").ok,
  );

  /* 完全不同的域。 */
  check(
    "另一个域名 → 拒绝",
    !verdict("https://evil.example/oauth/callback").ok,
  );

  /* 自定义协议（原生 App 会用，但我们没登记过它）。 */
  check(
    "未登记的自定义协议 → 拒绝",
    !verdict("myapp://callback").ok,
  );

  /* 相对地址。 */
  check("相对地址 → 拒绝", !verdict("/oauth/callback").ok);
  check("空串 → 拒绝", !verdict("").ok);
  check("不是 URL 的字符串 → 拒绝", !verdict("not a url").ok);
}

section("A4. 回调地址 —— 白名单域是第二道闸");

{
  check(
    "白名单域里有它 → 放行",
    verdict("https://app.example.com/oauth/callback", REGISTERED, ORIGINS).ok,
  );

  check(
    "白名单域里没有它（但精确匹配过了）→ 拒绝",
    !verdict("https://app.example.com/oauth/callback", REGISTERED, [
      "https://other.example.com",
    ]).ok,
  );

  /*
    空数组 = 不做这一道检查。这是刻意的（见 redirect.ts 里的论证）：
    「没填白名单域」不该等于「这个应用完全不能用」。但第一道闸仍然在 ——
    下面这条断言证明它确实还在。
  */
  check(
    "白名单域为空数组时跳过这一道（精确匹配仍生效）",
    verdict("https://app.example.com/oauth/callback", REGISTERED, []).ok,
  );
  check(
    "白名单域为空数组时，没登记过的地址仍然被拒",
    !verdict("https://evil.example/oauth/callback", REGISTERED, []).ok,
  );
}

/* -------------------------------------------------------------------------- */
/* B. PKCE                                                                     */
/* -------------------------------------------------------------------------- */

section("B. PKCE");

{
  // RFC 7636 附录 B 的官方向量 —— 用它而不是自己造一对，
  // 免得「实现与自己的期望一致」被当成正确。
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const expectedChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

  check(
    "对上 RFC 7636 附录 B 的标准向量",
    challengeFromVerifier(verifier) === expectedChallenge,
    challengeFromVerifier(verifier),
  );
  check("正确的 verifier 通过", verifyPkce(verifier, expectedChallenge, "S256"));
  check(
    "错的 verifier 不通过",
    !verifyPkce(`${verifier}x`, expectedChallenge, "S256"),
  );
  check(
    "错的 challenge 不通过",
    !verifyPkce(verifier, "A".repeat(43), "S256"),
  );
}

{
  check("长度 42 的 verifier 不合规", !isWellFormedVerifier("a".repeat(42)));
  check("长度 43 的 verifier 合规", isWellFormedVerifier("a".repeat(43)));
  check("长度 128 的 verifier 合规", isWellFormedVerifier("a".repeat(128)));
  check("长度 129 的 verifier 不合规", !isWellFormedVerifier("a".repeat(129)));
  check(
    "含非法字符的 verifier 不合规",
    !isWellFormedVerifier(`${"a".repeat(42)}+`),
  );
  check(
    "合法字符集全都能用",
    isWellFormedVerifier("AZaz09-._~".repeat(6).slice(0, 43)),
  );
}

{
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = challengeFromVerifier(verifier);

  check(
    "method 是 plain 时拒绝（OAuth 2.1 已移除）",
    !verifyPkce(verifier, challenge, "plain"),
  );
  check(
    "method 大小写不同时拒绝",
    !verifyPkce(verifier, challenge, "s256"),
  );
  check("method 为空时拒绝", !verifyPkce(verifier, challenge, ""));
  check(
    "challenge 不是 43 字符时拒绝",
    !verifyPkce(verifier, "short", "S256"),
  );
}

/* -------------------------------------------------------------------------- */
/* C. scope                                                                    */
/* -------------------------------------------------------------------------- */

section("C. scope");

{
  check("空格分隔被解析开", parseScope("openid profile email").length === 3);
  check("多个连续空格不产生空项", parseScope("openid  profile").length === 2);
  check("前后空格不产生空项", parseScope(" openid ").length === 1);
  check("空串得到空数组", parseScope("").length === 0);
  check("null 得到空数组", parseScope(null).length === 0);

  check(
    "formatScope 用空格连接",
    formatScope(["openid", "profile"]) === "openid profile",
  );
  check("formatScope 空数组得到空串", formatScope([]) === "");
  check(
    "解析与格式化能往返",
    formatScope(parseScope("openid profile")) === "openid profile",
  );
}

{
  const allowed = ["openid", "profile", "email"];

  check(
    "全都在允许范围内 → 没有违规的",
    disallowedScopes(["openid", "profile"], allowed).length === 0,
  );
  check(
    "请求是允许集的子集 → 放行",
    disallowedScopes(["openid"], allowed).length === 0,
  );
  check(
    "多要一个 → 指出是哪一个",
    disallowedScopes(["openid", "admin"], allowed).join(",") === "admin",
  );
  check(
    "全都不在允许范围 → 全部列出",
    disallowedScopes(["admin", "root"], allowed).length === 2,
  );
  check("空请求 → 没有违规的", disallowedScopes([], allowed).length === 0);
}

{
  check("重复的 scope 能被认出来", hasDuplicateScopes(["openid", "openid"]));
  check("不重复时为 false", !hasDuplicateScopes(["openid", "profile"]));
  check("空数组不算重复", !hasDuplicateScopes([]));
}

/* -------------------------------------------------------------------------- */
/* D. 错误形状                                                                 */
/* -------------------------------------------------------------------------- */

section("D. 错误码与响应形状");

{
  check("invalid_request → 400", oauthStatusFor("invalid_request") === 400);
  check("invalid_grant → 400", oauthStatusFor("invalid_grant") === 400);
  check("invalid_scope → 400", oauthStatusFor("invalid_scope") === 400);
  check(
    "unsupported_grant_type → 400",
    oauthStatusFor("unsupported_grant_type") === 400,
  );

  // 三个例外 —— 不要图省事全写成 400。
  check("invalid_client → 401", oauthStatusFor("invalid_client") === 401);
  check("invalid_token → 401", oauthStatusFor("invalid_token") === 401);
  check(
    "insufficient_scope → 403（换令牌也没用，所以不是 401）",
    oauthStatusFor("insufficient_scope") === 403,
  );
  check("server_error → 500", oauthStatusFor("server_error") === 500);
}

/*
  ⚠️ 这一段必须包在 async 里跑。

  `Response.json()` 是异步的，而 tsx 把 `.ts` 按 **CJS** 转译 —— **顶层 await
  会直接报错**：「Top-level await is currently not supported with the "cjs"
  output format」。那句话看起来完全不像「package.json 缺 type: module」，
  会把人引去改 tsconfig（坑清单里记过这一条）。

  摘要与退出也一起挪进来 —— 留在外面的话，它们会在断言跑完**之前**就执行，
  于是失败也不会体现在退出码上。
*/
void (async () => {
  const response = toOAuthErrorResponse({
    ok: false,
    error: "invalid_grant",
    description: "授权码已失效",
  });

  const body = (await response.json()) as {
    error: string;
    error_description: string;
  };

  check("状态码取自错误码", response.status === 400);
  check("body.error 是错误码本身", body.error === "invalid_grant");
  check(
    "body.error_description 是说明",
    body.error_description === "授权码已失效",
  );
  check(
    "body 里没有多余字段（不要混进内部的 ok/message 形状）",
    Object.keys(body).sort().join(",") === "error,error_description",
    Object.keys(body).join(","),
  );
  check(
    "带 cache-control: no-store（RFC 6749 §5.2 要求）",
    response.headers.get("cache-control") === "no-store",
  );

  const invalidClient = toOAuthErrorResponse({
    ok: false,
    error: "invalid_client",
    description: "客户端认证失败",
  });
  check("invalid_client 的响应是 401", invalidClient.status === 401);

  /* --- 摘要与退出 --- */

  console.log(
    failures.length === 0
      ? `\n全部通过（${passed} 条）\n`
      : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
  );

  process.exit(failures.length === 0 ? 0 : 1);
})().catch((error: unknown) => {
  // 异步块里的异常如果没人接，会变成一个静默的 unhandled rejection，
  // 而进程可能以退出码 0 结束 —— 那看起来与「全部通过」一模一样。
  console.error("\n✗ 探针自己崩了：", error);
  process.exit(1);
});

{
  // 每个错误码都得有个状态码，不能漏（漏了会返回 undefined → 500）。
  const codes: OAuthErrorCode[] = [
    "invalid_request",
    "invalid_client",
    "invalid_grant",
    "unauthorized_client",
    "unsupported_grant_type",
    "invalid_scope",
    "invalid_token",
    "insufficient_scope",
    "server_error",
  ];
  const allMapped = codes.every(
    (code) => Number.isInteger(oauthStatusFor(code)) && oauthStatusFor(code) > 0,
  );
  check("九个错误码全都有状态码", allMapped);
}

/* -------------------------------------------------------------------------- */
/*  ⚠️ 摘要与退出在上面的 async 块里，不要加到这一行下面。                        */
/*                                                                             */
/*  这里是**同步**代码，它会抢在那个 async 块之前执行并提前结束进程 —— 表现是     */
/*  「异步那几条断言没跑，而结果是绿的」。那正是坑清单第 20 条说的那种失效方式。    */
/* -------------------------------------------------------------------------- */
