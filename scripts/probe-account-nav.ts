/**
 * 前台用户中心导航的探针。
 *
 *   npx tsx scripts/probe-account-nav.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它防的是「加了一页忘了登记」与「高亮错了一项」
 * ══════════════════════════════════════════════════════════════════════════
 * 导航表是**纯数据**（`lib/account-nav.ts`），而它有两个消费方：桌面的侧边栏、
 * 移动端的列表页。两边共用同一个 `activeAccountItem()`，所以「当前是哪一项」
 * 只有一份判据 —— 这个探针就是钉住那一份。
 *
 * 另一条是**逐条对上磁盘上的路由**：导航里写了一个不存在的地址，界面不会报错，
 * 只会点进去 404；而反过来「有页面没进导航」则是一页谁也找不到的孤儿页。
 * 两种都长得像「一切正常」。
 *
 * ══════════════════════════════════════════════════════════════════════
 *  ⚠️ 地址那一半**从 `USER_CENTER_ROOT` 拼**，不在这里写第二遍
 * ══════════════════════════════════════════════════════════════════════
 * 这份探针上一版把路径写死成 `account/id/[uid]/<segment>`，而导航早已挪到
 * `/account/user-center/<segment>` —— 于是它一跑就崩在 ENOENT 上，而不是报一条
 * 失败。写死的那一半，永远是最后一个知道地址改了的。
 *
 * 不需要数据库、不需要服务器 —— 纯函数与文件系统，所以它进得了 CI。
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ACCOUNT_NAV,
  USER_CENTER_ROOT,
  accountNavHref,
  activeAccountItem,
} from "../src/lib/account-nav";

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

/** 用户中心那一段在磁盘上的目录。 */
const USER_CENTER_DIR = fileURLToPath(
  new URL("../src/app/(site)/account/user-center", import.meta.url),
);

/**
 * 这一项的页面在磁盘上存在吗。
 *
 * ⚠️ 缺目录时返回 `false`，**不抛**。上一版直接 `readdirSync`，于是在地址改过之后
 * 整个探针崩在 ENOENT 上 —— 那看起来像探针坏了，而不是像「有一条没对上」。
 * 「找不到」本来就该是这一节要报的那条失败。
 */
function hasPage(segment: string): boolean {
  const dir = join(USER_CENTER_DIR, segment);

  if (!existsSync(dir)) return false;

  return readdirSync(dir, { withFileTypes: true }).some(
    (entry) => entry.isFile() && entry.name === "page.tsx",
  );
}

/** 磁盘上那几段子目录（只有 `layout.tsx` 或没有 `page.tsx` 的不算）。 */
function segmentsOnDisk(): string[] {
  if (!existsSync(USER_CENTER_DIR)) return [];

  return readdirSync(USER_CENTER_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(USER_CENTER_DIR, name, "page.tsx")));
}

/** 拿一项真在表里的 segment 做样本，不写字面量。 */
const sample = ACCOUNT_NAV[0]?.segment ?? "";

/* -------------------------------------------------------------------------- */

section("① 表本身的形状");

ok("至少有一项", ACCOUNT_NAV.length > 0);
ok(
  "segment 不重复",
  new Set(ACCOUNT_NAV.map((item) => item.segment)).size === ACCOUNT_NAV.length,
);

for (const item of ACCOUNT_NAV) {
  ok(`${item.label}：有 label`, item.label.trim().length > 0);
  ok(`${item.label}：有 description（移动端那一行靠它）`, item.description.trim().length > 0);
  ok(
    `${item.label}：segment 不带斜杠、不含 uid`,
    !item.segment.startsWith("/") && !item.segment.includes("/"),
    `拿到 "${item.segment}"`,
  );
}

/* -------------------------------------------------------------------------- */

section("② 导航与磁盘逐条对上（双向）");

for (const item of ACCOUNT_NAV) {
  ok(
    `「${item.label}」在磁盘上有一页`,
    hasPage(item.segment),
    `找的是 ${USER_CENTER_ROOT}/${item.segment}/page.tsx`,
  );
}

/*
  ⚠️ 反方向那一条才是这一节真正的价值。

  加页面谁都记得，**删页面时忘了从导航里摘掉**也一样容易 —— 而后者不会报错，
  只会留一个点进去 404 的入口。这一条以前只是文件头里的一句承诺，没人实现。
*/
for (const segment of segmentsOnDisk()) {
  ok(
    `磁盘上的 ${segment} 在导航里登记过`,
    ACCOUNT_NAV.some((item) => item.segment === segment),
  );
}

/* -------------------------------------------------------------------------- */

section("③ 拼地址：只有一处拼，拼法要对");

ok("根地址不含尾部斜杠", USER_CENTER_ROOT === "/account/user-center", USER_CENTER_ROOT);
ok("空 segment 得到根地址", accountNavHref("") === USER_CENTER_ROOT);
ok(
  "带 segment 的地址对",
  accountNavHref(sample) === `${USER_CENTER_ROOT}/${sample}`,
  accountNavHref(sample),
);
/*
  ⚠️ 用户中心是**自己的** —— 地址里没有 uid，所以没有可以填别人编号的位置。
  这一条钉的是「哪天有人又给它加上 /<uid>」。
*/
ok(
  "地址里不含 uid",
  ACCOUNT_NAV.every((item) => !accountNavHref(item.segment).includes("uid")),
);

/* -------------------------------------------------------------------------- */

section("④ 高亮判据（含两种边界）");

ok("正好落在某一项上", activeAccountItem(accountNavHref(sample)) === sample);
ok(
  "子地址也算在这一项里",
  activeAccountItem(`${accountNavHref(sample)}/deeper`) === sample,
);
ok("用户中心的根不点亮任何一项", activeAccountItem(USER_CENTER_ROOT) === null);
/*
  ⚠️ 这一条就是当年 `lib/nav.ts` 里那个 `isLinkActive` 要修的问题：
  裸 `startsWith` 会让 `/profile-archive` 点亮「个人信息」——
  两个不同的页面高亮成同一个，而界面上看不出哪里错了。
*/
ok(
  "前缀相同但不同的项不误点亮",
  activeAccountItem(`${accountNavHref(sample)}-archive`) === null,
);
/*
  ⚠️ 公开主页那一族**不该**点亮用户中心的任何一项。

  它们是两族页面（见 `project-handbook.md` 那一节），前缀本来就不同 —— 这一条钉
  的是「哪天有人把用户中心又嵌回 `id/[uid]` 下面」。
*/
ok(
  "公开主页的地址不点亮任何一项",
  activeAccountItem("/account/id/100000001") === null,
);

/* -------------------------------------------------------------------------- */

const total = pass + fail;
console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);

process.exit(fail === 0 ? 0 : 1);
