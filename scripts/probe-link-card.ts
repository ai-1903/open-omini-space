/**
 * 链接卡片的探针：正文的提取规则 + SSRF 的地址判断。
 *
 *   npx tsx scripts/probe-link-card.ts
 *
 * ── 它不联网、不碰数据库、不写任何东西 ──────────────────────────────────
 * 它测的全是**纯函数**（`lib/link-card/` 里除了 `fetch.ts` 的那三个文件）。所以它不需要
 * `NODE_OPTIONS=--conditions=react-server`（那面旗帜是为了让 `server-only` 在脚本里成立，
 * 而这几段代码根本不 import 它），跑起来是毫秒级的。
 *
 * 需要联网的那一部分（重定向、超时、大小上限、字符集猜测）**没有在这里测** —— 那要起
 * 服务器或者打真实站点，两者都会让这个探针变成「有时候红、有时候绿」。它们靠的是
 * 人工在浏览器里看，以及 `fetch.ts` 里那几条上限本身写得足够直白。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个探针真正想抓住的两类错
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. **提取规则太宽**。太宽的表现是「句子中间随便一个网址都会变成卡片」，把作者写的
 *    一句话拆断。第 B 段里带上下文的那几条就是钉这个的。
 *
 * 2. **地址判断太松**。这一条是安全性的：一个判断「看起来对」的实现（比如只挡
 *    `127.0.0.1` 这个字符串）会放过 `::ffff:7f00:1`、`http://2130706433/`、`169.254.169.254`
 *    这些同样打到本机或云元数据的写法。B 段把每一种写法都摆出来。
 */

import {
  extractStandaloneUrls,
  isolateStandaloneUrls,
} from "@/lib/link-card/extract";
import { isFetchableTarget, isPublicAddress } from "@/lib/link-card/target";
import { decodeEntities, parseAttributes, parseCard } from "@/lib/link-card/parse";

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

