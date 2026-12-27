/**
 * Linker 判定规则的探针。
 *
 *   npx tsx scripts/probe-linker-rules.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这些用例值得逐条钉住
 * ══════════════════════════════════════════════════════════════════════════
 * 参考实现把这些判定整段写在浏览器里，所以「规则本身对不对」从来没有被测过 ——
 * 它只在有人真的去申请一个链接时才跑一次，而那时没人会去看控制台。这里把它们
 * 提成纯函数，就是为了让下面每一条都能被钉住。
 *
 * 三处最容易写错、且错了之后**看起来很正常**的地方：
 *
 * 1. **后缀匹配少一个点。** `endsWith("github.io")` 会把 `notgithub.io` 也拒掉，
 *    而站主那一边看到的是「这个站被拒绝了」，找不到理由。
 * 2. **字节数用 `str.length` 数。** 一个汉字算 1，而库里存的是 3 字节。两边
 *    对不上的表现是「界面上说没超，提交被拒」。
 * 3. **黑名单没有优先。** 一个域名同时在两个名单里时，结论取决于哪一条先被找到
 *    —— 而「先被找到」取决于查询顺序，不是一条规则。
 *
 * 不连库、不起服务器：`lib/linker/rules.ts` 是纯函数。
 */

import {
  checkByteLength,
  checkDescription,
  checkIconUrl,
  checkLinkUrl,
  checkName,
  decideDomain,
  hostOf,
  ruleMatches,
  utf8ByteLength,
  type DomainRule,
} from "../src/lib/linker/rules";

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

/* -------------------------------------------------------------------------- */

section("字节数");

ok("ASCII 一个字符一字节", utf8ByteLength("abc") === 3);
ok("汉字三字节", utf8ByteLength("汉字") === 6, `得到 ${utf8ByteLength("汉字")}`);
ok("emoji 四字节", utf8ByteLength("🙂") === 4, `得到 ${utf8ByteLength("🙂")}`);

/*
  ⚠️ 这一条钉的是「不能用 str.length」。`"汉字".length` 是 2，而字节数是 6 ——
  两套数法差三倍，而症状是「界面上说没超、提交被拒」。
*/
ok(
  "汉字与 length 不同（不能用 str.length）",
  utf8ByteLength("汉字") !== "汉字".length,
);

ok(
  "正好到上限时通过",
  checkByteLength("a".repeat(50), 50, "名称") === null,
);
ok(
  "超一字节时拒绝",
  checkByteLength("a".repeat(51), 50, "名称") !== null,
);

section("站点名称");

ok("空名称被拒", checkName("") !== null);
ok("只有空白被拒", checkName("   ") !== null);
ok("正常名称通过", checkName("某某的博客") === null);
ok(
  "17 个汉字超 50 字节（3 字节一个）",
  checkName("一".repeat(17)) !== null,
  `16 个汉字是 ${utf8ByteLength("一".repeat(16))} 字节`,
);

section("站点描述");

ok("空描述通过", checkDescription("") === null);
ok("正常描述通过", checkDescription("一个记录日常的地方。") === null);
ok("超长描述被拒", checkDescription("字".repeat(200)) !== null);

section("站点链接");

ok("https 根地址通过", checkLinkUrl("https://example.com") === null);
ok("带尾斜杠通过", checkLinkUrl("https://example.com/") === null);
ok("http 被拒", checkLinkUrl("http://example.com") !== null);
ok("带路径被拒", checkLinkUrl("https://example.com/blog") !== null);
ok("带查询串被拒", checkLinkUrl("https://example.com/?a=1") !== null);
ok("不是地址被拒", checkLinkUrl("example.com") !== null);
ok("空被拒", checkLinkUrl("") !== null);

ok("hostOf 读出主机名", hostOf("https://Sub.Example.com/x") === "sub.example.com");
ok("hostOf 对坏地址给 null", hostOf("nonsense") === null);
ok("hostOf 对 http 给 null", hostOf("http://example.com") === null);

section("图标地址");

ok("不填通过（图标可选）", checkIconUrl("") === null);
ok("png 通过", checkIconUrl("https://example.com/a.png") === null);
ok("大小写不敏感", checkIconUrl("https://example.com/a.PNG") === null);
ok("带查询串仍认扩展名", checkIconUrl("https://example.com/a.webp?v=2") === null);
ok("gif 被拒", checkIconUrl("https://example.com/a.gif") !== null);
ok("非 https 被拒", checkIconUrl("http://example.com/a.png") !== null);

section("域名规则的匹配");

const block = (pattern: string): DomainRule => ({ list: "block", pattern });

ok("等于它本身", ruleMatches(block("github.io"), "github.io"));
ok("匹配子域", ruleMatches(block("github.io"), "foo.github.io"));
ok("匹配多级子域", ruleMatches(block("github.io"), "a.b.github.io"));

/*
  ⚠️ 本节的重点。少了那个点就会把这里判成命中，而站主看到的是「这个站被拒绝」，
  找不到理由 —— 一个域名里恰好含那几个字母，看起来确实像命中。
*/
ok(
  "不匹配「长得像」的域名（notgithub.io）",
  !ruleMatches(block("github.io"), "notgithub.io"),
);
ok(
  "不匹配父域（example.com 不该被 foo.example.com 挡下）",
  !ruleMatches(block("foo.example.com"), "example.com"),
);
ok("前导点会被剥掉", ruleMatches(block(".github.io"), "a.github.io"));
ok("大小写不敏感", ruleMatches(block("GitHub.IO"), "a.github.io"));
ok("空 pattern 不匹配任何东西", !ruleMatches(block(""), "example.com"));

section("判定：黑名单优先");

ok(
  "没有规则命中时允许",
  decideDomain("example.com", []).allowed,
);

ok(
  "命中黑名单时拒绝",
  !decideDomain("a.github.io", [block("github.io")]).allowed,
);

ok(
  "命中白名单时允许",
  decideDomain("example.com", [{ list: "allow", pattern: "example.com" }])
    .allowed,
);

/*
  ⚠️「白名单 / 黑名单，其中黑名单覆盖级别更高。」这一条就是它的判据：
  同一个域名同时在两张名单里时，结论是拒绝，且与规则的先后顺序无关。
*/
const bothOrders: DomainRule[][] = [
  [block("example.com"), { list: "allow", pattern: "example.com" }],
  [{ list: "allow", pattern: "example.com" }, block("example.com")],
];

for (const [index, rules] of bothOrders.entries()) {
  const verdict = decideDomain("example.com", rules);

  ok(
    `同时命中两个名单时拒绝（第 ${index + 1} 种顺序）`,
    !verdict.allowed && verdict.by?.list === "block",
    JSON.stringify(verdict),
  );
}

ok(
  "结论里带着是哪一条规则决定的",
  decideDomain("a.github.io", [block("github.io")]).by?.pattern === "github.io",
);

ok(
  "没有规则命中时 by 是 null",
  decideDomain("example.com", [block("github.io")]).by === null,
);

/* -------------------------------------------------------------------------- */

console.log(`\n${pass} 条通过，${fail} 条失败。`);
process.exit(fail === 0 ? 0 : 1);
