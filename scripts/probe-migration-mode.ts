/**
 * 保护级别与「数据库需要更新」门的回归判据。
 *
 * 事故背景（2026-10-17）：更新之后，未开启蝴蝶锁的站点被自身后台挡住。进 /dashboard
 * 被送到更新页，更新页把人送回解锁页，解锁页回以「本站当前不是锁定状态，不需要解锁」，
 * 而更新页的按钮永远点不动，站点直到手工改库才恢复。
 *
 * 成因：该门的唯一授权是「刚解锁蝴蝶锁」的凭据，而标准保护下不存在解锁，凭据永远
 * 发不出来。
 *
 * 本判据钉住四点：
 *   1. 两种保护级别的交互一致：同门、同页、同一颗按钮（源码级）；
 *   2. 授权不同：高级保护用解锁凭据，标准保护用管理员会话（源码级与行为级）；
 *   3. 标准保护下不得把请求送去解锁页（源码级：该分支必须先问保护级别）；
 *   4. 判定器不替站主做决定：标准保护下仍由人按下确认（源码级：门槛兜底不执行迁移）。
 *
 * 执行方式：NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-migration-mode.ts
 */

import "dotenv/config";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { db } from "@/lib/db";
import { siteSettings } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  ensureMigrationPendingMarker,
  getProtectionState,
  migrationRequiresUnlock,
  readMigrationPendingMarker,
  writeMigrationPendingMarker,
} from "@/lib/services/settings-encryption";

const ROOT = join(import.meta.dirname, "..");

