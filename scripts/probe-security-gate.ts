/**
 * 服务端接缝的探针：`guardProtected` 在四种配置下的行为。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-security-gate.ts
 *
 * 会写库（改设置、写事件），跑完**精确还原**：设置按原值写回，事件按本次的专属
 * 设备标识删掉。共用同一个库，所以清理必须按前缀来，不能数「表里还剩几行」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个探针最重要的那几条
 * ══════════════════════════════════════════════════════════════════════════
 *   1. **默认状态下放行一切。** 我刚把这套东西接进四个入口，而线上的默认配置是
 *      「总开关关着、一个提供方都没配」。如果接线时写错一个分支，**评论、注册、登录
 *      会一起坏** —— 那是最坏的一种回归，而它在功能测试里可能只是「提交没反应」。
 *   2. **总开关开着但没配提供方，也必须放行。** 这是防站点锁死的那个判断
 *      （`isVerificationRequired` 里 `providerCount === 0` 那一支）。站主把风险评分
 *      打开却没配提供方时，要求验证等于让所有人提交不了任何东西、而且做什么都无法通过。
 *   3. **「没通过」不带换一家的指令。** 攻击者靠反复失败挑最好破的那一家，全靠这一条
 *      挡着。纯决策那边已经穷尽测过，这里验的是它在**真实调用链**里也确实如此。
 *   4. **分数低于阈值时，功能开关关着也要验证**（⑦）。写反的后果不是「少拦几个」，
 *      而是站主开了风险评分、却没开功能开关时低分设备畅通无阻 —— 整套评分看起来在
 *      工作、实际什么都没拦。
 *   5. **正向累积是按天的，今天看不见**（⑧）。一个刚出现的设备 `days = 0`，通过一次
 *      验证在今天就值 0 分。这不是 bug 是设计，但极易被读成「正向加分没生效」，所以
 *      那一条测的是**把 `firstSeenAt` 推回去之后分数会不会按公式涨**，而不是「立刻涨」。
 *
 * 它不测「读请求上下文」那一层（`screenSubmission` / `screenAuth` 里的
 * `readVisitorIdentity`）—— 那需要伪造一个请求。所以探针直接给 `guardProtected`
 * 传一个假身份，其余全走真实路径：真实策略读取、真实降级决策、真实事件写入。
 *
 * ⚠️ **这个探针会写 `security_subjects`**（⑤ 与 ⑧ 通过验证时 `recordVerificationPass`
 * 会建主体行），所以清理必须连它一起删。2026-09-11 之前这里只删事件，每跑一次就往共享
 * 库里漏一行 `device:probe-gate-<时间戳>-device`，补 ⑦⑧ 时已经积了 7 行。
 */

import "dotenv/config";

import { and, eq, inArray, like } from "drizzle-orm";

import { db } from "@/lib/db";
import { forgetSettings } from "./lib-probe-settings-cache";
import {
  securityEvents,
  securitySubjects,
  siteSettings,
} from "@/lib/db/schema";
import { guardProtected } from "@/lib/security/challenge-runner";
import type { VisitorIdentity } from "@/lib/security/context";
import { CAPTCHA_PROVIDERS, type ProviderId } from "@/lib/security/providers";
import { readRiskSnapshot } from "@/lib/security/risk";
import type { Verifier } from "@/lib/security/verifiers";
import { recordEvent } from "@/lib/services/security-events";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;
let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("\n⚠️ 探针在打印结果之前就退出了 —— **那是失败，不是通过。**");
  process.exitCode = 1;
});

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

const STAMP = `probe-gate-${Date.now()}`;

/*
  设备标识单独提出来一个常量。

  `VisitorIdentity.deviceId` 的类型是 `string | null`（真实身份里它可以是空的），
  而查询里需要的是一个确定的 `string` —— 直接用 `IDENTITY.deviceId` 会被 `eq` 的
  重载拒掉。提成常量让「这个探针的设备标识一定存在」这件事在类型上也成立。
*/
const DEVICE_ID = `${STAMP}-device`;

