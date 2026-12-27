/**
 * 自定义前台路径的探针。
 *
 *   npx tsx scripts/probe-site-paths.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它防的是「占用检查悄悄漏掉一处」
 * ══════════════════════════════════════════════════════════════════════════
 * 这套东西的全部价值在于「站主填的地址不会与既有页面撞」。而它失效的方式**完全
 * 静默**：站主把自己的页面设成 `/posts`，保存成功，然后在生产上发现那个地址是
 * 文章列表。没有任何一步会报错。
 *
 * 所以这个探针不测「函数返回了 true」，它测三件具体的事：
 *
 * 1. **形状规则挡住了该挡的。** 逐条钉住每一类非法写法 —— 少一条，
 *    站主就能填出一个路由解析不了的地址。
 * 2. **三种撞法都查得出来。** 尤其是「落在一条动态路由的地址空间里」
 *    （候选 `/posts/hello` 对已有 `/posts/[slug]`）—— 那一条最容易漏，
 *    而漏掉的后果是**页面永远打不开**，两边的配置看起来却都没错。
 * 3. **保留前缀清单与磁盘一致。** `SITE_ROUTES` 由 `pnpm check:routes` 强制保持
 *    完整，但 `RESERVED_PREFIXES`（`/api`、`/uploads` …）是人工列的 ——
 *    它是这套东西里唯一可能过期的部分。**本节对着 `src/app` 下的 `route.ts`
 *    与 `sitemap.ts` 反向核一遍**：磁盘上有一个路由处理器而清单里没有，
 *    就报红。没有这一节，那份清单就只是一句承诺。
 *
 * 不连库、不起服务器：`lib/site-paths.ts` 是纯函数 + 一次目录扫描。
 */

import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { SETTINGS } from "../src/lib/settings/registry";
import {
  checkPathAvailability,
  collidesWith,
  codepaths,
  MAX_PATH_DEPTH,
  PATH_SLOTS,
  pathSlot,
  RESERVED_PREFIXES,
  slotsForOwner,
  validatePathShape,
} from "../src/lib/site-paths";

const APP_DIR = fileURLToPath(new URL("../src/app", import.meta.url));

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

section("形状：合法写法一个都不能被挡");

for (const good of [
  "/links",
  "/friends",
  "/my-links",
  "/my_links",
  "/友链",
  "/links2",
  "/a/b",
  "/a/b/c",
]) {
  ok(
    `${good} 通过`,
    validatePathShape(good) === null,
    validatePathShape(good) ?? "",
  );
}

section("形状：非法写法一个都不能漏");

for (const [bad, why] of [
  ["", "空"],
  ["/", "站点根"],
  ["links", "没有前导斜杠"],
  ["/links/", "尾斜杠"],
  ["/a//b", "连续斜杠"],
  ["/Links", "大写"],
  ["/my links", "空格"],
  ["/a.b", "点"],
  ["/a/b/c/d", `超过 ${MAX_PATH_DEPTH} 层`],
  ["/[slug]", "方括号"],
] as const) {
  ok(`${why}（${JSON.stringify(bad)}）被拒`, validatePathShape(bad) !== null);
}

section("撞法一：一样");

ok("候选取了 /posts 会被查出来", checkPathAvailability("/posts") !== null);
ok("候选取了 /essays 会被查出来", checkPathAvailability("/essays") !== null);
ok("候选取了 /trice 会被查出来", checkPathAvailability("/trice") !== null);
ok("候选取了 /gallery 会被查出来", checkPathAvailability("/gallery") !== null);
ok("候选取了 /dashboard 会被查出来", checkPathAvailability("/dashboard") !== null);
ok("候选取了 /account 会被查出来", checkPathAvailability("/account") !== null);
ok("候选取了 /oobe 会被查出来", checkPathAvailability("/oobe") !== null);
ok("候选取了 / 被拒", checkPathAvailability("/") !== null);

/*
  ⚠️ **本节的重点。** 候选取了一个「看起来没人用」的地址，而它其实落在一条
  动态路由的地址空间里 —— `/posts/[slug]` 会先接住它，然后查库查不到、返回 404。
  表现是**站主的页面永远打不开**，而两边配置看起来都没错。
*/
section("撞法二：落在一条动态路由的地址空间里");

ok(
  "/posts/hello 被 /posts/[slug] 挡住",
  checkPathAvailability("/posts/hello") !== null,
);
ok(
  "/essays/anything 被 /essays/[slug] 挡住",
  checkPathAvailability("/essays/anything") !== null,
);
ok(
  "/trice/abc 被 /trice/[id] 挡住",
  checkPathAvailability("/trice/abc") !== null,
);
ok(
  "/essays/topic/x 被 /essays/topic/[slug] 挡住",
  checkPathAvailability("/essays/topic/x") !== null,
);
ok(
  "/categories/tech 被 /categories/[slug] 挡住",
  checkPathAvailability("/categories/tech") !== null,
);

