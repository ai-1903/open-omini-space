/**
 * 「用前台会话提权到后台」那道闸的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-mfa-elevation.ts
 *
 * ⚠️ 必须带那面旗帜（`lib/auth/session.ts` → `lib/db` → `server-only`）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它堵的那条缺口
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `signInWithSiteSession()` 从前是一条**免密码的提权通道**：拿一条前台会话直接
 * 换一条后台会话。半会话进不了 `sessions`（那是另一张表），所以「能存在于前台」
 * 确实意味着「登录流程走完了」—— **但它走完的时候，这个人可能还没有开 2FA。**
 *
 * 窗口：今天登录（没开 2FA）→ 下午开了 2FA → 那条会话仍然有效，而且照样能提权。
 * 前台会话 TTL 是 30 天，所以窗口最长 30 天。
 *
 * ── 判据为什么抽成纯函数 ────────────────────────────────────────────────
 * 调用它的那一处要读 cookie、要写会话，在探针里跑不起来（`cookies()` 在请求
 * 作用域之外会抛）。而这条判据**判错的方向是「放行」** —— 所以它必须被测到。
 */

import "dotenv/config";

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { requiresReverificationForElevation } from "@/lib/auth/session";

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

const should = (hasSecondFactor: boolean, sessionMfaSatisfied: boolean | null) =>
  requiresReverificationForElevation({ hasSecondFactor, sessionMfaSatisfied });

async function main(): Promise<void> {
  /* ====================================================================== */
  section("A. 该拦的三种：他有第二因素，而这条会话没验过");

  {
    check("开了 TOTP、会话没验过 → 拦", should(true, false) === true);
    /*
      ⚠️ **`null` 这一条是本探针最要紧的断言。**

      `null` 有两种来源：根本没登录，以及「会话建立时这个人还没开 2FA」——
      而后者正是整条缺口。写成 `=== false` 会把它们一起放行，
      那样这道闸等于没装。
    */
    check("会话是空（没验过）→ 拦", should(true, null) === true);
  }

  /* ====================================================================== */
  section("B. 该放行的：验过了");

  {
    check("开了 TOTP、会话验过了 → 放行", should(true, true) === false);
  }

  /* ====================================================================== */
  section("C. ⚠️ 不该拦的：他压根没有第二因素");

  {
    /*
      ⚠️ 少了「他有第二因素」这个条件，一个从没开过 2FA 的人也会被拦 ——
      而他没有任何东西可验，只会看到一个「请重新登录」的对话框，登完还是同一条路。
      **那不是更安全，是坏的。**
    */
    check("没开第二因素、会话没验过 → 放行", should(false, false) === false);
    check("没开第二因素、会话是空 → 放行", should(false, null) === false);
    check("没开第二因素、会话验过 → 放行", should(false, true) === false);
  }

  /* ====================================================================== */
  section("D. 那一列真的在库里，而且可空");

  {
    /*
      判据是「刚开的会话这一列是空的」—— 新签的会话默认 NULL，
      而 NULL 的含义正是「本地没验过」。列不存在或 NOT NULL 都会在这一条上现形。
    */
    const [row] = await db.execute<{ nullable: string; data_type: string }>(sql`
      select is_nullable as nullable, data_type
      from information_schema.columns
      where table_name = 'sessions' and column_name = 'mfa_satisfied_at'
    `);

    check("列存在", row !== undefined);
    check("可空（新会话默认为空）", row?.nullable === "YES", String(row?.nullable));
    check(
      "类型是带时区的时间戳",
      row?.data_type === "timestamp with time zone",
      String(row?.data_type),
    );
  }

  /* ---------------------------------------------------------------------- */

  console.log(
    `\n结果：${passed + failures.length} 条断言 —— ${passed} 通过，${failures.length} 失败。`,
  );

  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) console.log(`  ✗ ${failure}`);
  }

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
