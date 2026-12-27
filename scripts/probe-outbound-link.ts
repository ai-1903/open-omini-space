/**
 * 外链检测那套判定的探针。
 *
 *   npx tsx scripts/probe-outbound-link.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的全是「错了不会报错、只会静静放行或静静拦住」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**`notexample.com` 不能被 `example.com` 命中。** 这是这份文件里最要紧的一条：
 *     按字符串 `endsWith` 判的话它会命中，而黑名单做成那样等于给攻击者一个绕过它的
 *     写法（注册一个只差前缀的域名就行）。而它的失败方向是**放行**，不报错。
 *
 * 二、**`https://example.com.evil.test` 不能被当成站内。** 按前缀比会通过 ——
 *     它以站点地址开头。而站内地址是不经过检查的那一类，所以这条错了等于把检查
 *     整个绕过去。
 *
 * 三、**白名单必须优先于黑名单。** 反过来的话，站主没有任何办法为一整个被拉黑的域
 *     开一个口子，而名单里同时写着两处时界面上不会有任何提示。
 *
 * 四、**`mailto:` 与 `javascript:` 不是一回事。** 前者交给浏览器，后者拦下。
 *     合并处理的话，前者行为怪异、后者直接放行 —— 而两种都不报错。
 *
 * 五、**站内即使被误加进黑名单也不拦。** 那是站主写错了名单，后果不该是用户点不动
 *     站内的链接。
 *
 * ⚠️ 纯函数，不连库、不读设置。
 */

import {
  decideOutbound,
  hostMatches,
  isInternalUrl,
  parseHostList,
  outboundRel,
  transitHrefFor,
  type OutboundDecision,
} from "../src/lib/outbound-link";

const SITE = "https://example.test";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/** 判定，带上默认的开关与名单。 */
function decide(
  target: string,
  lists: { white?: string; black?: string } = {},
  enabled = true,
): OutboundDecision["kind"] {
  return decideOutbound({
    enabled,
    target,
    siteUrl: SITE,
    whitelist: parseHostList(lists.white ?? ""),
    blacklist: parseHostList(lists.black ?? ""),
  }).kind;
}