/** 逐段比较本身也要对 —— 它是上面那几条的底座。 */
ok(
  "collidesWith 认得出动态段",
  collidesWith("/posts/hello", "/posts/[slug]"),
);
ok(
  "collidesWith 不误伤同层的另一个静态段",
  !collidesWith("/posts", "/essays/[slug]"),
);
ok(
  "collidesWith 不把不同深度判成撞",
  !collidesWith("/posts/hello", "/posts"),
);

section("撞法三：系统保留的地址空间");

for (const bad of [
  "/api",
  "/api/anything",
  "/uploads",
  "/uploads/2026/a.png",
  "/ice-img",
  "/rss.xml",
  "/.well-known",
  "/_next",
  "/favicon.ico",
]) {
  ok(`${bad} 被拒`, checkPathAvailability(bad) !== null);
}

/*
  ⚠️ 保留前缀判的是「落在它下面」，不是「等于它」。这两条就是那个区别 ——
  少了它们，`/api/foo` 会被放行，而它整个落在 `/api` 下面。
*/
ok(
  "落在一个保留前缀下面也算被占（不是只判相等）",
  checkPathAvailability("/api/foo") !== null,
);

section("干净的地址能过");

for (const good of ["/links", "/friends", "/友链", "/my/cool/links"]) {
  ok(
    `${good} 可用`,
    checkPathAvailability(good) === null,
    checkPathAvailability(good) ?? "",
  );
}

section("槽位注册表");

ok("至少注册了一个槽位", PATH_SLOTS.length > 0);

const ids = PATH_SLOTS.map((slot) => slot.id);
ok("槽位 id 不重复", new Set(ids).size === ids.length);

for (const slot of PATH_SLOTS) {
  /*
    ⚠️ `owner` 是 id 的前缀。这条不是为了好看 —— 后台要按功能把槽位列出来
    （「Linker」那一组下面有哪些位置），而分组靠的就是这个前缀。
  */
  ok(
    `${slot.id} 的 id 落在 owner (${slot.owner}) 前缀下`,
    slot.id.startsWith(`${slot.owner}.`),
  );

  ok(`${slot.id} 有默认地址`, slot.defaultPath !== "");

  /*
    ⚠️ **默认地址本身必须是可用的。** 一个默认就撞车的槽位意味着：站主从没配过它，
    而它已经坏了 —— 那是这套东西最难发现的一种失效（「我什么都没改啊」）。
  */
  ok(
    `${slot.id} 的默认地址 ${slot.defaultPath} 不与代码占的地址相撞`,
    checkPathAvailability(slot.defaultPath) === null,
    checkPathAvailability(slot.defaultPath) ?? "",
  );

  ok(
    `${slot.id} 的默认地址形状合法`,
    validatePathShape(slot.defaultPath) === null,
    validatePathShape(slot.defaultPath) ?? "",
  );

  ok(
    `${slot.id} 查得回来`,
    pathSlot(slot.id)?.id === slot.id,
  );

  ok(
    `${slot.id} 按 owner 分得出来`,
    slotsForOwner(slot.owner).some((item) => item.id === slot.id),
  );

  /*
    ⚠️ **槽位声明的设置键必须真的存在。**

    不存在的话，`getSlotPath()` 会安安静静地拿到 fallback、返回 `defaultPath` ——
    于是站主在后台改了地址**没有任何效果**，而两边看起来都完全正常：
    设置存进去了、槽位也读了、就是读的不是同一个键。

    这正是 `PathSlot.settingKey` 显式写出来（而不是从 id 推）时要付的那笔学费，
    所以这一条要单独钉住。
  */
  ok(
    `${slot.id} 的设置键 ${slot.settingKey} 在注册表里`,
    SETTINGS.some((descriptor) => descriptor.key === slot.settingKey),
    slot.settingKey,
  );
}

section("槽位之间不会互相撞");

const slotDefaults = PATH_SLOTS.map((slot) => slot.defaultPath);

for (const slot of PATH_SLOTS) {
  const others = PATH_SLOTS.filter((item) => item.id !== slot.id).map(
    (item) => item.defaultPath,
  );

  ok(
    `${slot.id} 的默认地址与别的槽位不撞`,
    checkPathAvailability(slot.defaultPath, { takenBySlots: others }) === null,
  );
}

ok("两个槽位的默认地址互不相同", new Set(slotDefaults).size === slotDefaults.length);

section("改回原样不算冲突");

/*
  ⚠️ 站主把槽位点开、什么都不改、直接保存 —— 那是常见操作，而「自己与自己撞」
  会让它报一句「已经被占用了」。判据是 `ownCurrentPath` 被排除掉。
*/
ok(
  "把槽位设成它自己当前的值，不算撞",
  checkPathAvailability("/links", {
    takenBySlots: ["/links"],
    ownCurrentPath: "/links",
  }) === null,
);

ok(
  "但它仍然能被**别的**槽位挡住",
  checkPathAvailability("/links", {
    takenBySlots: ["/links"],
    ownCurrentPath: "/friend-links",
  }) !== null,
);

/* -------------------------------------------------------------------------- */
/* 与磁盘核对                                                                  */
/* -------------------------------------------------------------------------- */

section("★ 保留前缀清单与磁盘一致");

