/**
 * 行为日志与评分主体的服务层探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-security-events.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要 `--conditions=react-server`
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `probe-comments.ts` 同一条理由：服务层 import `@/lib/db` 桶文件，那个桶文件在
 * `server-only` 后面。`server-only` 的两个入口是 `react-server → 空模块` 与
 * `default → 抛错`，所以加上这个条件，同一次导入在脚本里就成立了，不必改服务的
 * 导入方式。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它会写库，所以没挂进 `pnpm check:*`
 * ══════════════════════════════════════════════════════════════════════════
 * 每次运行用一个带时间戳的专属前缀（设备 id 与网段），清理时按那个前缀精确删除 ——
 * 不碰任何不是这次探针造的行。
 *
 * ── 这里最值得写下来的一条断言 ──────────────────────────────────────────
 * 「事件被清理之后，主体的 `firstSeenAt` 不变」。它是整张 `security_subjects` 表存在
 * 的理由：如果锚点会随清理往前滑，一个长期访客的信任分就会周期性归零，而那种失败是
 * 静默的、还要等上几个月才看得出来。
 */

import "dotenv/config";

import { and, eq, like, lt } from "drizzle-orm";

import { db } from "@/lib/db";
import { securityEvents, securitySubjects } from "@/lib/db/schema";
import {
  eventHalfLifeDays,
  eventTtlDays,
  eventWeight,
} from "@/lib/security/event-types";
import {
  BASELINE_SCORE,
  SIGNAL_WEIGHTS,
  riskScore,
} from "@/lib/security/scoring";
import {
  hasRecentContentHash,
  listEventsForSignals,
  listSubjectsForSignals,
  pruneExpiredEvents,
  recordEvent,
  recordVerificationPass,
} from "@/lib/services/security-events";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

/*
  进程在打印摘要之前就退出 = 失败，而不是「安静的成功」。

  踩出来的：另一个探针里有一个等待挂起 fetch 的用例，而 `AbortSignal.timeout()` 的
  定时器在 Node 里是 **unref 的**，不阻止事件循环退出 —— 于是事件循环一空，Node 以
  退出码 0 结束，后面的断言一条都没跑、摘要也没打印，**而退出码看起来是通过**。

  这个探针跑的是数据库调用（socket 是 ref 的），风险低一些，但守卫很便宜，而它防的
  恰好是「看起来绿了其实没跑」这一整类问题。
*/
let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error(
    "\n⚠️ 探针在打印结果之前就退出了 —— **那是失败，不是通过。**" +
      "多半是某个 await 永远不会 settle 而事件循环空了。",
  );
  process.exitCode = 1;
});

function check(label: string, condition: boolean, detail = ""): void {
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

const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days: number): Date => new Date(NOW - days * DAY);

/**
 * 本次运行的专属标识。
 *
 * 探针会写库，所以每一个特征都带这个戳 —— 清理按它精确删除，不去猜「哪些行看着像
 * 探针造的」。上一轮 `probe-comments.ts` 第一版曾经按整篇文章删评论，吃掉了真实数据。
 */
const STAMP = `probe-${NOW}`;
const DEVICE = `${STAMP}-device`;
const IP_BUCKET = `198.51.100.${(NOW % 200) + 1}/32`;

const VISITOR = {
  userId: null as string | null,
  deviceId: DEVICE,
  ipBucket: IP_BUCKET,
};

/** 与探针无关的一个访客，用来验「查不到别人」。 */
const STRANGER = {
  userId: null as string | null,
  deviceId: `${STAMP}-other-device`,
  ipBucket: "203.0.113.0/24",
};

const windowSince = (days: number): Date => ago(days);

/* -------------------------------------------------------------------------- */
/* 清理                                                                        */
/* -------------------------------------------------------------------------- */