/**
 * 探针用的 IP 网段。
 *
 * 用 RFC 5737 的 TEST-NET-2（`198.51.100.0/24`）—— 那个段是**留给文档用的，永远不会有
 * 真实访客从那里来**。所以清理时按它删主体行是安全的：不会碰到任何真实数据。
 */
const PROBE_IP_BUCKET = "198.51.100.0/24";

/** 一个假访客。探针不读请求上下文，所以身份直接给。 */
const IDENTITY: VisitorIdentity = {
  userId: null,
  deviceId: DEVICE_ID,
  ipBucket: PROBE_IP_BUCKET,
  clientIp: "198.51.100.7",
};

/** 只看设备与网段、不看用户 —— 与上面那个身份一致。 */
const SIGNALS = {
  userId: null,
  deviceId: DEVICE_ID,
  ipBucket: PROBE_IP_BUCKET,
} as const;

/** 探针会改这些键，跑完按原值写回。 */
const TOUCHED_KEYS = [
  "security.captcha.enabled",
  "security.captcha.providers",
  "security.captcha.allowWhenUnavailable",
  "security.feature.comments",
  "security.risk.enabled",
] as const;

type SavedSetting = { key: string; value: unknown };

let original: SavedSetting[] = [];

async function snapshot(): Promise<void> {
  const rows = await db.select().from(siteSettings);
  original = rows
    .filter((row) => (TOUCHED_KEYS as readonly string[]).includes(row.key))
    .map((row) => ({ key: row.key, value: row.value }));
}

async function setSetting(key: string, value: unknown): Promise<void> {
  await db.update(siteSettings).set({ value }).where(eq(siteSettings.key, key));
  forgetSettings();
}

/** 探针在 `security_subjects` 里建的行。见 `cleanup` 里那段说明。 */
const PROBE_SUBJECT_KEYS = [
  `device:${DEVICE_ID}`,
  `ip:${PROBE_IP_BUCKET}`,
] as const;

async function cleanup(): Promise<void> {
  console.log("\n── 清理");

  for (const entry of original) {
    await setSetting(entry.key, entry.value);
  }
  console.log(`  还原了 ${original.length} 条设置`);

  const removed = await db
    .delete(securityEvents)
    .where(eq(securityEvents.deviceId, DEVICE_ID))
    .returning({ id: securityEvents.id });

  console.log(`  删掉本次的事件 ${removed.length} 条`);

  /*
    ⚠️ 主体行**必须一起删** —— 这一条是 2026-09-11 补的。

    在此之前这里只删事件，而 ⑤ 那一段「通过了」会调 `recordVerificationPass`，它
    **会建一行 `security_subjects`**。结果是每跑一次探针就在共享库里留下一行
    `device:probe-gate-<时间戳>-device` —— 我补这一节时去库里查，已经积了 **7 行**。

    「跑完自清」这句话只写一半比没写更坏：后来的人会照着它相信这张表是干净的。
    **所以清理必须与写入一一对应，而不是「删掉我记得的那一张表」。**
  */
  const removedSubjects = await db
    .delete(securitySubjects)
    .where(inArray(securitySubjects.subjectKey, [...PROBE_SUBJECT_KEYS]))
    .returning({ key: securitySubjects.subjectKey });

  console.log(`  删掉本次的主体 ${removedSubjects.length} 个`);

  const leftoverEvents = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(like(securityEvents.deviceId, `${STAMP}%`));

  const leftoverSubjects = await db
    .select({ key: securitySubjects.subjectKey })
    .from(securitySubjects)
    .where(like(securitySubjects.subjectKey, `%${STAMP}%`));

  const leftover = leftoverEvents.length + leftoverSubjects.length;
  console.log(
    `  前缀下的残留：事件 ${leftoverEvents.length} 条、主体 ${leftoverSubjects.length} 个${
      leftover === 0 ? " ✓" : " ← 没清干净"
    }`,
  );
}

/* -------------------------------------------------------------------------- */
/* 场景                                                                        */
/* -------------------------------------------------------------------------- */

/** 一个最小可用的评论表单：字段合法，但没有验证 token。 */
function commentForm(): FormData {
  const form = new FormData();
  form.set("content", "探针写的一条评论");
  return form;
}

