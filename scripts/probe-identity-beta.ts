/**
 * 统一身份中心 · 「测试功能提示」开关的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-beta.ts
 *
 * ⚠️ 必须带那面旗帜（`lib/identity/beta.ts` → `services/settings` → `lib/db`
 * → `server-only`）。
 *
 * ⚠️ 它会**写开发库的 `site_settings`**（一行，`system.unifiedId.isBeta`），
 * 跑完按开工前的样子逐字还原。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它盯的是什么
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. **「没配」必须是「显示」。** 这条提示存在的理由正是「还有人不知道这是测试
 *    功能」，所以缺行时必须是显示而不是隐藏。把缺省值定成 `false` 的话，
 *    一个还没建过这一项的站点会把提示**藏起来** —— 而那是最需要它的时候，
 *    且不会有任何地方报错。这是本节最要紧的一条。
 *
 * 2. **键名与既有的那条同域同大小写。** 站主 2026-09-13 定这个名字时特意要求与
 *    `system.unifiedId.bindingGraceDays` 对齐（两个 `Id` 不能一个大写一个小写）。
 *    键名是**接口**：写错一个字母，代码读不到而界面上一片正常。
 *
 * 3. **读回来还要判一次类型。** `custom-keys.ts` 那张表管得住「从那一页存进来的」，
 *    管不住手工改库与更早的历史数据。一个非布尔的真值（字符串 `"false"`）在 `if`
 *    里是**真**的 —— 站长明明关掉了，提示条还在。
 */

import "dotenv/config";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { forgetSettings } from "./lib-probe-settings-cache";
import { siteSettings } from "@/lib/db/schema";
import { isIdentityBetaBannerEnabled } from "@/lib/identity/beta";
import {
  BINDING_GRACE_DAYS_KEY,
  findKnownCustomKey,
  IDENTITY_BETA_DEFAULT,
  IDENTITY_BETA_KEY,
} from "@/lib/settings/custom-keys";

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

/*
  ⚠️ 异步探针的退出守卫（`co-work.md` 坑 20）。

  少了它，一个「等一个永远不 settle 的 promise」的用例会让 Node 在打印结果之前
  就退出：**退出码 0、摘要不打印、后面一条断言都没跑，而看起来是通过**。
*/
let reported = false;
process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 快照的是**整行**，不是「我打算改的那个值」。

  照 `co-work.md` 坑 29 那条判据：备份的范围要按「这个动作能改到什么」定。
  这里写得进 `site_settings` 的只有一个键，但**那一行本来在不在**也要记下来 ——
  「本来没有」与「本来有、值是 false」在收尾时要做不同的事。
*/
type Snapshot = {
  existed: boolean;
  value?: unknown;
  valueType?: string;
  exposure?: string;
  domain?: string;
};

async function snapshot(): Promise<Snapshot> {
  const [row] = await db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.key, IDENTITY_BETA_KEY));

  if (!row) return { existed: false };

  return {
    existed: true,
    value: row.value,
    valueType: row.valueType,
    exposure: row.exposure,
    domain: row.domain,
  };
}

/** 按快照逐字还原。本来没有就删掉。 */
async function restore(snap: Snapshot): Promise<void> {
  if (!snap.existed) {
    await db.delete(siteSettings).where(eq(siteSettings.key, IDENTITY_BETA_KEY));
    forgetSettings();
    return;
  }

  await db
    .update(siteSettings)
    .set({
      value: snap.value as never,
      valueType: snap.valueType as never,
      exposure: snap.exposure as never,
      domain: snap.domain as never,
    })
    .where(eq(siteSettings.key, IDENTITY_BETA_KEY));
    forgetSettings();
}

/** 写一个值进去。**绕过 action 层**，所以 `custom-keys.ts` 的 validate 不会跑 ——
 *  这正是我们要的：下面 E 节测的就是「读到坏值怎么办」。 */
async function put(value: unknown): Promise<void> {
  await db
    .insert(siteSettings)
    .values({
      key: IDENTITY_BETA_KEY,
      domain: "system",
      value: value as never,
      exposure: "system",
      valueType: "boolean",
      owner: "custom",
      category: "general",
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value: value as never, valueType: "boolean", exposure: "system" },
    });
    forgetSettings();
}

/** 把这一行删掉 —— 用来造「从来没配过」那个状态。 */
async function unset(): Promise<void> {
  await db.delete(siteSettings).where(eq(siteSettings.key, IDENTITY_BETA_KEY));
  forgetSettings();
}