/**
 * 递归找出 `src/app` 下所有 `route.ts` / `sitemap.ts`，还原成路由模式。
 *
 * 路由组 `(...)` 在 URL 上不占段，剥掉 —— 与 `scripts/check-routes.ts` 同一套规则。
 */
function findHandlerRoutes(dir: string): string[] {
  const found: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      found.push(...findHandlerRoutes(full));
      continue;
    }

    if (entry.name !== "route.ts" && entry.name !== "sitemap.ts") continue;

    /*
      ⚠️ 两种文件的地址推导**不一样**，第一版把两者当成一种，于是
      `src/app/sitemap.ts` 被算成了 `/`（它所在的目录是 `app` 本身）——
      探针因此报出「磁盘上的 / 没被覆盖」，而那是一个假报警，会让人去改一份
      正确的清单。

        `xxx/route.ts`   → 目录就是地址（`rss.xml/route.ts` → `/rss.xml`）
        `sitemap.ts`     → 文件名决定地址（→ `/sitemap.xml`）
    */
    const segments = relative(APP_DIR, full)
      .split(sep)
      .slice(0, -1)
      // 路由组不占 URL 段。
      .filter((segment) => !(segment.startsWith("(") && segment.endsWith(")")));

    if (entry.name === "sitemap.ts") segments.push("sitemap.xml");

    found.push(`/${segments.join("/")}`);
  }

  return found;
}

const handlerRoutes = findHandlerRoutes(APP_DIR);

ok(
  `扫到了路由处理器（${handlerRoutes.length} 个）`,
  handlerRoutes.length > 0,
  handlerRoutes.join(", "),
);

/**
 * 一条路由处理器是不是已经落在某个被占的地址空间里。
 *
 * ⚠️ **两个来源都要查，不能只看保留前缀。** 有些 `route.ts` 本来就长在一个页面
 * 下面 —— `/dashboard/identity/security/audit/export` 就是：它的地址空间由
 * `SITE_ROUTES` 里的 `/dashboard/...` 覆盖着。第一版只看 `RESERVED_PREFIXES`，
 * 于是把它报成「没被覆盖」—— 那也是一个假报警。
 *
 * 判据与 `checkPathAvailability()` 保持一致：**相等，或者落在它下面**。
 */
function isCovered(route: string): boolean {
  const spaces = [...RESERVED_PREFIXES, ...codepaths()];

  return spaces.some(
    (space) => route === space || route.startsWith(`${space}/`),
  );
}

for (const route of handlerRoutes) {
  /*
    ⚠️ 本节的那一条断言。磁盘上有一个 `route.ts`，而没有任何地址空间覆盖它 ——
    那么站主可以把自定义页面设到那儿去，请求被那个处理器抢先接住，
    而**两边都不会报错**。
  */
  ok(`磁盘上的 ${route} 落在某个被占的地址空间里`, isCovered(route));
}

/*
  反向：清单里有、磁盘上没有的（Next 内置的那几个除外）。
  只报不做断言 —— `/_next`、`/favicon.ico` 这些本来就不在 `src/app` 下。
*/
const builtinOnly = ["/_next", "/favicon.ico", "/robots.txt", "/manifest.webmanifest"];

const stale = RESERVED_PREFIXES.filter(
  (prefix) =>
    !builtinOnly.includes(prefix) &&
    !handlerRoutes.some(
      (route) => route === prefix || route.startsWith(`${prefix}/`),
    ),
);

ok(
  "清单里没有指向不存在处理器的条目（Next 内置的除外）",
  stale.length === 0,
  stale.join(", "),
);

section("占用来源确实接在 check:routes 那张表上");

/*
  ⚠️ 这一条钉的是「占用判据没有自己的表」那件事。若哪天有人把 `codepaths()`
  改成读一张新表，这条断言就会因为「站点自己的页面不在里面」而变红。
*/
const known = codepaths();
ok("占用来源里有站点自己的页面", known.includes("/posts") && known.includes("/essays"));
ok("占用来源里有保留前缀", known.includes("/api"));

/*
  ⚠️ **通配路由必须不在占用来源里。**

  它匹配任意一层或多层地址，所以一旦被算进去，**每一个候选地址都会被判成已占用**，
  站主一条都存不进去 —— 而这在代码里看不出来：`SITE_ROUTES` 里多一行、
  `codepaths()` 原样返回，两处都正常。

  这个洞是真实发生过的：加通配路由那一次，本节上面六条断言当场变红。
  这一条把它钉住，免得下次有人「顺手把过滤去掉」。
*/
ok(
  "通配路由不在占用来源里（否则每个地址都会被判成已占用）",
  !known.includes("/[...path]"),
  known.filter((pattern) => pattern.includes("[")).join(", "),
);

/*
  反向证据：**所有槽位的默认地址都可用**这一条已经在上面查过了 ——
  它正是「通配路由被算进去」时最先变红的那几条之一。
*/

/* -------------------------------------------------------------------------- */

console.log(`\n${pass} 条通过，${fail} 条失败。`);
process.exit(fail === 0 ? 0 : 1);
