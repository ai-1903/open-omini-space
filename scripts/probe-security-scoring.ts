/**
 * 风险评分那套数学的断言表。
 *
 *   pnpm exec tsx scripts/probe-security-scoring.ts
 *
 * 纯逻辑，不碰数据库、不发网络请求，跑一遍只要几十毫秒 —— 所以它可以频繁跑。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这些断言值得留着
 * ══════════════════════════════════════════════════════════════════════════
 * 评分算错不会崩，只会**悄悄地把人挡在门外**（或者悄悄放行）。而它错起来是安静的：
 * 半衰期写成 `-age/h` 而不是 `2^(-age/h)`、三个信号写成相加而不是取最强、封顶漏了 ——
 * 每一种在界面上都看不出来，只有把数字对出来才知道。
 *
 * 时间全部由参数传入（`scoring.ts` 自己不调 `Date.now()`），所以这里的断言是**精确**
 * 的，不是「大概在某个范围」。
 */

import {
  DEFAULT_HALF_LIFE_DAYS,
  eventHalfLifeDays,
  eventTtlDays,
  eventTypeById,
  eventWeight,
  scoreQueryWindowDays,
  EVENT_TYPES,
} from "../src/lib/security/event-types";
import {
  BASELINE_SCORE,
  POSITIVE_CAP_DAYS,
  POSITIVE_DAILY_RATE,
  SCORE_MAX,
  SIGNAL_WEIGHTS,
  daysBetween,
  decayFactor,
  negativeScore,
  positiveScore,
  riskLevel,
  riskScore,
  signalStrength,
  type RiskSignal,
  type ScoreEvent,
  type SubjectAnchor,
  type VisitorSignals,
} from "../src/lib/security/scoring";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);

  if (a === e) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}\n          期望 ${e}\n          实际 ${a}`);
  }
}

/**
 * 浮点比较。
 *
 * `2^(-0.5)` 这类值只能比到误差范围里，而绝大多数用例（一个半衰期、两个半衰期）
 * 恰好是精确的 2 的幂次，所以 `check` 对它们仍然可用。
 */
function close(label: string, actual: number, expected: number, tol = 1e-9): void {
  if (Math.abs(actual - expected) <= tol) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(
      `  FAIL  ${label}\n          期望 ${expected}\n          实际 ${actual}`,
    );
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

const DAY = 86_400_000;

/** 一个固定的「现在」。用它当基准，所有断言都是确定性的。 */
const NOW = Date.UTC(2026, 8, 11, 12, 0, 0);

/** 距今 n 天前的时刻。 */
const ago = (days: number): number => NOW - days * DAY;

const NOBODY: VisitorSignals = { userId: null, deviceId: null, ipBucket: null };

/**
 * 造一条挂在「当前访客」名下的事件。
 *
 * 默认走**登录用户**这一档（关联强度 1.0），所以「一条 25 分的事件扣 25 分」这类
 * 断言读起来就是它字面的意思。要验别的档位用下面的 `bySignal`。
 */
function event(over: Partial<ScoreEvent> = {}): ScoreEvent {
  return {
    type: "captcha.rejected",
    occurredAt: NOW,
    userId: "user-1",
    deviceId: null,
    ipBucket: null,
    ...over,
  };
}

/**
 * 造一条**只**挂某一个信号的事件。
 *
 * 三个信号要显式清空再挂，否则会因为 `event()` 的默认 `userId` 而同时命中两档 ——
 * 那种夹具会让「只命中设备」这类用例其实验的是「用户+设备」，而断言看起来是对的。
 */
function bySignal(
  signal: RiskSignal,
  over: Partial<ScoreEvent> = {},
): ScoreEvent {
  return event({
    userId: null,
    deviceId: null,
    ipBucket: null,
    ...(signal === "user" ? { userId: "user-1" } : {}),
    ...(signal === "device" ? { deviceId: "device-1" } : {}),
    ...(signal === "ip" ? { ipBucket: "203.0.113.0/24" } : {}),
    ...over,
  });
}

/** 造一条谁也不属于的事件。 */
function stranger(): ScoreEvent {
  return event({ userId: "user-2", deviceId: "device-2", ipBucket: null });
}

/** 一个登录用户 + 一台设备 + 一个网段的完整访客。 */
const VISITOR: VisitorSignals = {
  userId: "user-1",
  deviceId: "device-1",
  ipBucket: "203.0.113.0/24",
};

/* -------------------------------------------------------------------------- */
/* 用例                                                                        */
/* -------------------------------------------------------------------------- */

function main(): void {
  section("注册表自身的完整性");

  // 每条事件的 id 必须唯一 —— 重复的话 Map 会静默丢掉一条，而那条的权重就永远
  // 不会生效，没有任何地方会报错。
  check(
    "事件类型的 id 互不重复",
    new Set(EVENT_TYPES.map((entry) => entry.id)).size,
    EVENT_TYPES.length,
  );
  check(
    "每条事件都能按 id 查回来",
    EVENT_TYPES.every((entry) => eventTypeById(entry.id)?.id === entry.id),
    true,
  );
  check("认不出的 id 返回 null", eventTypeById("no.such.event"), null);
  check("非字符串返回 null", eventTypeById(42), null);

  check("中性事件的权重是 0", eventWeight("captcha.unavailable"), 0);
  check("负向事件的权重是它自己那个", eventWeight("captcha.rejected"), 25);
  check("认不出的事件权重是 0", eventWeight("no.such.event"), 0);

  check(
    "没写 halfLifeDays 的用默认值",
    eventHalfLifeDays("captcha.rejected"),
    DEFAULT_HALF_LIFE_DAYS,
  );
  check("查询窗口 = 最长半衰期 × 10", scoreQueryWindowDays(), DEFAULT_HALF_LIFE_DAYS * 10);
  check("事件的 ttl 足以覆盖它的衰减", eventTtlDays("content.duplicate") > 10 * DEFAULT_HALF_LIFE_DAYS, true);

  section("衰减");

  check("age = 0 时全额", decayFactor(0, 14), 1);
  check("恰好一个半衰期 → 一半", decayFactor(14, 14), 0.5);
  check("恰好两个半衰期 → 四分之一", decayFactor(28, 14), 0.25);
  check("恰好三个半衰期 → 八分之一", decayFactor(42, 14), 0.125);
  close("半个半衰期 → 1/√2", decayFactor(7, 14), Math.SQRT1_2);

  // 未来时间不能让它变得更重 —— 否则时钟回拨或被背填的时间戳就能放大一次扣分。
  check("age 为负 → 当作 0，不是放大", decayFactor(-100, 14), 1);
  check("半衰期为 0 时不放大", decayFactor(1, 0), 0);

  section("三个信号的关联强度");

  check(
    "命中登录用户 → 满权重",
    signalStrength(bySignal("user"), VISITOR),
    SIGNAL_WEIGHTS.user,
  );
  check(
    "只命中设备 → 设备权重",
    signalStrength(bySignal("device"), VISITOR),
    SIGNAL_WEIGHTS.device,
  );
  check(
    "只命中网段 → 网段权重",
    signalStrength(bySignal("ip"), VISITOR),
    SIGNAL_WEIGHTS.ip,
  );
  check("别人的 id 不算命中", signalStrength(stranger(), VISITOR), 0);

  /*
    一条**三个信号全空**的事件不属于任何人。

    这不是理论上的边角：`recordEvent` 在首次请求（设备 cookie 还没种下）、且访客
    未登录、且拿不到 IP 时，写出来的就是这样的行 —— 它进日志，但不参与任何人的评分。
    如果这里判成「命中」，那它会扣到**每一个**访客头上。
  */
  check(
    "三个信号全空的事件不命中任何人",
    signalStrength(
      event({ userId: null, deviceId: null, ipBucket: null }),
      VISITOR,
    ),
    0,
  );
  check(
    "三个信号全空的事件也不命中同样什么都没有的访客",
    signalStrength(event({ userId: null, deviceId: null, ipBucket: null }), NOBODY),
    0,
  );

  /*
    这条是本文件里最重要的一条断言。

    三个信号同时命中时，强度必须是 **1**（最强的那一个），而不是 1.0+0.4+0.1 = 1.5。
    写成相加是一个很自然的手滑，而它的症状是「同一个人在家里的分数和在外面不同」——
    同一件事，换台设备惩罚就变轻，那正是刷分的人想要的。
  */
  check(
    "三个信号同时命中 → 只算最强的那个，不是相加",
    signalStrength(
      event({
        userId: "user-1",
        deviceId: "device-1",
        ipBucket: "203.0.113.0/24",
      }),
      VISITOR,
    ),
    SIGNAL_WEIGHTS.user,
  );
  check(
    "设备与网段同时命中（但没有登录身份）→ 取设备，不相加",
    signalStrength(
      bySignal("device", { ipBucket: "203.0.113.0/24" }),
      VISITOR,
    ),
    SIGNAL_WEIGHTS.device,
  );

  section("负向扣分");

  check("没有事件 → 不扣", negativeScore([], VISITOR, NOW), 0);
  check(
    "一条 25 分的事件发生在当下 → 扣满",
    negativeScore([event()], VISITOR, NOW),
    25,
  );
  check(
    "同一个访客，同样的两条事件 → 累加",
    negativeScore([event(), event()], VISITOR, NOW),
    50,
  );
  check(
    "一个半衰期之前 → 12.5",
    negativeScore([event({ occurredAt: ago(14) })], VISITOR, NOW),
    12.5,
  );
  check(
    "两个半衰期之前 → 6.25",
    negativeScore([event({ occurredAt: ago(28) })], VISITOR, NOW),
    6.25,
  );
  check(
    "中性事件不扣分",
    negativeScore([event({ type: "captcha.passed" })], VISITOR, NOW),
    0,
  );
  check(
    "只命中设备时按 0.4 折算",
    negativeScore([bySignal("device")], VISITOR, NOW),
    10,
  );
  check(
    "只命中网段时按 0.1 折算",
    negativeScore([bySignal("ip")], VISITOR, NOW),
    2.5,
  );

  /*
    三个信号同时命中的一条事件只计一次。

    写成相加的话这里会是 37.5（25 × 1.5），而症状是「同一个人在家比在外面扣得重」——
    于是刷分的人只要换台设备就能减轻惩罚。这是 `signalStrength` 取最强者而不是求和的
    全部理由，所以值得单独钉住。
  */
  check(
    "三个信号同时命中的一条事件只计一次",
    negativeScore(
      [
        event({
          userId: "user-1",
          deviceId: "device-1",
          ipBucket: "203.0.113.0/24",
        }),
      ],
      VISITOR,
      NOW,
    ),
    25,
  );

  check("不相关的事件不计入", negativeScore([stranger()], VISITOR, NOW), 0);
  check(
    "无归属的事件不计入任何人的账",
    negativeScore(
      [event({ userId: null, deviceId: null, ipBucket: null })],
      VISITOR,
      NOW,
    ),
    0,
  );

  section("正向加分");

  check("没有锚点 → 不加", positiveScore([], NOW), 0);
  close(
    "登录用户满 30 天 → 0.07 × 30 = 2.1",
    positiveScore([{ kind: "user", firstSeenAt: ago(30) }], NOW),
    POSITIVE_DAILY_RATE * 30,
  );
  close(
    "登录用户 + 设备满 30 天 → 约 2.94，落在站主要的 2–4 分区间",
    positiveScore(
      [
        { kind: "user", firstSeenAt: ago(30) },
        { kind: "device", firstSeenAt: ago(30) },
      ],
      NOW,
    ),
    POSITIVE_DAILY_RATE * 30 * (SIGNAL_WEIGHTS.user + SIGNAL_WEIGHTS.device),
  );
  close(
    "匿名设备满 30 天 → 约 0.84，明显少于可追责身份",
    positiveScore([{ kind: "device", firstSeenAt: ago(30) }], NOW),
    POSITIVE_DAILY_RATE * 30 * SIGNAL_WEIGHTS.device,
  );
  close(
    "封顶：400 天只按 365 天算",
    positiveScore([{ kind: "user", firstSeenAt: ago(400) }], NOW),
    POSITIVE_DAILY_RATE * POSITIVE_CAP_DAYS * SIGNAL_WEIGHTS.user,
  );
  check(
    "首次出现在未来 → 当作 0，不给负分",
    positiveScore([{ kind: "user", firstSeenAt: NOW + 10 * DAY }], NOW),
    0,
  );

  section("合成");

  check(
    "什么都没有 → 正好是基线",
    riskScore({ events: [], anchors: [], visitor: NOBODY, now: NOW }),
    BASELINE_SCORE,
  );
  check(
    "一条当下的扣分事件 → 基线减 25",
    riskScore({
      events: [event()],
      anchors: [],
      visitor: VISITOR,
      now: NOW,
    }),
    BASELINE_SCORE - 25,
  );
  check(
    "扣分与加分同时存在 → 各自生效",
    riskScore({
      events: [event()],
      anchors: [{ kind: "user", firstSeenAt: ago(30) }],
      visitor: VISITOR,
      now: NOW,
    }),
    BASELINE_SCORE - 25 + POSITIVE_DAILY_RATE * 30,
  );
  check(
    "扣到负也只会到 0",
    riskScore({
      events: Array.from({ length: 100 }, () => event()),
      anchors: [],
      visitor: VISITOR,
      now: NOW,
    }),
    0,
  );
  check(
    "涨过头也只会到上限",
    riskScore({
      events: [],
      anchors: PAYLOAD,
      visitor: VISITOR,
      now: NOW,
    }),
    SCORE_MAX,
  );

  section("档位边界");

  check("400 → 可信", riskLevel(400), "trusted");
  check("399.9 → 正常", riskLevel(399.9), "normal");
  check("250 → 正常", riskLevel(250), "normal");
  check("249.9 → 留意", riskLevel(249.9), "guarded");
  check("150 → 留意", riskLevel(150), "guarded");
  check("149.9 → 受限", riskLevel(149.9), "restricted");
  check("0 → 受限", riskLevel(0), "restricted");

  section("工具的边角");

  check("daysBetween 一个整日", daysBetween(ago(1), NOW), 1);
  check("daysBetween 反向为负", daysBetween(NOW, ago(1)), -1);
  check("daysBetween 接受 Date", daysBetween(new Date(ago(2)), new Date(NOW)), 2);
}

/** 一堆锚点，用来把正向加分推到超过上限。 */
const PAYLOAD: SubjectAnchor[] = Array.from({ length: 50 }, () => ({
  kind: "user" as const,
  firstSeenAt: ago(365),
}));

main();

console.log(`\n结果：${pass} 通过，${fail} 失败`);

if (fail > 0) {
  process.exit(1);
}