/** 一个「解了验证」的表单。token 字段名来自目录的第一家。 */
function solvedForm(provider: ProviderId): FormData {
  const definition = CAPTCHA_PROVIDERS.find((item) => item.id === provider)!;
  const form = commentForm();
  form.set("challengeProvider", provider);
  for (const field of definition.tokenFields) {
    form.set(field.from, "probe-token");
  }
  return form;
}

/** 注入的校验实现：永远通过 / 永远拒绝。 */
const alwaysPasses = (async () => ({ status: "passed" })) as Verifier;
const alwaysRejects = (async () => ({
  status: "rejected",
  reason: "探针：判定为不通过",
})) as Verifier;

async function gate(form: FormData, verifiers?: Record<ProviderId, Verifier>) {
  return guardProtected({
    feature: "comment.create",
    formData: form,
    identity: IDENTITY,
    verifiers,
  });
}

/** 这个设备的「通过验证次数」。行不存在时返回 `null`。 */
async function passCount(): Promise<number | null> {
  const [row] = await db
    .select({ count: securitySubjects.verificationPassCount })
    .from(securitySubjects)
    .where(eq(securitySubjects.subjectKey, `device:${DEVICE_ID}`))
    .limit(1);

  return row?.count ?? null;
}

/**
 * 把这个设备的 `firstSeenAt` 往前推若干天。
 *
 * 用来验正向累积 —— 它的公式是 `r · Σ W_s · min(days, 365)`，**按天算**，所以一个
 * 刚出现的设备在今天就值 0 分。不把时间推回去，那一条在探针里永远是 0，测不出东西。
 */
async function backdateFirstSeen(days: number): Promise<void> {
  await db
    .update(securitySubjects)
    .set({ firstSeenAt: new Date(Date.now() - days * 86_400_000) })
    .where(eq(securitySubjects.subjectKey, `device:${DEVICE_ID}`));
}

