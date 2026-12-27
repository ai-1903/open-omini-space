/**
 * 「更新日志」左侧目录那一条链路的探针。
 *
 *   npx tsx scripts/probe-changelog-toc.tsx
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是几件「坏了不会报错」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**目录里的每一条都指向一个真实存在的版本块。** 目录的 `href` 与正文的 `id` 由
 *     `changelogAnchor()` 一处算出来，而它们是**同一个字符串的两个方向** —— 只要有人
 *     在其中一边自己拼一遍，点了没反应或者跳到别处，而页面上看起来一切正常。
 *
 * 二、**那两个数必须相等**：`changelog-toc.tsx` 的 `READ_LINE`（高亮判据的那条线）与
 *     `changelog-view.tsx` 里版本块上的 `scroll-mt`（原生锚点跳转的落点）。两者描述
 *     的是同一件事的两面 —— 「跳过去之后该块停在哪儿」与「停在哪儿才算当前版本」。
 *     不相等时点目录会高亮到上一版，不报错。
 *
 * 三、**那条线要在后台顶栏之下。** 顶栏是 `sticky top-0`，高 `3.5rem`（开发模式
 *     `6rem`）。阅读线若落在顶栏里面，当前版本的高亮会被顶栏盖住 —— 而且只在开发模式下
 *     才明显，正常模式下看不出来。
 *
 * 四、**版本号不能撞锚点。** 版本号是站主自己定的字符串，哪天出现两个只差一点的写法，
 *     撞出来的 id 会让第二个版本永远高亮不到。
 *
 * 五、载荷里的条目认得出的收下、认不出的丢掉，而且只丢出错的一条。半对不对的一份
 *     最危险：画出来的日志表面上正常，只是少一条，而界面上看不出来。
 *
 * ⚠️ 这个探针**不需要数据库**，只读源码与常量。
 */

import * as fs from "node:fs";
import * as path from "node:path";

import { createElement } from "react";
import { renderToString } from "react-dom/server";

import { ChangelogView } from "../src/components/dashboard/changelog-view";
import {
  CHANGELOG,
  changelogAnchor,
  coerceChangelogEntries,
} from "../src/lib/changelog";

const ROOT = path.join(import.meta.dirname, "..");
const TOC_FILE = "src/components/dashboard/changelog-toc.tsx";
const PANEL_FILE = "src/components/dashboard/changelog-view.tsx";
const SHELL_FILE = "src/components/dashboard/dashboard-shell.tsx";

/** 浏览器的根字号。项目的 `globals.css` 没有改过它，所以 `rem` 换算就是这个数。 */
const ROOT_FONT_PX = 16;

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