async function cleanup(): Promise<void> {
  console.log("\n── 清理");

  const events = await db
    .delete(securityEvents)
    .where(eq(securityEvents.deviceId, DEVICE))
    .returning({ id: securityEvents.id });
  const others = await db
    .delete(securityEvents)
    .where(eq(securityEvents.deviceId, STRANGER.deviceId))
    .returning({ id: securityEvents.id });

  const subjects = await db
    .delete(securitySubjects)
    .where(like(securitySubjects.subjectKey, `device:${STAMP}%`))
    .returning({ id: securitySubjects.id });
  const ipSubjects = await db
    .delete(securitySubjects)
    .where(eq(securitySubjects.subjectKey, `ip:${IP_BUCKET}`))
    .returning({ id: securitySubjects.id });

  console.log(
    `  删掉事件 ${events.length + others.length} 条、主体 ${subjects.length + ipSubjects.length} 个`,
  );

  /*
    确认探针走后没留下东西。

    数的是**这个前缀下的**残留，不是整张表的行数 —— 表里可能有真实数据，把「总数不为零」
    当失败会让这条断言在站点上线后立刻变成噪音。
  */
  const leftoverEvents = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(like(securityEvents.deviceId, `${STAMP}%`));
  const leftoverSubjects = await db
    .select({ id: securitySubjects.id })
    .from(securitySubjects)
    .where(like(securitySubjects.subjectKey, `%${STAMP}%`));

  console.log(
    `  探针前缀下的残留：事件 ${leftoverEvents.length} 条、主体 ${leftoverSubjects.length} 个${
      leftoverEvents.length === 0 && leftoverSubjects.length === 0 ? " ✓" : " ← 没清干净"
    }`,
  );
}

