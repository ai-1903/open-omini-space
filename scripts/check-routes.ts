/**
 * 校验 `src/app` 下的每个 `page.tsx` 都在 `src/lib/site-routes.ts` 里被分类过。
 *
 *   pnpm check:routes
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个脚本防的是「静默漏页」
 * ══════════════════════════════════════════════════════════════════════════
 * `sitemap.ts` 列出公开页面，而漏掉一个页面的 sitemap 与一份完整的 sitemap **长得完全
 * 一样** —— 没有人会去数搜索引擎拿到了多少条。所以「新加的页面没被收录」可以存在几个
 * 月不被发现，直到某天有人奇怪为什么搜索里找不到它。
 *
 * 这里的做法是把那个沉默变成一次报错：扫描负责发现，`SITE_ROUTES` 负责裁定，两者
 * 必须**逐条对上**。两个方向都要查 ——
 *
 *   有文件、表里没有  → 新页面没被分类，sitemap 可能漏了它
 *   表里有、没有文件  → 页面删了而表没跟着改，留下一条僵尸条目
 *
 * 第二个方向看起来只是洁癖，其实是这张表能长期可信的原因：一条指向不存在页面的记录
 * 会让「表就是事实」这个前提失效，而失效之后，第一个方向查出来的「缺失」也就没人敢
 * 当真了。
 */

import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative, sep } from "node:path";

import { AI_ROUTE_ENTRIES } from "../src/lib/ai-routes";
import { AI_MODULE } from "../src/lib/channel";
import { SITE_ROUTES } from "../src/lib/site-routes";

const APP_DIR = fileURLToPath(new URL("../src/app", import.meta.url));

/**
 * `page.tsx` 的两种后缀。
 *
 * 携带 AI 模块时 AI 页面写作 `page.ai.tsx`，两种后缀都算页面；不携带时后缀不入
 * `pageExtensions`（见 `next.config.ts`），AI 页面文件不参与构建，扫描也不该看见
 * 两项 —— 判据与构建保持同一处来源，见文件末尾的比对段。
 */
const PAGE_FILE_NAMES: readonly string[] = AI_MODULE
  ? ["page.tsx", "page.ai.tsx"]
  : ["page.tsx"];

/** 递归找出所有页面文件的绝对路径。 */
function findPages(dir: string): string[] {
  const found: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findPages(full));
    else if (PAGE_FILE_NAMES.includes(entry.name)) found.push(full);
  }

  return found;
}

/**
 * 一个 `page.tsx` 的磁盘路径 → 它对应的路由模式。
 *
 * 两处容易写错：
 *
 *   - **路由组要剥掉。** `(site)` 这样的目录只在源码里分文件用，URL 上不占任何一段。
 *     不剥的话会得到 `/(site)/posts`，一条永远对不上的记录。
 *   - **动态段照原样保留。** `[slug]` 就是路由模式的一部分，不做任何还原 —— 把
 *     `/posts/[slug]` 猜成某个具体地址是**数据层**的事（要知道库里有哪些文章），
 *     不是路径推导能做的。
 */
function routeForFile(file: string): string {
  const segments = relative(APP_DIR, file)
    .split(sep)
    // 最后一段是 `page.tsx` 自己，不占 URL。
    .slice(0, -1)
    // 路由组：`(site)`、`(marketing)` 之类。
    .filter((segment) => !/^\(.*\)$/.test(segment));

  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
}

/* -------------------------------------------------------------------------- */

/*
  不携带 AI 模块时，表里四条 AI 页面要一并摘掉再比：路由表按 import 组装，构建期
  的别名把 `lib/ai-routes.ts` 换成桩，四条地址在产物里并不存在。两个方向因此仍逐条
  对得上，而不是靠「AI 地址允许缺失」一类豁免放行。
*/
const conditionalRoutes = new Set<string>(
  AI_MODULE ? [] : Object.keys(AI_ROUTE_ENTRIES),
);

const onDisk = new Set(findPages(APP_DIR).map(routeForFile));
const declared = new Set(
  Object.keys(SITE_ROUTES).filter((route) => !conditionalRoutes.has(route)),
);

const undeclared = [...onDisk].filter((route) => !declared.has(route)).sort();
const missing = [...declared].filter((route) => !onDisk.has(route)).sort();

console.log(`扫描到 ${onDisk.size} 个页面，路由表里有 ${declared.size} 条。`);

if (undeclared.length > 0) {
  console.error(
    `\n✗ 这些页面没有在 src/lib/site-routes.ts 里分类（sitemap 可能漏掉它们）：`,
  );
  for (const route of undeclared) console.error(`    ${route}`);
  console.error(
    `\n  在处理它们之前请先决定：public（进 sitemap）/ dynamic（公开但地址要查库）/ private（不进 sitemap）。`,
  );
}

if (missing.length > 0) {
  console.error(
    `\n✗ 这些路由在表里，但 src/app 下已经没有对应的 page.tsx：`,
  );
  for (const route of missing) console.error(`    ${route}`);
  console.error(`\n  页面删掉之后，表里那一条也要跟着删。`);
}

const failures = undeclared.length + missing.length;

console.log(
  failures === 0 ? "\n全部对上\n" : `\n${failures} 条不一致\n`,
);

process.exit(failures === 0 ? 0 : 1);