let passed = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = "") {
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

/** 读源码并剥掉注释：注释里提到一个名字不构成实现。 */
function source(relative: string): string {
  return readFileSync(join(ROOT, relative), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

/** 取一段（start 之后到 end 之前），找不到返回空串。 */
function slice(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) return "";
  const to = text.indexOf(end, from + start.length);
  return to < 0 ? text.slice(from) : text.slice(from, to);
}

async function main(): Promise<void> {
  section("A. 保护级别与「是否要人守门」的对应");

  const state = await getProtectionState();
  const requiresUnlock = await migrationRequiresUnlock();

  ok(
    `本站保护级别读到 ${state.level}`,
    state.level === "standard" || state.level === "advanced",
  );

  ok(
    "「要人守门」与保护级别一致（高级等价于要人守门）",
    requiresUnlock === (state.level === "advanced"),
    `level=${state.level} requiresUnlock=${requiresUnlock}`,
  );

  section("B. 判定器不替站主做决定（标准保护下仍需确认）");

  const encryption = source("src/lib/services/settings-encryption.ts");
  const ensureFn = slice(
    encryption,
    "export async function ensureMigrationPendingMarker",
    "\nexport ",
  );

  ok(
    "ensureMigrationPendingMarker 存在且只报告标记",
    ensureFn.length > 0 && ensureFn.includes("readMigrationPendingMarker"),
  );

  ok(
    "门槛兜底里未执行迁移（不替站主按下确认）",
    !ensureFn.includes("runPendingEncryptionMigration"),
    "在 ensureMigrationPendingMarker 里发现迁移调用",
  );

  section("C. 后台的门：两种级别交互一致、授权分岔");

  const layout = source("src/app/dashboard/layout.tsx");

  const entryGate = source("src/lib/auth/dashboard-entry.ts");
  const login = source("src/app/(admin-login)/dashboard/login/page.tsx");
  const preLogin = slice(entryGate, "const pendingMigration", "const activation");

  ok(
    "登录页与保护布局在读取后台会话之前调用共用门槛",
    login.indexOf("await requireDashboardEntry(") >= 0 &&
      login.indexOf("await requireDashboardEntry(") < login.indexOf('await getCurrentUser("admin")') &&
      layout.indexOf("await requireDashboardEntry(") >= 0 &&
      layout.indexOf("await requireDashboardEntry(") < layout.indexOf('await requireEditor("admin")'),
  );
  ok(
    "登录前的重定向受保护级别约束（标准保护不在登录前拦）",
    preLogin.includes("ensureMigrationPendingMarker()") &&
      preLogin.includes("migrationRequiresUnlock()") &&
      preLogin.includes("redirect(MIGRATION_PATH)"),
  );

  const afterAuth = slice(
    layout,
    'const auth = await requireEditor("admin");',
    "const [config, devMode, nav, notices]",
  );

  ok(
    "登录之后仍保留标准保护分支（交互一致：同门同页）",
    afterAuth.includes("if (pendingMigration)") &&
      afterAuth.includes("redirect(MIGRATION_PATH)"),
    "登录之后找不到该分支",
  );

  section("D0. 前台：标准保护下不因待迁停服");

  const unauthorized = source("src/app/unauthorized.tsx");
  const serviceDownAt = unauthorized.indexOf("readMigrationPendingMarker()");
  const frontModeAt = unauthorized.indexOf("migrationRequiresUnlock()");

  ok(
    "前台把「待迁」当停服时先问保护级别",
    serviceDownAt >= 0 && frontModeAt > serviceDownAt,
    `marker=${serviceDownAt} mode=${frontModeAt}`,
  );

  section("D. 更新页：授权分岔，且不把标准保护送去解锁页");

  const page = source("src/app/butterlock/security-plus/page.tsx");

  ok("页面先问「要不要解锁凭据」", page.includes("migrationRequiresUnlock()"));
  ok("页面在标准保护下退回管理员会话", page.includes('requireEditor("admin")'));

  const unlockRedirectAt = page.indexOf("butterflyLock/");
  const modeAt = page.indexOf("migrationRequiresUnlock()");

  ok(
    "解锁页重定向在「问保护级别」之后（标准保护走不到该分支）",
    modeAt >= 0 && unlockRedirectAt > modeAt,
    `modeAt=${modeAt} unlockRedirectAt=${unlockRedirectAt}`,
  );

  section("E. 动作：同一套授权，且标准保护下不要求凭据");

  const action = source("src/lib/actions/butterfly-lock.ts");
  const actionFn = slice(
    action,
    "export async function migratePendingEncryptionAction",
    "\n/* --- 只读校验",
  );

  ok(
    "动作里两条授权都在",
    actionFn.includes("hasMigrationGrant()") &&
      actionFn.includes("migrationRequiresUnlock()") &&
      actionFn.includes('requireEditor("admin")'),
    "授权分支不全",
  );

  ok(
    "动作在标准保护下才退回会话（顺序：先问级别）",
    actionFn.indexOf("migrationRequiresUnlock()") <
      actionFn.indexOf('requireEditor("admin")'),
  );

  ok(
    "清凭据只在真有凭据时做",
    /if \(granted\) await clearMigrationGrant\(\)/.test(actionFn),
    "清凭据无条件，标准保护下会清掉他人会话状态",
  );

  section("F. 标记往返（行为级，执行完还原）");

  const before = await readMigrationPendingMarker();

  try {
    await writeMigrationPendingMarker(true);
    ok("写入真之后读得到真", (await readMigrationPendingMarker()) === true);
    ok(
      "ensure 在标记为真时返回真（不自动迁移）",
      (await ensureMigrationPendingMarker()) === true,
    );

    await writeMigrationPendingMarker(false);
    ok("写入假之后读得到假", (await readMigrationPendingMarker()) === false);
    ok(
      "ensure 在标记为假时返回假",
      (await ensureMigrationPendingMarker()) === false,
    );
  } finally {
    if (before === null) {
      await db
        .delete(siteSettings)
        .where(eq(siteSettings.key, "security.encryption.migrationPending"));
    } else {
      await writeMigrationPendingMarker(before);
    }
  }

  ok(
    "收尾：标记已还原",
    (await readMigrationPendingMarker()) === before,
    `before=${String(before)} after=${String(await readMigrationPendingMarker())}`,
  );

  console.log(
    `\n${failures.length === 0 ? "全部通过" : "有失败"}（${passed} 条）`,
  );

  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) console.log(`  · ${failure}`);
  }

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error("\n探针自身出错：", error);
  process.exit(1);
});