function main(): void {
  section("① 开关关着");

  ok(
    "关着时一律 disabled（连站内也不判 —— 这个功能整个不存在）",
    decide("https://elsewhere.test", { black: "elsewhere.test" }, false) === "disabled",
  );

  section("② 站内");

  ok("同一个 origin", decide(`${SITE}/posts/x`) === "internal");
  ok("相对地址", decide("/posts/x") === "internal");
  ok("协议不同算站外", decide("http://example.test/x") !== "internal");
  ok("端口不同算站外", decide("https://example.test:8443/x") !== "internal");

  /*
    ⚠️ 这一条是文件头第二点。按前缀比的话它会通过 —— 而站内是不检查的那一类。
  */
  ok(
    "站点地址作为前缀、但主机名是另一个（example.test.evil.test）不算站内",
    decide("https://example.test.evil.test/x") !== "internal",
  );
  ok(
    "// 开头的协议相对地址不算站内",
    decide("//evil.test/x") !== "internal",
  );

  section("③ 域名匹配的边界");

  ok("相等命中", hostMatches("example.com", "example.com"));
  ok("子域命中", hostMatches("www.example.com", "example.com"));
  ok("多级子域也命中", hostMatches("a.b.example.com", "example.com"));

  /*
    ⚠️ 这两条是文件头第一点。少了那个点的话它们都会命中。
  */
  ok(
    "notexample.com 不命中（少一个点就会命中，那是一条绕过黑名单的写法）",
    !hostMatches("notexample.com", "example.com"),
  );
  ok("evil-example.com 不命中", !hostMatches("evil-example.com", "example.com"));
  ok("父域不命中子域的项", !hostMatches("example.com", "www.example.com"));

  section("④ 两个名单");

  ok("黑名单命中：拦", decide("https://bad.test/x", { black: "bad.test" }) === "block");
  ok(
    "黑名单命中子域：拦",
    decide("https://www.bad.test/x", { black: "bad.test" }) === "block",
  );
  ok("白名单命中：放行", decide("https://good.test/x", { white: "good.test" }) === "allow");
  ok(
    "都不命中：放行（这个功能拦的是明确列出的，不是默认不信任）",
    decide("https://unknown.test/x", { white: "good.test", black: "bad.test" }) === "allow",
  );

  /*
    ⚠️ 文件头第三点：白名单优先。
    黑名单写得宽（整个域），白名单挖出其中的例外 —— 这是白名单唯一有用的地方。
  */
  ok(
    "两个都命中时白名单赢（否则黑名单无法开例外）",
    decide("https://docs.bad.test/x", { white: "docs.bad.test", black: "bad.test" }) ===
      "allow",
  );

  /*
    ⚠️ 文件头第五点。
  */
  ok(
    "站内地址被误加进黑名单也不拦",
    decide(`${SITE}/posts/x`, { black: "example.test" }) === "internal",
  );

  section("⑤ 不是网址的那几类");

  ok("mailto 交给浏览器", decide("mailto:hi@example.test") === "native");
  ok("tel 交给浏览器", decide("tel:+8613800000000") === "native");

  ok(
    "javascript: 拦下（它是要在本页执行的代码，不是一个去处）",
    decide("javascript:alert(1)") === "block",
  );
  ok("data: 拦下", decide("data:text/html,<b>x</b>") === "block");
  ok(
    "认不出的方案一律拦下（白名单是穷举的，不是黑名单）",
    decide("ftp://files.example.test/x") === "block",
  );

  section("⑥ 名单那一大段文本怎么解析");

  ok("一行一个", parseHostList("a.com\nb.com").join(",") === "a.com,b.com");
  ok("逗号分隔", parseHostList("a.com, b.com").join(",") === "a.com,b.com");
  ok("空格分隔", parseHostList("a.com b.com").join(",") === "a.com,b.com");

  /*
    ⚠️ 这一条最实际：站主会直接粘一整条网址，而他不会觉得那是错的。
    不归一的话它永远匹配不上，而症状是「我明明加进黑名单了，它还是能跳」。
  */
  ok(
    "粘一整条网址也能用（去掉协议、路径、查询串）",
    parseHostList("https://Example.COM/some/page?x=1").join(",") === "example.com",
  );
  ok("带端口的去掉端口", parseHostList("example.com:8443").join(",") === "example.com");
  ok("转小写", parseHostList("EXAMPLE.com").join(",") === "example.com");
  ok("井号开头的当注释跳过", parseHostList("# 去年加的\na.com").join(",") === "a.com");
  ok("空行不产生空项", parseHostList("\n\n  \na.com\n\n").join(",") === "a.com");
  ok("重复的只留一个", parseHostList("a.com\na.com").join(",") === "a.com");
  /*
    ⚠️ 这一条是探针抓出来的：`new URL("https://!!!")` 是**成功**的（URL 规范允许
    `!` 出现在主机名里），所以一行手滑的 `!!!` 会变成一个永远匹配不上的域名项，
    而它看起来像是加进去了。现在有了形状校验。

    📌 中文域名不受影响：`new URL` 会先把它转成 punycode（`xn--...`），
    那个形式落在校验用的字符集里。
  */
  ok("形状不可能的主机名丢掉，不报错", parseHostList("!!!\na.com").join(",") === "a.com");
  ok(
    "中文域名会被转成 punycode 而不是丢掉（那是可接受的，不是 bug）",
    parseHostList("去年加的").every((entry) => /^[a-z0-9.-]+$/.test(entry)),
    parseHostList("去年加的").join(","),
  );
  ok("行尾注释也去掉", parseHostList("a.com # 这一批是去年加的").join(",") === "a.com");

  section("⑦ 一条完整的路径");

  const white = parseHostList("docs.bad.test\nfriend.test");
  const black = parseHostList("bad.test\n# 去年加的\nspam.test");

  const walk: [string, string][] = [
    ["https://bad.test/a", "block"],
    ["https://www.bad.test/a", "block"],
    ["https://docs.bad.test/a", "allow"],
    ["https://spam.test/a", "block"],
    ["https://notbad.test/a", "allow"],
    ["https://friend.test/a", "allow"],
    ["https://anyone.test/a", "allow"],
    [`${SITE}/posts/a`, "internal"],
  ];

  for (const [target, expected] of walk) {
    const got = decide(target, {
      white: "docs.bad.test\nfriend.test",
      black: "bad.test\n# 去年加的\nspam.test",
    });
    ok(`${target} -> ${expected}`, got === expected, `得到 ${got}`);
  }

  section("⑧ 渲染时 href 写什么");

  const on = { enabled: true, siteUrl: SITE };
  const off = { enabled: false, siteUrl: SITE };

  /*
    ⚠️ 关着时**一个链接都不改**。

    这一条是「出厂关着」那件事的落点：一个站主没打开过的站，页面里的 href 必须与
    没有这个功能时逐字相同。改错方向（关着时也中转）不会报错，只是每一次点击都
    多绕一页 —— 而那正是站主打开后台时看不到、用户却每点一次都撞上的东西。
  */
  ok(
    "关着时外链照旧",
    transitHrefFor("https://elsewhere.test/x", off) === null,
  );
  ok("开着时外链指向中转页", transitHrefFor("https://elsewhere.test/x", on) ===
    `/leaving?to=${encodeURIComponent("https://elsewhere.test/x")}`);

  /*
    ⚠️ 站内地址**必须**返回 null。

    返回中转链接的话，每一次站内跳转都会多一次整页加载 —— 那是管理员点名要守住的
    那一条（现有的单页模式）。
  */
  ok("站内绝对地址照旧", transitHrefFor(`${SITE}/posts/x`, on) === null);
  ok("站内相对地址照旧", transitHrefFor("/posts/x", on) === null);
  ok("锚点照旧", transitHrefFor("#section", on) === null);

  /*
    ⚠️ 这两条与判定的 `native` 是同一件事的两个面：它们**不能**经过中转页。

    中转页是一个 http 页面，它「跳转」到 `mailto:` 的行为在各浏览器上不一致。
    这类地址原样交给浏览器。
  */
  ok("mailto 照旧", transitHrefFor("mailto:hi@a.test", on) === null);
  ok("tel 照旧", transitHrefFor("tel:+8613800000000", on) === null);

  /*
    ⚠️ 这一条是探针抓出来的**回归**。

    判定的最后一段会把认不出主机的地址判成 `block`，所以拿判定结果当判据的写法
    会把 `javascript:` 与 `#section` 也包成 `?to=` 送进中转页 —— 而它们本来就没有
    「要去的地方」。中转页只会回一句「认不出这个地址」，而那一句本该在渲染时就说。

    它们原样渲染是对的：`javascript:` 在这个 `href` 上活不下来 —— 三处 markdown
    渲染各有自己的过滤（`rehype-sanitize` 的协议白名单、`safeExternalHref`），
    而那是**它们**的职责，见 `OutboundAnchor` 的文件头。
  */
  ok("javascript: 原样（安全过滤不归这里管）", transitHrefFor("javascript:alert(1)", on) === null);
  ok("data: 原样", transitHrefFor("data:text/html,<b>x</b>", on) === null);
  ok("认不出的方案原样", transitHrefFor("ftp://files.a.test/x", on) === null);

  /*
    ⚠️ 编码：`&` 与 `?` 必须被转义。

    不转义的话，`https://a.test/x?y=1&z=2` 里的 `&z=2` 会被中转页当成**它自己的**
    一个查询参数，于是到达的目标少了半截 —— 一个静默的截断，`?to=` 那一头看不出
    任何异常。
  */
  const withQuery = "https://a.test/x?y=1&z=2";
  const href = transitHrefFor(withQuery, on);
  ok(
    "查询串被完整编码",
    href !== null && new URL(href, SITE).searchParams.get("to") === withQuery,
    href ?? "(null)",
  );

  section("⑨ rel 怎么写");

  const T = "/leaving?to=x";

  /*
    ⚠️ `noopener` 与 `noreferrer` **无条件在**。

    它们与「谁写的内容」「这个功能开不开」都无关 —— 前者防新页面通过 `window.opener`
    反向操纵本站，后者不让对方知道读者从哪儿来。少了它们不会有任何可见的症状，
    而那正是要把它钉住的原因。
  */
  ok(
    "永远有 noopener 与 noreferrer",
    outboundRel({ transit: T, follow: false, ugc: false }) ===
      "noopener noreferrer nofollow",
  );
  ok(
    "功能关着（transit 为 null）时不加 nofollow",
    outboundRel({ transit: null, follow: false, ugc: false }) ===
      "noopener noreferrer",
  );

  /*
    ⚠️ 友链那一条 —— 管理员点名要求的例外。

    传错一处的症状是那一个链接**安静地**多了一个 `nofollow`，而页面上看不出区别。
    对友链说「本站不推荐这个链接」是反的：那是站主自己挑的、愿意为之背书的一批。
  */
  ok(
    "友链没有 nofollow",
    outboundRel({ transit: T, follow: true, ugc: false }) ===
      "noopener noreferrer",
  );

  /*
    ⚠️ `ugc` 与 `nofollow` 是两件事：前者说「这是谁写的」，后者说「别当成本站的推荐」。
    写成二选一的话，评论里那些链接会少掉一个。
  */
  ok(
    "评论的 ugc 与 nofollow 同时在场",
    outboundRel({ transit: T, follow: false, ugc: true }) ===
      "noopener noreferrer nofollow ugc",
  );
  ok(
    "功能关着时评论仍有 ugc",
    outboundRel({ transit: null, follow: false, ugc: true }) ===
      "noopener noreferrer ugc",
  );

  section("⑩ 系统产生的跳转：名单管不着");

  const identity = "https://id.example.test/authorize";
  const systemDecide = (target: string, lists: { white?: string; black?: string }) =>
    decideOutbound({
      enabled: true,
      target,
      siteUrl: SITE,
      whitelist: parseHostList(lists.white ?? ""),
      blacklist: parseHostList(lists.black ?? ""),
      origin: "system",
    }).kind;

  /*
    ⚠️ 这一节是管理员 2026-09-19 定的判据：**合法的、由系统产生的跳转强制白名单，
    即使用户设置黑名单也不能生效**。

    登录跳转是第一条，OAuth 与支付接口是以后那些。收进来的理由不是「方便」——
    是站主把身份中心的域写进黑名单时，他想拦的是内容里那个链接，而后果会是
    「本站所有人都登录不了」，且界面上不会说为什么。
  */
  ok("系统地址进黑名单也照常放行", systemDecide(identity, { black: "id.example.test" }) === "system");
  ok("系统地址连根域拉黑也放行", systemDecide(identity, { black: "example.test" }) === "system");
  ok("白名单不影响它（它本来就放行）", systemDecide(identity, { white: "other.test" }) === "system");
  ok("两个名单都不影响它", systemDecide(identity, { white: "other.test", black: "example.test" }) === "system");

  /*
    ⚠️ 下面这一对是这一节的**关键**：同一个地址，只因为 `origin` 不同，答案就相反。

    少了任何一条，这一节都可能是因为「判定根本没读黑名单」而通过的。
  */
  ok(
    "同一个地址当成内容链接时会被黑名单拦下",
    decide(identity, { black: "id.example.test" }) === "block",
  );
  ok(
    "系统跳转永远不进中转页",
    transitHrefFor(identity, on, "system") === null,
  );
  ok(
    "同一个地址当成内容链接时会进中转页",
    transitHrefFor(identity, on) !== null,
  );

  /*
    ⚠️ 默认值是 `content`（最保守的那个）。

    传漏了的后果必须是「这个链接被检测了」，而不是「这里凭空多了一个人为的口子」。
  */
  ok(
    "省略 origin 时按内容链接处理",
    transitHrefFor("https://x.test/a", on) === transitHrefFor("https://x.test/a", on, "content"),
  );

  void white;
  void black;
  void isInternalUrl;
}

/* -------------------------------------------------------------------------- */

let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

process.on("beforeExit", () => {
  if (reported) return;
  reported = true;
  console.log(`\n${pass} 条通过，${fail} 条失败。`);
  process.exitCode = fail === 0 ? 0 : 1;
});

try {
  main();
} catch (error) {
  console.error("✗ 探针自己出错了：", error);
  process.exitCode = 1;
  reported = true;
}
