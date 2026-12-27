/**
 * 每一个走安全审计的管理员操作，都配套一条操作日志。
 *
 *   npx tsx scripts/probe-admin-operation-logs.ts
 *
 * 管理员写操作要落两处（判断见 `lib/logs/write.ts` 的 `logOperation` 文档）。
 * 两处是同一件事的两个视图，而漏掉一处的代价不对称：
 *
 *   - 漏了 `recordEvent`：安全审计少一条，而 `event-types.ts` 一侧通常也会有人
 *     发现类型没登记；
 *   - 漏了 `logOperation`：操作日志少一条，没有任何报错、任何检查都不会拦，
 *     直到某天有人翻操作日志问某次改动是谁做的，才发现某一段是空的。
 *
 * 所以此处做一条不变量检查：源码里凡是记了 `*ByAdmin` 事件的地方，同一处必须
 * 也有一条 `logOperation`，且 `event` 标识与审计类型逐字相同。
 *
 * 检查方式是读源码，不连库、不写库，所以可以随时跑。
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = "src";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  OK   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}${detail ? `  <- ${detail}` : ""}`);
  }
}

function walk(dir: string): string[] {
  const found: string[] = [];

  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const stats = statSync(path);

    if (stats.isDirectory()) {
      found.push(...walk(path));
    } else if (path.endsWith(".ts") || path.endsWith(".tsx")) {
      found.push(path);
    }
  }

  return found;
}

const files = walk(ROOT).map((path) => ({
  path,
  source: readFileSync(path, "utf8"),
}));

/* 审计类型到记录位置的对照。 */
const audited = new Map<string, string>();

for (const { path, source } of files) {
  for (const match of source.matchAll(/type:\s*"([^"]*ByAdmin)"/g)) {
    audited.set(match[1], path);
  }
}

const logged = new Set<string>();

for (const { source } of files) {
  for (const match of source.matchAll(
    /logOperation\([\s\S]{0,400}?event:\s*"([^"]+)"/g,
  )) {
    logged.add(match[1]);
  }
}

console.log(`源码里共有 ${audited.size} 种管理员操作。`);

ok("确实找到了管理员操作", audited.size > 0, "一条都没找到说明正则失效了");

for (const [type, path] of [...audited].sort()) {
  ok(
    `${type} 配套了操作日志`,
    logged.has(type),
    `只在 ${path} 记了审计事件，没有同名的 logOperation`,
  );
}

/* 反向不必对称：操作日志里有、审计里没有的类型是允许的（例如保存设置）。 */
console.log(`\n操作日志的标识共 ${logged.size} 种。`);

for (const event of [...logged].sort()) {
  if (!audited.has(event)) {
    console.log(`  —    ${event}（不属安全审计，允许）`);
  }
}

console.log(`\n${pass} 通过，${fail} 失败`);

if (fail > 0) process.exitCode = 1;
