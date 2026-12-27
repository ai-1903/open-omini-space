/**
 * 站点变量的探针。
 *
 *   npx tsx scripts/probe-site-tokens.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它防的是「变量表里有一个名字，而没人给它值」
 * ══════════════════════════════════════════════════════════════════════════
 * 这一层最典型的失效是：`SITE_TOKENS` 里加了 `{site.xxx}`，而
 * `valueFor()` 里忘了加那一支 —— 于是它展开成空串。
 *
 * 那个失效**完全静默**：站主写了一句「欢迎来 {site.newThing}」，界面上显示的是
 * 「欢迎来 」，读起来像他自己多打了一个空格。没有任何地方会报错，也不会有日志。
 *
 * 所以本探针的第一节不用「展开结果等于某个期望值」来做判据（那要求测试自己知道
 * 每个 token 该取哪个设置），而是给六个变量**各一个互不相同的哨兵值**，
 * 然后断言：**每一个 token 展开出来都恰好是它自己的那个哨兵**。少一支、错一支，
 * 都会当场变成一条红的。
 *
 * 不连库、不起服务器：`lib/site-tokens.ts` 是纯数据 + 纯函数。
 */

import {
  EMPTY_SITE_TOKEN_VALUES,
  expandSiteTokens,
  LEGACY_ALIASES,
  SITE_TOKENS,
  tokensUsedIn,
  unknownSiteTokensIn,
  type SiteTokenValues,
} from "../src/lib/site-tokens";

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

/**
 * 六个互不相同的哨兵值。
 *
 * ⚠️ 每一个都带上它自己的名字，好让「哪一支接错了」在报错里直接看得出来 ——
 * 若都写成 `"x"`，一条 `{site.title}` 展开成了 slogan 的错误会被断言抓住，
 * 但抓到了也看不出是接错还是没接。
 */
const SENTINELS: SiteTokenValues = {
  title: "TITLE_SENTINEL",
  url: "URL_SENTINEL",
  slogan: "SLOGAN_SENTINEL",
  description: "DESCRIPTION_SENTINEL",
  iconLight: "ICON_LIGHT_SENTINEL",
  iconDark: "ICON_DARK_SENTINEL",
};

const EXPECTED: Record<string, keyof SiteTokenValues> = {
  "{site.title}": "title",
  "{site.url}": "url",
  "{site.slogan}": "slogan",
  "{site.description}": "description",
  "{site.icon.light}": "iconLight",
  "{site.icon.dark}": "iconDark",
};

/* -------------------------------------------------------------------------- */

section("★ 每一个变量都接得上值");

ok("变量表不是空的", SITE_TOKENS.length > 0);

for (const token of SITE_TOKENS) {
  const expanded = expandSiteTokens(token.key, SENTINELS);
  const expectedKey = EXPECTED[token.key];

  /*
    ⚠️ 两条一起看：这个 token 得在 EXPECTED 里（说明它被本探针认领了），
    且它展开出来得是自己的那个哨兵。
  */
  ok(
    `${token.key} 展开成它自己的值`,
    expectedKey !== undefined && expanded === SENTINELS[expectedKey],
    `展开成 ${JSON.stringify(expanded)}`,
  );

  ok(`${token.key} 有给人看的名字`, token.label !== "");
  ok(`${token.key} 有说明`, token.description !== "");
}

/*
  ⚠️ 反过来：**变量表里有的，探针都要认领**。加了第七个 token 而没在 EXPECTED
  里加一行时，上面那一条会因为 `expectedKey === undefined` 变红；这一条把
  「漏了一个」说得更直白。
*/
ok(
  "变量表里的每一个都被 EXPECTED 认领了",
  SITE_TOKENS.every((token) => EXPECTED[token.key] !== undefined),
  SITE_TOKENS.map((token) => token.key).join(", "),
);

ok(
  "键名互不重复",
  new Set(SITE_TOKENS.map((token) => token.key)).size === SITE_TOKENS.length,
);

section("认不出来的变量原样留着");

/*
  ⚠️ **不删、不换成空串。** 站主写错一个变量名时，界面上留着一个他没写过的
  `{site.typo}` 就是最好的提示；换成空串则表现为「我写的东西不见了」，
  而没有人会先怀疑是变量名写错了。
*/
ok(
  "不存在的变量原样留着",
  expandSiteTokens("你好 {site.nope} 世界", SENTINELS) ===
    "你好 {site.nope} 世界",
);