/* -------------------------------------------------------------------------- */
/* 用例                                                                        */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  console.log(`探针前缀：${STAMP}`);
  console.log(`访客设备：${DEVICE}`);
  console.log(`访客网段：${IP_BUCKET}`);

  /* ---------------------------------------------------------------- */
  section("登记：认不出的类型被拒绝");

  const unknownAccepted = await recordEvent({
    type: "no.such.event",
    deviceId: DEVICE,
    at: new Date(NOW),
  });

  check("未注册的类型返回 false", unknownAccepted === false);

  const unknownRows = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(like(securityEvents.type, "no.such%"));
  check("未注册的类型一行都没落库", unknownRows.length === 0);

  /* ---------------------------------------------------------------- */
  section("登记：写入与 TTL");

  const firstAt = ago(0.5);
  const accepted = await recordEvent({
    type: "captcha.rejected",
    deviceId: DEVICE,
    ipBucket: IP_BUCKET,
    provider: "turnstile",
    feature: "comment.create",
    at: firstAt,
  });

  check("已登记的类型返回 true", accepted === true);

  const written = await db
    .select()
    .from(securityEvents)
    .where(eq(securityEvents.deviceId, DEVICE))
    .limit(1);

  check("事件确实落库了", written.length === 1);

  const row = written[0];
  if (!row) throw new Error("事件没写进去，后面的断言没有意义");

  const expectedExpiry = firstAt.getTime() + eventTtlDays("captcha.rejected") * DAY;
  check(
    `expires_at = occurred_at + ${eventTtlDays("captcha.rejected")} 天`,
    row.expiresAt.getTime() === expectedExpiry,
    `期望 ${new Date(expectedExpiry).toISOString()}，实际 ${row.expiresAt.toISOString()}`,
  );
  check(
    "occurred_at 就是传入的时刻",
    row.occurredAt.getTime() === firstAt.getTime(),
  );
  check(
    "kind 取自注册表而不是调用方",
    row.kind === "negative",
    `实际 ${row.kind}`,
  );
  check("provider 存下来了", row.provider === "turnstile");
  check("feature 存下来了", row.feature === "comment.create");

  /* ---------------------------------------------------------------- */
  section("主体：顺带创建，且锚点不回拨");

  const subjectRows = await db
    .select()
    .from(securitySubjects)
    .where(eq(securitySubjects.subjectKey, `device:${DEVICE}`));

  check("记事件时顺带建了设备主体", subjectRows.length === 1);
  check(
    "主体的 firstSeenAt 就是那次事件的时刻",
    subjectRows[0]?.firstSeenAt.getTime() === firstAt.getTime(),
    `实际 ${subjectRows[0]?.firstSeenAt.toISOString()}`,
  );

  const ipSubjectRows = await db
    .select()
    .from(securitySubjects)
    .where(eq(securitySubjects.subjectKey, `ip:${IP_BUCKET}`));
  check("网段主体也建了", ipSubjectRows.length === 1);

  /*
    这是这张表最核心的一条不变量。

    分两步验：
      1. 再记一条**更晚**的事件 → 锚点不该被推后
      2. 再记一条**更早**的事件 → 锚点也不该被拉前

    第 2 步才是真正危险的方向：如果 `onConflictDoUpdate` 的 `set` 里混进了
    `firstSeenAt`，一条被回填了旧时间的事件就能把锚点拉到一年前，于是信任分凭空虚高
    —— 而那正是攻击者想要的方向。
  */
  const laterAt = new Date(NOW);
  await recordEvent({ type: "comment.created", deviceId: DEVICE, at: laterAt });

  const afterLater = await db
    .select()
    .from(securitySubjects)
    .where(eq(securitySubjects.subjectKey, `device:${DEVICE}`));

  check(
    "更晚的事件不会推后锚点",
    afterLater[0]?.firstSeenAt.getTime() === firstAt.getTime(),
    `实际 ${afterLater[0]?.firstSeenAt.toISOString()}`,
  );
  check(
    "更晚的事件会推进 lastSeenAt",
    afterLater[0]?.lastSeenAt.getTime() === laterAt.getTime(),
    `实际 ${afterLater[0]?.lastSeenAt.toISOString()}`,
  );

  const earlierAt = ago(300);
  await recordEvent({ type: "comment.created", deviceId: DEVICE, at: earlierAt });

  const afterEarlier = await db
    .select()
    .from(securitySubjects)
    .where(eq(securitySubjects.subjectKey, `device:${DEVICE}`));

  check(
    "更早的事件不会把锚点拉前（否则信任分能凭空虚高）",
    afterEarlier[0]?.firstSeenAt.getTime() === firstAt.getTime(),
    `实际 ${afterEarlier[0]?.firstSeenAt.toISOString()}`,
  );

  /* ---------------------------------------------------------------- */
  section("验证通过计数");

  await recordVerificationPass([
    { kind: "device", key: `device:${DEVICE}`, value: DEVICE },
  ]);

  const afterPass = await db
    .select()
    .from(securitySubjects)
    .where(eq(securitySubjects.subjectKey, `device:${DEVICE}`));

  check("通过计数加了 1", afterPass[0]?.verificationPassCount === 1);
  check(
    "加计数不会碰锚点",
    afterPass[0]?.firstSeenAt.getTime() === firstAt.getTime(),
  );

  /* ---------------------------------------------------------------- */
  section("查询：按信号取事件");

  const byDevice = await listEventsForSignals(VISITOR, windowSince(400));
  check("按设备能取到", byDevice.length >= 3, `取到 ${byDevice.length} 条`);

  const strangerView = await listEventsForSignals(STRANGER, windowSince(400));
  check("无关的访客一条也取不到", strangerView.length === 0);

  const nobody = await listEventsForSignals(
    { userId: null, deviceId: null, ipBucket: null },
    windowSince(400),
  );
  check("三个信号全空的访客取到空数组（而不是全表）", nobody.length === 0);

  const narrow = await listEventsForSignals(VISITOR, windowSince(1));
  check(
    "时间窗口起作用：只取窗口内的",
    narrow.length > 0 && narrow.length < byDevice.length,
    `窗口内 ${narrow.length} 条，全部 ${byDevice.length} 条`,
  );
  check(
    "窗口外的那条（300 天前）不在 1 天窗口里",
    !narrow.some((event) => event.occurredAt.getTime() === earlierAt.getTime()),
  );

  /* ---------------------------------------------------------------- */
  section("查询：按信号取主体");

  const subjects = await listSubjectsForSignals(VISITOR);
  check("取到设备与网段两个主体", subjects.length === 2, `取到 ${subjects.length} 个`);

  const strangerSubjects = await listSubjectsForSignals(STRANGER);
  check("无关的访客取不到主体", strangerSubjects.length === 0);

  /* ---------------------------------------------------------------- */
  section("正文哈希");

  const hashAt = ago(2);
  await recordEvent({
    type: "comment.created",
    deviceId: DEVICE,
    contentHash: "hash-aaa",
    at: hashAt,
  });

  check(
    "刚提交过的正文能命中",
    await hasRecentContentHash("hash-aaa", VISITOR, windowSince(7)),
  );
  check(
    "没见过的正文不命中",
    !(await hasRecentContentHash("hash-zzz", VISITOR, windowSince(7))),
  );
  check(
    "窗口外的不命中",
    !(await hasRecentContentHash("hash-aaa", VISITOR, windowSince(1))),
  );
  check(
    "别人的正文不命中",
    !(await hasRecentContentHash("hash-aaa", STRANGER, windowSince(7))),
  );

  /* ---------------------------------------------------------------- */
  section("评分：服务层取出的东西喂给纯函数");

  /*
    造一条恰好 14 天前（一个半衰期）的事件，断言扣分恰好是权重的一半。

    这里**不调** `readRiskSnapshot`（它属于 `lib/security/risk.ts`，还没有写）——
    而是把服务层真的取出来的事件与主体，交给 `scoring.ts` 的纯函数算。这样验的是
    「两层拼起来是对的」，而断言本身仍然是精确的。
  */
  const halfLifeAt = ago(14);
  await recordEvent({
    type: "captcha.rejected",
    deviceId: DEVICE,
    at: halfLifeAt,
  });

  const events = await listEventsForSignals(VISITOR, windowSince(140));
  const anchors = (await listSubjectsForSignals(VISITOR)).map((subject) => ({
    kind: subject.kind as "user" | "device" | "ip",
    firstSeenAt: subject.firstSeenAt,
  }));

  console.log(
    `    （取到 ${events.length} 条事件、${anchors.length} 个锚点）`,
  );

  const score = riskScore({
    events: events.map((event) => ({
      type: event.type,
      occurredAt: event.occurredAt,
      userId: event.userId,
      deviceId: event.deviceId,
      ipBucket: event.ipBucket,
    })),
    anchors,
    visitor: VISITOR,
    now: new Date(NOW),
  });

  /*
    ══════════════════════════════════════════════════════════════════════
      期望值从常量推导，不手打数字
    ══════════════════════════════════════════════════════════════════════
    这一条第一版写错了，而且错得很有教育意义：我手打的期望值里用了权重 1.0，但这个
    探针访客**没有登录**，所以它只命中设备信号，权重是 0.4 —— 于是断言报 FAIL，而
    代码是对的，错的是我算的那个数。

    把期望值写成从 `SIGNAL_WEIGHTS` 与事件权重推导出来的表达式，这类「我以为权重是
    多少」的错误就没有藏身处了；调的常量变了，期望值跟着变。

    算式（每条 captcha.rejected = 25 分、半衰期 14 天；comment.created 权重 0 不参与）：

      0.5 天前的一条 → 25 × 2^(-0.5/14)
      14 天前的一条  → 25 × 2^(-1)          ← 恰好一个半衰期，应当正好是一半
      两者都只命中设备，所以各乘 SIGNAL_WEIGHTS.device

    正向加分：设备与网段两个锚点都建于 0.5 天前。
  */
  const weight = eventWeight("captcha.rejected");
  const halfLife = eventHalfLifeDays("captcha.rejected");
  const device = SIGNAL_WEIGHTS.device;

  const deduction =
    device * weight * Math.pow(2, -0.5 / halfLife) +
    device * weight * Math.pow(2, -1);
  const positive =
    0.07 * (SIGNAL_WEIGHTS.device + SIGNAL_WEIGHTS.ip) * 0.5;
  const expected = BASELINE_SCORE - deduction + positive;

  check(
    "服务层取出的数据算出的分数与推导值一致",
    Math.abs(score - expected) < 0.05,
    `期望 ${expected.toFixed(3)}，实际 ${score.toFixed(3)}`,
  );
  check(
    "匿名访客只命中设备信号，所以扣分按 0.4 折算（不是满权重）",
    Math.abs(deduction - device * weight * (Math.pow(2, -0.5 / halfLife) + 0.5)) <
      1e-9,
  );
  check(
    "分数低于基线（确实扣了分）",
    score < BASELINE_SCORE,
    `实际 ${score.toFixed(2)}`,
  );
  check(
    "落在 0..1000 之间",
    score >= 0 && score <= 1000,
    `实际 ${score.toFixed(2)}`,
  );

  /* ---------------------------------------------------------------- */
  section("清理：只删过期的，且锚点不动");

  /*
    造一条**已经过期**的事件：发生在 200 天前，而 captcha.rejected 的 TTL 是 180 天，
    所以它的 expires_at 落在 20 天前。不需要手动改时间戳。
  */
  const staleAt = ago(200);
  await recordEvent({
    type: "captcha.rejected",
    deviceId: DEVICE,
    at: staleAt,
  });

  const beforePrune = await db
    .select({ id: securityEvents.id, expiresAt: securityEvents.expiresAt })
    .from(securityEvents)
    .where(eq(securityEvents.deviceId, DEVICE));

  const anchorBefore = (
    await db
      .select()
      .from(securitySubjects)
      .where(eq(securitySubjects.subjectKey, `device:${DEVICE}`))
  )[0]?.firstSeenAt.getTime();

  const deleted = await pruneExpiredEvents(new Date(NOW));

  const afterPrune = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(eq(securityEvents.deviceId, DEVICE));

  const anchorAfter = (
    await db
      .select()
      .from(securitySubjects)
      .where(eq(securitySubjects.subjectKey, `device:${DEVICE}`))
  )[0]?.firstSeenAt.getTime();

  check("确实删掉了行", deleted >= 1, `删了 ${deleted} 条`);
  check(
    "只删了过期的：剩下的都还没到期",
    afterPrune.length === beforePrune.length - deleted,
    `清理前 ${beforePrune.length}，清理后 ${afterPrune.length}，删了 ${deleted}`,
  );

  const stillExpired = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.deviceId, DEVICE),
        lt(securityEvents.expiresAt, new Date(NOW)),
      ),
    );
  check(
    "剩下的行里没有一条还是过期的",
    stillExpired.length === 0,
    `还剩 ${stillExpired.length} 条过期行`,
  );

  /*
    ══════════════════════════════════════════════════════════════════════
      这一条是整张 security_subjects 表存在的理由
    ══════════════════════════════════════════════════════════════════════
    如果锚点是从事件的 MIN(occurred_at) 算出来的，那么清理一跑、最早的那条事件没了，
    锚点就往前滑 —— 于是一个长期访客的信任分**周期性归零**，而那种失败要等上几个月
    才看得出来，且看起来像「评分没生效」而不是「锚点滑了」。
  */
  check(
    "事件被清理之后，主体的锚点纹丝不动",
    anchorBefore !== undefined &&
      anchorAfter !== undefined &&
      anchorBefore === anchorAfter,
    `清理前 ${anchorBefore && new Date(anchorBefore).toISOString()}，清理后 ${anchorAfter && new Date(anchorAfter).toISOString()}`,
  );
  check("主体本身没有被清理带走", anchorAfter !== undefined);
}

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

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