/* -------------------------------------------------------------------------- */
/* 主体                                                                        */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  const snap = await snapshot();

  /* ====================================================================== */
  section("A. 登记的形状（不碰库）");

  {
    const descriptor = findKnownCustomKey(IDENTITY_BETA_KEY);

    check("键名登记在已知自定义键表里", descriptor !== undefined, IDENTITY_BETA_KEY);
    check("注册域是 system", descriptor?.domain === "system", String(descriptor?.domain));
    check("暴露域是 system", descriptor?.exposure === "system", String(descriptor?.exposure));
    check("值类型是布尔", descriptor?.valueType === "boolean", String(descriptor?.valueType));

    /*
      ⚠️ 这一条是站主 2026-09-13 点名要求的：两个键的 `Id` 必须同一种写法。
      写成 `unifiedID` 的话它就与既有的那条不一致了，而**两条都能用** ——
      也就是说这个错误不会有任何症状，只会一直留在那里。
    */
    check(
      "与既有的自定义键同前缀（大小写一致）",
      IDENTITY_BETA_KEY.startsWith("system.unifiedId.") &&
        BINDING_GRACE_DAYS_KEY.startsWith("system.unifiedId."),
      `${IDENTITY_BETA_KEY} / ${BINDING_GRACE_DAYS_KEY}`,
    );

    check("缺省是「显示」", IDENTITY_BETA_DEFAULT === true, String(IDENTITY_BETA_DEFAULT));

    // validate 只管「从那一页存进来的」那一半。
    check("validate 拒绝非布尔", descriptor?.validate("false") !== null);
    check("validate 接受 true", descriptor?.validate(true) === null);
    check("validate 接受 false", descriptor?.validate(false) === null);
  }

  /* ====================================================================== */
  section("B. 从来没配过 —— 提示条要显示");

  {
    await unset();

    check("读出来是 true", (await isIdentityBetaBannerEnabled()) === true);
  }

  /* ====================================================================== */
  section("C. 配成「停用」—— 提示条消失");

  {
    await put(false);

    check("读出来是 false", (await isIdentityBetaBannerEnabled()) === false);
  }

  /* ====================================================================== */
  section("D. 配成「启用」—— 又回来");

  {
    await put(true);

    check("读出来是 true", (await isIdentityBetaBannerEnabled()) === true);
  }

  /* ====================================================================== */
  section("E. 库里是一个坏值（绕过校验写进去的）—— 退回缺省");

  {
    /*
      ⚠️ **这一节是被真实故障的形状驱动的。**

      `"false"` 在 `if` 里是真 —— 也就是说站长把这一项关掉之后，提示条会继续
      显示，而他会以为是这一项不生效。所以读侧必须再判一次类型。

      这一条走的是 `isIdentityBetaBannerEnabled()` 而不是 `custom-keys` 的
      validate：validate 只在**写入侧**跑，管不了手改的库。
    */
    await put("false");

    check(
      "字符串 \"false\" 不生效，退回缺省（显示）",
      (await isIdentityBetaBannerEnabled()) === true,
    );

    await put(0);
    check("数字 0 不生效，退回缺省（显示）", (await isIdentityBetaBannerEnabled()) === true);
  }

  /* ====================================================================== */
  section("F. 还原与残留");

  {
    await restore(snap);

    const [row] = await db
      .select({ key: siteSettings.key })
      .from(siteSettings)
      .where(eq(siteSettings.key, IDENTITY_BETA_KEY));

    /*
      ⚠️ 判据是「回到开工前的样子」，不是「行数为 0」。

      站长**可以**自己去开发者选项里建这一项 —— 那时这行本来就该在，
      而一条写着「库里没有残留」的断言会开始无缘无故地红，红得让人想去删它。
      与 `probe-identity-mfa-db.ts` 收尾那四条的教训是同一条（坑 36）。
    */
    check(
      snap.existed
        ? "那一行还原成开工前的样子"
        : "那一行被清掉了（开工前它不存在）",
      snap.existed ? row !== undefined : row === undefined,
    );

    check(
      "值也还原了",
      !snap.existed || (await isIdentityBetaBannerEnabled()) === (snap.value as boolean),
    );
  }

  /* ---------------------------------------------------------------------- */

  reported = true;
  console.log(
    `\n结果：${passed + failures.length} 条断言 —— ${passed} 通过，${failures.length} 失败。`,
  );

  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) console.log(`  ✗ ${failure}`);
  }

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error(error);
  reported = true;
  process.exit(1);
});