ok(
  "认得出的照常换、认不出的留着",
  expandSiteTokens("{site.title} / {site.nope}", SENTINELS) ===
    "TITLE_SENTINEL / {site.nope}",
);

section("多个变量与重复出现");

ok(
  "一段文本里多个变量都换掉",
  expandSiteTokens("{site.title} 与 {site.url}", SENTINELS) ===
    "TITLE_SENTINEL 与 URL_SENTINEL",
);

ok(
  "同一个变量出现两次都换掉",
  expandSiteTokens("{site.title}-{site.title}", SENTINELS) ===
    "TITLE_SENTINEL-TITLE_SENTINEL",
);

ok("没有变量的文本原样返回", expandSiteTokens("就是一句话", SENTINELS) === "就是一句话");
ok("空串安全", expandSiteTokens("", SENTINELS) === "");

section("⚠️ 正则元字符不要漏");

/*
  ⚠️ 变量名里有**点**。实现若用 `new RegExp(token.key)` 而不是 `split/join`，
  那个点会匹配任意字符 —— 于是 `{siteXtitle}` 也会被换掉，而那是站主没写的
  东西凭空变了。这一条钉住「点只匹配点」。
*/
ok(
  "{siteXtitle} 不会被当成 {site.title}",
  expandSiteTokens("{siteXtitle}", SENTINELS) === "{siteXtitle}",
);

ok(
  "{site_title} 不会被当成 {site.title}",
  expandSiteTokens("{site_title}", SENTINELS) === "{site_title}",
);

ok(
  "美元符号不会引发替换串的转义",
  expandSiteTokens("{site.title}", { ...SENTINELS, title: "$& 与 $1" }) ===
    "$& 与 $1",
);

section("标语与描述是两个");

/*
  ⚠️ 管理员特意点出的那一句：「slogan 和 描述是两个」。
  这条断言把「两个不同的来源」钉在变量这一层 —— 一个把两者接去同一个设置的
  实现，会在下面这一条上变成红的。
*/
ok(
  "{site.slogan} 与 {site.description} 取的不是同一个值",
  expandSiteTokens("{site.slogan}", SENTINELS) !==
    expandSiteTokens("{site.description}", SENTINELS),
);

section("别名");

ok("别名表不是空的（它是迁移的桥）", LEGACY_ALIASES.size > 0);

for (const [legacy, canonical] of LEGACY_ALIASES) {
  ok(
    `${legacy} 与新写法展开结果相同`,
    expandSiteTokens(legacy, SENTINELS) === expandSiteTokens(canonical, SENTINELS),
  );

  ok(
    `${canonical} 是真变量`,
    SITE_TOKENS.some((token) => token.key === canonical),
    canonical,
  );
}

section("这一段文本用了哪些变量");

const used = tokensUsedIn("{site.title} 与 {site.slogan}");

ok("数出了两个", used.length === 2, used.map((token) => token.key).join(", "));
ok("数出来的里面有 title", used.some((token) => token.key === "{site.title}"));

/*
  ⚠️ **判据是「文本里出现了哪些 key」，不是「展开前后一不一样」。**
  全部取值都是空串时，展开前后完全一样 —— 而后台若照那个判据去显示「变量没生效」，
  站主会去改一个其实完全正确的配置。
*/
ok(
  "取值全空时仍然数得出来",
  tokensUsedIn("{site.title}").length === 1,
);
ok(
  "取值全空时展开结果与原文相同（所以不能拿这个当判据）",
  expandSiteTokens("{site.title}", EMPTY_SITE_TOKEN_VALUES) === "",
);

ok("没有变量时数出空数组", tokensUsedIn("就是一句话").length === 0);
ok("别名也数得出来", tokensUsedIn("{site_name}").length === 1);

section("写错了的变量名");

ok(
  "认得出写错的变量名",
  unknownSiteTokensIn("你好 {site.titel}").includes("{site.titel}"),
);

ok(
  "认得出的不算写错",
  unknownSiteTokensIn("你好 {site.title}").length === 0,
);

ok(
  "别名不算写错",
  unknownSiteTokensIn("你好 {site_name}").length === 0,
);

ok(
  "同一处写错两次只报一次",
  unknownSiteTokensIn("{site.x} 与 {site.x}").length === 1,
);

ok(
  "文本里没有 {site.*} 时是空的",
  unknownSiteTokensIn("{year} 你好").length === 0,
);

/* -------------------------------------------------------------------------- */

console.log(`\n${pass} 条通过，${fail} 条失败。`);
process.exit(fail === 0 ? 0 : 1);
