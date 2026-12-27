/**
 * 内测反馈面板「构建期剔除」的探针。
 *
 *   npx tsx scripts/probe-insider-panel.ts
 *
 * 读源码，不连库、不走网。
 *
 * 为什么读源码而不是读产物
 *
 * 真正要证明的是「正式版产物里没有面板代码」，只有构建一次才验得了（做法记在
 * 任务 B1 里：两个产物对照 grep）。本探针验的是判据有没有写对。缺失时，一次
 * 「把闸写漏了一个页面」的改动要到很久以后才被发现，而问世时早已发出去过。
 * 与 probe-settings-lock.ts 读注册表源码是同一条做法。
 *
 * 钉四件事：
 *   1. APPS 里的 FeedBack 项是按 IS_INSIDER 展开的，不是无条件加进去的；
 *   2. 面板的每一个页面都调了闸；
 *   3. 对照：面板之外的页面没有调，证明第 2 条不是恒真；
 *   4. 侧边栏七项与管理员给的清单一致。
 */

import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}`);
  }
}

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const shell = read("src/lib/app-shell.ts");

/*
  FEEDBACK 声明的原文。下面几条断言都要在范围内找东西，所以必须先把边界圈出来：
  直接对整份文件做懒惰匹配会穿到后面 Live Text 的声明上去，于是「FeedBack 没有
  enabledSettingKey」一条会在 Live Text 含该键时误判成失败。
*/
const feedbackBlock =
  /const FEEDBACK: AppShell = \{([\s\S]*?)\n\};/.exec(shell)?.[1] ?? "";
const PANEL_ROOT = path.join(ROOT, "src/app/dashboard/feedback");

console.log("\n一、APPS 里那一项必须是展开的");
{
  ok(
    "按 IS_INSIDER 展开",
    /\.\.\.\(IS_INSIDER \? \[FEEDBACK\] : \[\]\)/.test(shell),
  );
  ok(
    "不是无条件列进去",
    !/export const APPS[^;]*\[LINKER, LIVE_TEXT, FEEDBACK\]/.test(shell),
  );
  ok("圈得出 FEEDBACK 声明", feedbackBlock.length > 0);
  ok(
    "声明里没有 enabledSettingKey —— 产物归属不是站主开关",
    !/enabledSettingKey/.test(feedbackBlock),
  );
  ok(
    "入口锚点是设置那一项",
    /after: "\/dashboard\/settings"/.test(feedbackBlock),
  );
}

console.log("\n二、每一个页面都要过那道闸");
{
  const pages: string[] = [];
  for (const entry of readdirSync(PANEL_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(PANEL_ROOT, entry.name, "page.tsx");
    if (existsSync(file)) pages.push(entry.name);
  }

  ok("找得到七个子页面", pages.length === 7);
  ok("根页面也在", existsSync(path.join(PANEL_ROOT, "page.tsx")));

  const missing = pages.filter(
    (name) =>
      !/requireInsiderChannel\(\)/.test(
        read(`src/app/dashboard/feedback/${name}/page.tsx`),
      ),
  );

  ok(
    `子页面全都调了闸（缺 ${missing.length} 个）`,
    missing.length === 0,
  );

  ok(
    "根页面也调了闸",
    /requireInsiderChannel\(\)/.test(read("src/app/dashboard/feedback/page.tsx")),
  );
}

console.log("\n三、对照：闸不是到处都有");
{
  /*
    少了一组对照组，上面几条在「requireInsiderChannel 被写进所有页面」时也会通过，
    而满盘通过说明不了任何事。挑一个确定不该有闸的页面来比。
  */
  const control = read("src/app/dashboard/page.tsx");

  ok("后台概览页没有调闸", !/requireInsiderChannel\(\)/.test(control));
}

console.log("\n四、侧边栏七项");
{
  const block = feedbackBlock;

  /*
    只在 nav 段落里数，不对整份 FEEDBACK 声明数。

    块里除七项之外还写着 App 名与落地页的标签。从前落地页叫「FeedBack」，与 App 名同名，
    于是「滤掉 FeedBack」一步顺带滤掉两条。2026-09-20 落地页改名「账户」，滤不掉了，
    七项就数成了八项，而七项本身一项都没多。所以先把 nav 段落切出来再数。
  */
  const navBlock = /nav: \[([\s\S]*)\n  \],/.exec(block)?.[1] ?? "";
  const navLabels = [...navBlock.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);

  ok("nav 段落认得出来", navBlock !== "");

  const expected = [
    "最近活动",
    "新闻",
    "全部提交",
    "收件箱",
    "草稿",
    "已提交",
    "新的反馈",
  ];

  ok(`七项都在（实际 ${navLabels.length} 项）`, navLabels.length === 7);
  ok(
    "顺序与管理员给的清单一致",
    JSON.stringify(navLabels) === JSON.stringify(expected),
  );
  ok(
    "路径都在这片地址空间之下",
    [...navBlock.matchAll(/href: "([^"]+)"/g)]
      .map((m) => m[1])
      .every((h) => h.startsWith("/dashboard/feedback/")),
  );

  /*
    落地页一项也得在同一个地址空间里，且不再叫「FeedBack」。落地页现在叫「账户」，
    与 App 名分开，否则侧边栏会连着出现两行同名条目。
  */
  const homeLabel = /home: \{ href: "([^"]+)", label: "([^"]+)"/.exec(block);

  ok("落地页在同一个地址空间里", (homeLabel?.[1] ?? "").startsWith("/dashboard/feedback"));
  ok("落地页不叫 FeedBack（App 名不与条目混用）", (homeLabel?.[2] ?? "") !== "FeedBack");
  ok("落地页带图标", /home: \{ href: "[^"]+", label: "[^"]+", icon: "[^"]+" \}/.test(block));
}

console.log(`\n${"─".repeat(60)}`);
console.log(fail === 0 ? `全部通过（${pass} 项）` : `失败 ${fail} 项，通过 ${pass} 项`);
process.exit(fail === 0 ? 0 : 1);