/** 这个地址能不能抓。`new URL` 抛错也算不能。 */
function fetchable(raw: string): boolean {
  try {
    return isFetchableTarget(new URL(raw));
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* A. 提取                                                                     */
/* -------------------------------------------------------------------------- */

section("A. 单独成行的地址");

{
  const one = extractStandaloneUrls("看看这个\nhttps://example.com/a\n很有意思");
  check("裸地址整行被提取", one.urls.length === 1 && one.urls[0] === "https://example.com/a");
  check("剩下的正文里没有它", !one.text.includes("example.com"));
  check(
    "地址那一行整行消失（不是留一个空行）",
    one.text === "看看这个\n很有意思",
    JSON.stringify(one.text),
  );
}

{
  const angled = extractStandaloneUrls("<https://example.com/a>");
  check("尖括号（Markdown 自动链接）也算", angled.urls[0] === "https://example.com/a");
}

{
  const punctuated = extractStandaloneUrls("https://example.com/a.");
  check("行尾的句号被剥掉", punctuated.urls[0] === "https://example.com/a");
  const several = extractStandaloneUrls("https://example.com/a!?;,");
  check("一串句末标点一起剥掉", several.urls[0] === "https://example.com/a");
}

{
  const inline = extractStandaloneUrls(
    "看看这个 https://example.com/a 很有意思\n详见（https://example.com/b）",
  );
  check("夹在句子里的地址不算", inline.urls.length === 0);
  check("所以那两行原样留在正文里", inline.text.includes("https://example.com/a"));
}

{
  const fenced = extractStandaloneUrls(
    "说明：\n```\nhttps://example.com/inside\n```\nhttps://example.com/outside",
  );
  check("``` 围栏里的地址不算", !fenced.urls.includes("https://example.com/inside"));
  check("围栏外的照常提取", fenced.urls.includes("https://example.com/outside"));
}

{
  const tilde = extractStandaloneUrls("~~~\nhttps://example.com/inside\n~~~");
  check("~~~ 围栏里的地址不算", tilde.urls.length === 0);
}

{
  const schemes = extractStandaloneUrls(
    "ftp://example.com/a\njavascript:alert(1)\ndata:text/html,x\nmailto:a@b.c",
  );
  check("http/https 之外的协议一律不算", schemes.urls.length === 0);
  const bare = extractStandaloneUrls("https://");
  check("`https://` 后面什么都没有，不算", bare.urls.length === 0);
}

{
  const many = extractStandaloneUrls(
    ["https://a.example/1", "文字", "https://b.example/2", "https://c.example/3"].join("\n"),
  );
  check(
    "多个地址按在正文里出现的顺序",
    many.urls.join(",") === "https://a.example/1,https://b.example/2,https://c.example/3",
  );
}

{
  const twice = extractStandaloneUrls("https://example.com/a\nhttps://example.com/a");
  check("同一个地址写两次就是两条", twice.urls.length === 2);
}

{
  const crlf = extractStandaloneUrls("文字\r\nhttps://example.com/a\r\n文字");
  check("CRLF 行尾照常处理", crlf.urls[0] === "https://example.com/a");
  const padded = extractStandaloneUrls("   https://example.com/a   ");
  check("行首行尾的空白不影响判定", padded.urls[0] === "https://example.com/a");
}

{
  const blank = extractStandaloneUrls("");
  check("空正文不炸", blank.text === "" && blank.urls.length === 0);

  const blanks = extractStandaloneUrls("上面\n\nhttps://example.com/a\n\n下面");
  check(
    "地址行上下的空行留着（Markdown 的段落分隔靠它）",
    blanks.text === "上面\n\n\n下面",
    JSON.stringify(blanks.text),
  );
}

/* -------------------------------------------------------------------------- */
/* B. SSRF 的地址判断                                                          */
/* -------------------------------------------------------------------------- */

section("B. 不该抓的地址");

for (const [label, raw] of [
  ["回环 127.0.0.1", "http://127.0.0.1/"],
  ["回环 127.1.2.3", "http://127.1.2.3/"],
  ["私有 10/8", "http://10.0.0.5/"],
  ["私有 192.168/16", "http://192.168.1.1/"],
  ["私有 172.16/12 的下沿", "http://172.16.0.1/"],
  ["私有 172.16/12 的上沿", "http://172.31.255.254/"],
  ["链路本地（含云元数据）", "http://169.254.169.254/"],
  ["「本网络」0.0.0.0", "http://0.0.0.0/"],
  ["运营商级 NAT 100.64/10", "http://100.64.0.1/"],
  ["组播 224/4", "http://224.0.0.1/"],
  ["保留 240/4", "http://240.0.0.1/"],
  ["广播 255.255.255.255", "http://255.255.255.255/"],
  ["TEST-NET-3", "http://203.0.113.9/"],
] as const) {
  check(label, !fetchable(raw), raw);
}

for (const [label, raw] of [
  ["localhost", "http://localhost/"],
  ["foo.localhost", "http://foo.localhost/"],
  ["mDNS 的 .local", "http://nas.local/"],
  ["云内网的 .internal", "http://metadata.internal/"],
  ["家庭网段的 .home.arpa", "http://router.home.arpa/"],
  ["单标签主机名（会走 DNS 搜索域）", "http://intranet/"],
] as const) {
  check(label, !fetchable(raw), raw);
}

section("B2. 换一种写法写同一个地址（经典绕过）");

{
  /*
    ⚠️ 这一节盯的是一整类绕过：**同一个 IP，无数种写法**。

    `target.ts` 里不手写这些写法的黑名单，理由是 URL 标准要求解析器把它们规范化成点分
    四段 —— 所以到这里看到的永远是 `127.0.0.1`。这一节就是**验那句话是不是真的**。它要
    是不成立，`target.ts` 里那段注释就是错的，而错的方向恰好是不安全的。
  */
  const decimal = new URL("http://2130706433/");
  check("十进制整数形式被 URL 解析器规范化", decimal.hostname === "127.0.0.1", decimal.hostname);
  check("所以它照样被拒", !isFetchableTarget(decimal));

  const hex = new URL("http://0x7f.1/");
  check("十六进制形式被规范化", hex.hostname === "127.0.0.1", hex.hostname);

  const octal = new URL("http://0177.0.0.1/");
  check("八进制形式被规范化", octal.hostname === "127.0.0.1", octal.hostname);

  const shortened = new URL("http://127.1/");
  check("少写几段的短形式被规范化", shortened.hostname === "127.0.0.1", shortened.hostname);
}

section("B3. IPv6");

for (const [label, address] of [
  ["回环 ::1", "::1"],
  ["未指定 ::", "::"],
  ["唯一本地 fc00::/7 下沿", "fc00::1"],
  ["唯一本地 fc00::/7 上沿", "fdff::1"],
  ["链路本地 fe80::/10", "fe80::1"],
  ["链路本地 fe80::/10 上沿", "febf::1"],
  ["组播 ff00::/8", "ff02::1"],
  ["IPv4 映射（点分写法）", "::ffff:127.0.0.1"],
  ["IPv4 映射（十六进制写法）", "::ffff:7f00:1"],
] as const) {
  check(label, !isPublicAddress(address), address);
}

check("公网 IPv6 照常放行", isPublicAddress("2606:4700:4700::1111"));
check("IPv6 的私网地址在 URL 里被拒", !fetchable("http://[::1]/"));
check("IPv6 的公网地址在 URL 里被放行", fetchable("https://[2606:4700:4700::1111]/"));

section("B4. 协议");

for (const raw of ["file:///etc/passwd", "ftp://example.com/", "data:text/html,x", "javascript:alert(1)"]) {
  check(`拒 ${raw}`, !fetchable(raw));
}

section("B5. 正常地址照常放行（别把功能一起挡了）");

for (const raw of [
  "https://example.com/",
  "https://example.com/path?q=1#frag",
  "http://example.com/",
  "https://sub.domain.example.co.uk/a/b",
  "https://8.8.8.8/",
  "https://93.184.216.34/",
]) {
  check(`放行 ${raw}`, fetchable(raw), raw);
}

/* -------------------------------------------------------------------------- */
/* C. 解析                                                                     */
/* -------------------------------------------------------------------------- */

section("C. 一份 HTML → 一张卡片");

const PAGE = new URL("https://example.com/blog/post");

{
  const card = parseCard(
    `<!doctype html><html><head>
      <title>浏览器标签上的标题 | 站点</title>
      <meta property="og:title" content="给人看的标题 &amp; 更多">
      <meta property="og:description" content="一段
        跨了行的描述">
      <meta property="og:site_name" content="示例站">
      <meta property="og:image" content="/cover.png">
      <link rel="shortcut icon" href="/icon.png">
    </head><body><p>正文</p></body></html>`,
    PAGE,
  );

  check("og:title 优先于 <title>", card.title === "给人看的标题 & 更多", card.title);
  check("实体被解开", !card.title.includes("&amp;"));
  check("og:description 的换行被压成空格", card.description === "一段 跨了行的描述", card.description);
  check("站点名来自 og:site_name", card.siteName === "示例站");
  check("相对地址的图被解析成绝对地址", card.image === "https://example.com/cover.png", String(card.image));
  check("shortcut icon 也算图标", card.icon === "https://example.com/icon.png", String(card.icon));
  check("最终地址原样带回来", card.url === "https://example.com/blog/post");
}

{
  const card = parseCard(
    `<html><head><title>只有标签页标题</title></head></html>`,
    PAGE,
  );
  check("没有 og 时退回 <title>", card.title === "只有标签页标题");
  check("没有任何描述时是空串", card.description === "");
  check("没有 og:image 时是 null（不是空串）", card.image === null);
  check("没有 <link icon> 时退回同源的 /favicon.ico", card.icon === "https://example.com/favicon.ico");
}

{
  const card = parseCard(
    `<html><head>
      <meta content="属性顺序反过来的描述" name="description">
      <meta name=og:title content=不带引号的标题>
    </head></html>`,
    PAGE,
  );
  check("属性顺序反过来也认", card.description === "属性顺序反过来的描述", card.description);
  check("不带引号的属性值也认", card.title === "不带引号的标题", card.title);
}

{
  const card = parseCard(
    `<html><head>
      <meta property="og:title" content="先出现的赢">
      <meta property="og:title" content="后出现的输">
    </head></html>`,
    PAGE,
  );
  check("同一个 property 出现两次时取靠前的", card.title === "先出现的赢");
}

{
  const card = parseCard(
    `<html><head><title>头里的</title></head><body>
      <meta property="og:title" content="正文里引用的代码，不是这个页面的">
    </body></html>`,
    PAGE,
  );
  check("正文里的 og:title 不算（只看 <head>）", card.title === "头里的", card.title);
}

{
  const card = parseCard(
    `<html><head>
      <meta property="og:title" content="坏图">
      <meta property="og:image" content="javascript:alert(1)">
    </head></html>`,
    PAGE,
  );
  check("非 http(s) 的 og:image 变成 null，而不是拒绝整张卡片", card.image === null);
  check("同一张卡片其余字段照常", card.title === "坏图");
}

{
  const long = parseCard(
    `<html><head><meta property="og:title" content="${"长".repeat(400)}"></head></html>`,
    PAGE,
  );
  check("过长的标题被截断到 300", long.title.length === 300, String(long.title.length));
}

{
  // 这一条盯着 `headOf` 的兜底分支。**夹具里不能出现 `</head>` 这几个字**（第一版就是
  // 写在标题里的，于是被测的那段文本正好成了分隔符本身 —— 一条自己把自己绊倒的断言）。
  const noHead = parseCard(`<title>没有闭合的 head</title><p>正文</p>`, PAGE);
  check("没有 </head> 时退到整份文档", noHead.title === "没有闭合的 head", noHead.title);
}

section("C2. 属性与实体的小工具");

{
  const attributes = parseAttributes(`<meta property="a" content='b' data-x=plain>`);
  check("双引号、单引号、不带引号三种值都认", attributes.property === "a" && attributes.content === "b" && attributes["data-x"] === "plain");
  check("键转成小写", parseAttributes(`<META PROPERTY="x">`).property === "x");
}

{
  check("命名实体", decodeEntities("a &amp; b &lt;c&gt;") === "a & b <c>");
  check("十进制实体", decodeEntities("&#39;") === "'");
  check("十六进制实体", decodeEntities("&#x27;") === "'");
  check("代理区码点原样留下（不炸）", decodeEntities("&#xD800;") === "&#xD800;");
  check("认不出来的实体原样留下", decodeEntities("&nosuchentity;") === "&nosuchentity;");
}

/* -------------------------------------------------------------------------- */

/* ══════════════════════════════════════════════════════════════════════════
   让独行地址在渲染之后真的独立成段
   ══════════════════════════════════════════════════════════════════════════

   这一段修的是**一次回归**，所以它钉的也是那次回归的形状。

   `LinkCardScope` 扫 DOM 时的判据是「整块的文字恰好是一个地址」。而在 Markdown 里
   单个换行是**软换行**、不分段 —— 「文字 / 地址 / 文字」渲染出来是同一个 `<p>`，
   于是那个判据不成立：地址不摘、不藏、不出卡片，它留在文字中间。

   而作者写那一行时的意思是「这一行是一个地址」。
*/

console.log("\n独行地址：让它在 DOM 里独立成段");

{
  const out = isolateStandaloneUrls("一些文字\nhttps://example.com/a\n另一些文字");

  check(
    "地址那一行前后各补了一个空行",
    out.includes("\n\nhttps://example.com/a\n\n"),
    JSON.stringify(out),
  );
  check(
    "原来的文字一行都没丢",
    out.includes("一些文字") && out.includes("另一些文字"),
    JSON.stringify(out),
  );
}

{
  const out = isolateStandaloneUrls("https://example.com/a");

  check(
    "整段本来就是一个地址时原样返回（不补前导空行，也不留末尾空行）",
    out === "https://example.com/a",
    JSON.stringify(out),
  );
}

{
  const out = isolateStandaloneUrls(
    "https://example.com/a\nhttps://example.com/b",
  );

  check(
    "连着两个地址时中间只有一个空行，不是两个",
    !out.includes("\n\n\n"),
    JSON.stringify(out),
  );
}

{
  const out = isolateStandaloneUrls("文字 https://example.com/a 文字");

  check(
    "行内地址不动它（它不是独行的，补空行会把那句话拆断）",
    out === "文字 https://example.com/a 文字",
    JSON.stringify(out),
  );
}

console.log(
  failures.length === 0
    ? `\n全部通过（${passed} 条）\n`
    : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
);

process.exit(failures.length === 0 ? 0 : 1);
