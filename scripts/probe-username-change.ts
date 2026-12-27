/**
 * iCerya ID 改名间隔那套纯函数的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-username-change.ts
 *
 * ⚠️ 必须带那个 `--conditions`：`services/users.ts` 头上是 `import "server-only"`，
 * 不带它的话模块加载那一刻就抛「cannot be imported from a Client Component」。
 * 本探针只用那个文件里的纯函数、不连库，但那道 import 仍然会执行。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是几件「错了不会报错」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**两个函数必须是同一件事的两面。** `usernameChangeEligibleAt()` 从上次改名往
 *     后推，`usernameChangeCutoff()` 从此刻往前推，中间隔着同一个常数。它们分居两处
 *     而谁都可能在某个下午被「顺手改一下」—— 一处改了另一处没改的话，界面说「你 3 月
 *     1 日可以改」，而 `WHERE` 判的是另一天。用户看到的是「时间到了却改不了」。
 *
 * 二、**边界那一天要算够格，不是差一秒。** 判据是「上次改名早于资格线」，所以正好
 *     365 天整那一刻必须通过。写成 `<` 而不是 `<=` 的话，用户在第 365 天那天点下去
 *     会被拒，而第二天就好了 —— 那看起来像随机失败。
 *
 * 三、**常数只有一个来源。** 这个文件里没有任何地方写下 `365`，全都从
 *     `USERNAME_CHANGE_INTERVAL_DAYS` 来；探针自己去核对它算出来的差是不是正好
 *     那么多天。
 *
 * ⚠️ 不需要数据库，纯函数。
 */

import {
  USERNAME_CHANGE_INTERVAL_DAYS,
  usernameChangeCutoff,
  usernameChangeEligibleAt,
} from "../src/lib/services/users";

const DAY_MS = 24 * 60 * 60 * 1000;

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

/** 够不够格 —— 与 `changeUsername()` 的 `WHERE` 逐字同一条判据。 */
function eligible(changedAt: Date, now: Date): boolean {
  return changedAt.getTime() <= usernameChangeCutoff(now).getTime();
}

function main(): void {
  const now = new Date("2026-09-19T12:00:00.000Z");

  section("① 间隔就是那个常数");

  const eligibility = usernameChangeEligibleAt(now);
  ok(
    "下次可改时刻 = 此刻 + 常数天",
    eligibility.getTime() - now.getTime() === USERNAME_CHANGE_INTERVAL_DAYS * DAY_MS,
    `${(eligibility.getTime() - now.getTime()) / DAY_MS} 天`,
  );
  ok(
    "常数是 365（改了它就要重新想文案里的「12 个月」）",
    USERNAME_CHANGE_INTERVAL_DAYS === 365,
    String(USERNAME_CHANGE_INTERVAL_DAYS),
  );

  section("② 两个函数互逆");

  /*
    ⚠️ 这一条是整份探针里最要紧的：它把「往后推」与「往前推」钉成同一件事。
    差一毫秒都算失败 —— 它们共用同一套毫秒算术，没有取整的余地。
  */
  const cutoffOfEligible = usernameChangeCutoff(eligibility);
  ok(
    "cutoff(eligibleAt(t)) 回到 t",
    cutoffOfEligible.getTime() === now.getTime(),
    `${cutoffOfEligible.toISOString()} vs ${now.toISOString()}`,
  );
  ok(
    "eligibleAt(cutoff(now)) 回到 now",
    usernameChangeEligibleAt(usernameChangeCutoff(now)).getTime() === now.getTime(),
  );

  section("③ 边界那一天");

  const at = (days: number) => new Date(now.getTime() - days * DAY_MS);

  ok("改过 364 天：还不够", !eligible(at(364), now));
  ok(
    "改过 365 天整：够格（边界算通过，不是差一秒）",
    eligible(at(365), now),
  );
  ok("改过 366 天：够格", eligible(at(366), now));
  ok("刚刚改过：不够", !eligible(new Date(now.getTime() - 1000), now));

  /*
    ⚠️ 差一天的两侧都要落到**不同**的结论上。

    只验「365 天通过」的话，一个把间隔写成 364 天的实现照样通过；只验「364 天不过」
    的话，一个写成 364.5 天的实现也能混过去。两条一起才把那个数夹住。
  */
  ok(
    "364 与 365 之间没有含糊的余地",
    !eligible(at(364), now) && eligible(at(365), now),
  );

  section("④ 未来与过去都不该意外放行");

  ok(
    "上次改名时刻在将来（时钟回拨）时不放行",
    !eligible(new Date(now.getTime() + DAY_MS), now),
  );
}

/* -------------------------------------------------------------------------- */

/**
 * ⚠️ 退出守卫。异步探针若在打印结果前就退出，表现是退出码 0、摘要不打印 ——
 * 看起来是通过。这个钩子把那种情况判成失败。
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