async function eventCount(type: string): Promise<number> {
  const rows = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.deviceId, DEVICE_ID),
        eq(securityEvents.type, type),
      ),
    );

  return rows.length;
}

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  await snapshot();
  console.log(`探针前缀：${STAMP}`);

  /* ---------------------------------------------------------------- */
  section("① 默认状态（总开关关、无提供方）—— 必须原样放行");

  await setSetting("security.captcha.enabled", false);
  await setSetting("security.captcha.providers", []);
  await setSetting("security.feature.comments", false);
  await setSetting("security.risk.enabled", false);

  const relaxed = await gate(commentForm());
  ok("放行", relaxed.ok === true, relaxed.ok ? "" : relaxed.failure.message);
  ok("没有写任何事件", (await eventCount("captcha.rejected")) === 0);

  /* ---------------------------------------------------------------- */
  section("② ⚠️ 总开关开着、但没有配置任何提供方 —— 仍然必须放行");

  await setSetting("security.captcha.enabled", true);
  await setSetting("security.feature.comments", true);

  const noProviders = await gate(commentForm());
  ok(
    "放行（否则站点被锁死：所有人提交不了、且做什么都无法通过）",
    noProviders.ok === true,
    noProviders.ok ? "" : noProviders.failure.message,
  );
  ok("那时也没写事件", (await eventCount("captcha.rejected")) === 0);

  /* ---------------------------------------------------------------- */
  section("③ 配了一个提供方、功能开关开着、没带 token —— 要求验证");

  await setSetting("security.captcha.providers", ["turnstile"]);

  const demanded = await gate(commentForm());

  ok("拦下了", demanded.ok === false);

  if (demanded.ok) {
    ok("（后面几条依赖这一条，跳过）", false);
  } else {
    ok("错误码是 CHALLENGE_REQUIRED", demanded.failure.code === "CHALLENGE_REQUIRED");
    ok(
      "带了「请渲染这一家」的指令",
      demanded.failure.challenge?.action === "switch",
    );
    ok(
      "指令指向队列里的第一家",
      demanded.failure.challenge?.action === "switch" &&
        demanded.failure.challenge.challenge.provider === "turnstile",
    );
    ok(
      "指令里带上了公钥（前端要用它渲染控件）",
      demanded.failure.challenge?.action === "switch" &&
        typeof demanded.failure.challenge.challenge.siteKey === "string",
    );
    ok(
      "**指令里没有密钥**",
      JSON.stringify(demanded.failure).includes("secret") === false,
      "载荷里出现了 secret 字样",
    );
  }

  /* ---------------------------------------------------------------- */
  section("④ 用户没通过 —— 原地重试，**不换一家**");

  const rejected = await gate(solvedForm("turnstile"), {
    turnstile: alwaysRejects,
    recaptcha: alwaysRejects,
    geetest: alwaysRejects,
  });

  ok("拦下了", rejected.ok === false);

  if (!rejected.ok) {
    ok("错误码是 CHALLENGE_FAILED", rejected.failure.code === "CHALLENGE_FAILED");
    ok(
      "**没有换一家的指令**（否则攻击者靠反复失败就能挑最好破的那家）",
      rejected.failure.challenge === undefined,
    );
  }

  ok("记了一条 captcha.rejected", (await eventCount("captcha.rejected")) === 1);

  /* ---------------------------------------------------------------- */
  section("⑤ 通过了 —— 放行，并记一条通过");

  const passed = await gate(solvedForm("turnstile"), {
    turnstile: alwaysPasses,
    recaptcha: alwaysPasses,
    geetest: alwaysPasses,
  });

  ok("放行", passed.ok === true);
  ok("记了一条 captcha.passed", (await eventCount("captcha.passed")) === 1);

  /* ---------------------------------------------------------------- */
  section("⑥ 功能开关关掉、评分也关掉 —— 放行（提供方配着也不拦）");

  await setSetting("security.feature.comments", false);
  await setSetting("security.risk.enabled", false);

  const byConfigOff = await gate(commentForm());
  ok("放行", byConfigOff.ok === true, byConfigOff.ok ? "" : byConfigOff.failure.message);

  /* ---------------------------------------------------------------- */
  section("⑦ 风险联动：分数低于阈值时，**功能开关关着也要验证**");

  /*
    这一节盯的是 `isVerificationRequired` 里最容易写反的那一条：

      **分数低于阈值 → 即使这个功能的人机验证开关关着，也强制验证。**

    写反的样子是「开关关着就一律放行」，而它的后果不是「少拦几个」——是**站主把风险
    评分打开、却没开功能开关时，低分设备畅通无阻**。整套评分看起来在工作、实际什么
    都没拦，这正是这个项目反复在防的那类失败。

    所以下面刻意把 `security.feature.comments` 设成 **false**。
  */
  await setSetting("security.captcha.enabled", true);
  await setSetting("security.captcha.providers", ["turnstile"]);
  await setSetting("security.feature.comments", false); // ← 关键
  await setSetting("security.risk.enabled", true);

  const cleanButOff = await gate(commentForm());
  ok(
    "干净身份、功能开关关着 → 放行（这一条是后面那次拦截的对照）",
    cleanButOff.ok === true,
    cleanButOff.ok ? "" : cleanButOff.failure.message,
  );

  /*
    压一批负向事件。

    `content.duplicate` 权重 60，设备信号 `W_device = 0.4` → 一条 24 分。六条 144 分，
    基线 300 → 156，稳稳低于评论的出厂阈值 200。（衰减按半衰期算，刚写下去时几乎是全额。）
  */
  for (let index = 0; index < 6; index += 1) {
    await recordEvent({
      type: "content.duplicate",
      deviceId: DEVICE_ID,
      ipBucket: PROBE_IP_BUCKET,
      metadata: { probe: STAMP },
    });
  }

  const scored = await readRiskSnapshot(SIGNALS);
  ok(
    "夹具成立：分数已经掉到阈值（200）以下",
    scored.score < 200,
    `实际 ${scored.score}`,
  );

  const forced = await gate(commentForm());
  ok(
    "**功能开关关着，仍然被要求验证**",
    forced.ok === false,
    forced.ok ? "放行了 ← 阈值那条规则没生效" : "",
  );
  if (!forced.ok) {
    ok(
      "错误码是 CHALLENGE_REQUIRED",
      forced.failure.code === "CHALLENGE_REQUIRED",
      forced.failure.code,
    );
  }

  /*
    对照：把风险开关关掉，**同一个低分设备**立刻放行。

    没有这一条的话，上面那次拦截可能来自任何东西（策略读错、缓存串了…）。有它才能说
    「刚才那一下是风险判的」。
  */
  await setSetting("security.risk.enabled", false);
  const riskOff = await gate(commentForm());
  ok(
    "风险开关关掉后，同一个低分设备放行 —— 证明刚才那一下确实来自风险判定",
    riskOff.ok === true,
    riskOff.ok ? "" : riskOff.failure.message,
  );

  await setSetting("security.risk.enabled", true);

  /* ---------------------------------------------------------------- */
  section("⑧ 通过验证之后：正向的原料被写下来，分数才会慢慢回升");

  const passesBefore = await passCount();

  const passedUnderRisk = await gate(solvedForm("turnstile"), {
    turnstile: alwaysPasses,
    recaptcha: alwaysPasses,
    geetest: alwaysPasses,
  });
  ok(
    "低分设备解了验证 → 放行",
    passedUnderRisk.ok === true,
    passedUnderRisk.ok ? "" : passedUnderRisk.failure.message,
  );
  ok(
    "记了一条 captcha.passed",
    (await eventCount("captcha.passed")) >= 2,
    "⑤ 已经记过一条，这里应当变成 2",
  );
  ok(
    "主体行的「通过次数」+1（正向累积的原料被写下来了）",
    (await passCount()) === (passesBefore ?? 0) + 1,
    `之前 ${passesBefore}，现在 ${await passCount()}`,
  );

  /*
    ── 为什么这里测的不是「分数立刻涨回去」 ──────────────────────────────────
    正向是 `r · Σ W_s · min(days(firstSeen), 365)` —— **按天累积**。一个刚出现的设备
    `days = 0`，所以「通过一次验证」在今天就值 0 分。那**不是 bug，是这套设计本身的
    含义**：「信任需要时间」这句话落到数字上就是这样。所以今天在库里看，分数一动
    不动 —— 而这很容易被误读成「正向加分没生效」。

    因此这里换个测法：**把 firstSeenAt 往前推，看分数会不会按公式涨**。那才是在验机制。

    预期涨幅：0.07 × 0.4 × 365 ≈ **10.2 分**（设备信号、封顶 365 天）。
  */
  const baseline = await readRiskSnapshot(SIGNALS);

  await backdateFirstSeen(365);
  const afterOneYear = await readRiskSnapshot(SIGNALS);
  const gained = afterOneYear.score - baseline.score;

  ok(
    "把 firstSeen 推到一年前 → 分数涨约 10 分（正向累积在真实读路径里确实在跑）",
    gained >= 9 && gained <= 11,
    `涨了 ${gained} 分（期望 9～11，公式给的是 10.2）`,
  );

  /*
    封顶：`min(days, CAP_DAYS)`。推到两年应当**与一年同分** —— 不然「老设备」会无限
    涨分，一个三年前注册的账号迟早自动获得免验证资格，而那是可以被囤积的。
  */
  await backdateFirstSeen(730);
  const afterTwoYears = await readRiskSnapshot(SIGNALS);

  ok(
    "推到两年 → 与一年同分（CAP_DAYS=365 封顶生效）",
    afterTwoYears.score === afterOneYear.score,
    `一年 ${afterOneYear.score}，两年 ${afterTwoYears.score}`,
  );
}

main()
  .then(async () => {
    await cleanup();
    reported = true;
    console.log(`\n结果：${pass} 通过，${fail} 失败`);
    process.exit(fail === 0 ? 0 : 1);
  })
  .catch(async (error) => {
    console.error("\n探针崩溃：", error);
    try {
      await cleanup();
    } catch (cleanupError) {
      console.error("清理也失败了：", cleanupError);
    }
    reported = true;
    process.exit(1);
  });