function read(file: string): string {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

/** 从源码里抽一个数。抽不到就抛 —— 静默给一个默认值会让探针变成同义反复。 */
function numberFrom(source: string, pattern: RegExp, what: string): number {
  const match = source.match(pattern);
  if (!match?.[1]) throw new Error(`抽不到${what}：${pattern}`);
  return Number(match[1]);
}

/* -------------------------------------------------------------------------- */

function main(): void {
  const tocSource = read(TOC_FILE);
  const panelSource = read(PANEL_FILE);
  const shellSource = read(SHELL_FILE);

  /* ------------------------------ 锚点本身 ------------------------------ */

  section("① 版本号的锚点");

  const anchors = CHANGELOG.map((release) => changelogAnchor(release.version));

  ok("每条锚点都非空", anchors.every((id) => id.length > 0));
  ok(
    "**没有两个版本撞同一个锚点**",
    new Set(anchors).size === anchors.length,
    `${anchors.length} 版，${new Set(anchors).size} 个不同的锚点`,
  );

  /* ------------------------------ 渲染 ------------------------------ */

  section("② 目录与正文对得上");

  const html = renderToString(
    createElement(ChangelogView, { releases: CHANGELOG }),
  );
  const ids = html.match(/id="release-[^"]*"/g) ?? [];
  const hrefs = html.match(/href="#release-[^"]*"/g) ?? [];

  ok(
    "每个版本都渲染出一个锚点",
    ids.length === CHANGELOG.length,
    `${ids.length} 个锚点，CHANGELOG 有 ${CHANGELOG.length} 版`,
  );
  ok(
    "目录里每个版本都有一条",
    hrefs.length === CHANGELOG.length,
    `${hrefs.length} 条链接`,
  );

  /*
    逐条比对，而不是只比数量 —— 数量相等但内容错位是可能的（比如两边用了不同的
    前缀函数），而那种情况只看数量发现不了。
  */
  const idSet = new Set(ids.map((attr) => attr.slice(4, -1)));
  const missing = hrefs
    .map((attr) => attr.slice(7, -1))
    .filter((id) => !idSet.has(id));

  ok(
    "**目录里每一条都指到一个真实存在的锚点**",
    missing.length === 0,
    missing.slice(0, 3).join(" / "),
  );

  /* ------------------------------ 那两个数 ------------------------------ */

  section("③ 阅读线与跳转落点是同一个数");

  const readLine = numberFrom(tocSource, /const READ_LINE = (\d+);/, "READ_LINE");
  const scrollMtRem = numberFrom(
    panelSource,
    /scroll-mt-\[([\d.]+)rem\]/,
    "版本块上的 scroll-mt",
  );
  const scrollMtPx = scrollMtRem * ROOT_FONT_PX;

  console.log(`  阅读线 ${readLine}px，跳转落点 ${scrollMtPx}px（${scrollMtRem}rem）`);

  ok(
    "**两者相等**（不等时点目录会高亮到上一版，而且不报错）",
    readLine === scrollMtPx,
    `${readLine} vs ${scrollMtPx}`,
  );

  /*
    顶栏的高度现在是运行时量出来的（`measuredHeaderHeight ?? fallbackHeaderHeight`），
    所以此处能断言的是兜底值 —— 取两档里较高的一档。原先是直接抽 `headerHeight`
    所在行上的两个常量，2026-09-20 顶栏改成测量之后该行不再存在，断言随之变红。

    本条盖不住所有情形：真实高度由浏览器量，比兜底值更高时此处看不出来。保留本条
    的理由是兜底值一旦被人调小、而阅读线没跟着动，症状（高亮被顶栏盖住）只在开发
    模式下出现，很难被发现。
  */
  const fallbackHeights = [
    ...shellSource.matchAll(
      /fallbackHeaderHeight = devMode \? "([\d.]+)rem" : "([\d.]+)rem"/g,
    ),
  ].flatMap((m) => [Number(m[1]) * ROOT_FONT_PX, Number(m[2]) * ROOT_FONT_PX]);

  ok(
    "抽得到顶栏高度的两档兜底值",
    fallbackHeights.length === 2,
    fallbackHeights.join(" / "),
  );

  const tallestHeader = Math.max(...fallbackHeights);
  ok(
    "阅读线落在最高的兜底高度之下（否则高亮会被顶栏盖住）",
    readLine > tallestHeader,
    `阅读线 ${readLine}px，最高兜底 ${tallestHeader}px`,
  );

  checkEntries();
}

/**
 * 载荷里 `entries` 的收敛。
 *
 * 校验的第一道在写入侧（激活服务器保存管理员粘贴的内容时），此处是端侧的兜底 ——
 * 所以判据只有一条：认不出的条目丢掉，只丢出错的一条，不为整份失败。每条断言都在问
 * 「给一条坏的，会不会安静地画出一份半对不对的日志」，属于很难发现的错。
 */
function checkEntries(): void {
  section("四、载荷条目的收敛");

  const good = [
    {
      version: "0.20.9-rc.1",
      date: "2026-09-25",
      summary: "更新日志改从远端取。",
      changes: { added: ["甲", "乙"], improved: [], fixed: ["丙"] },
    },
  ];

  const parsed = coerceChangelogEntries(good);

  ok("合法的一条收得下", parsed.length === 1, String(parsed.length));
  ok("版本号原样保留", parsed[0]?.version === "0.20.9-rc.1", parsed[0]?.version);
  ok("条目保留", parsed[0]?.changes.added?.length === 2);
  ok("摘要保留", parsed[0]?.summary === "更新日志改从远端取。");
  ok(
    "空的一类不落键（落一个空数组会渲染出空标题）",
    parsed[0]?.changes.improved === undefined,
  );

  ok("载荷不是数组时给空数组", coerceChangelogEntries({ version: "1.0.0" }).length === 0);
  ok("载荷是空数组时给空数组", coerceChangelogEntries([]).length === 0);
  ok("载荷是 null 时给空数组", coerceChangelogEntries(null).length === 0);

  ok(
    "缺版本号的一条被丢掉（否则目录里会多一个点了没反应的条目）",
    coerceChangelogEntries([{ date: "2026-09-25", summary: "无版本号" }]).length === 0,
  );

  const unknownCategory = coerceChangelogEntries([
    {
      version: "1.0.0",
      date: "2026-09-25",
      summary: "未知分类",
      changes: { added: ["甲"], 未知: ["乙"] },
    },
  ]);

  ok(
    "认不出的分类键被丢掉",
    Object.keys(unknownCategory[0]?.changes ?? {}).join() === "added",
    Object.keys(unknownCategory[0]?.changes ?? {}).join(),
  );

  const mixed = coerceChangelogEntries([...good, null, "坏的一条", 42]);

  ok(
    "一条坏的只丢该条，好的照常留下",
    mixed.length === 1,
    String(mixed.length),
  );
}

/* -------------------------------------------------------------------------- */

/**
 * ⚠️ 退出守卫。
 *
 * 异步探针如果因为某个不 settle 的 promise 提前退出，表现是退出码 0、摘要不打印、
 * 后面一条断言都没跑 —— 看起来是通过。这个钩子把那种情况判成失败。
 */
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
