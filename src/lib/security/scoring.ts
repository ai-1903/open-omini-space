/**
 * 风险评分的全部数学。
 *
 * 纯函数，**没有 I/O，也不调用 `Date.now()`** —— 时间一律由参数传入。这不是洁癖：
 * 分数是「随时间衰减」的，如果这个模块自己读当前时间，探针就只能断言「大概在什么
 * 范围」，而做不到「事件发生在恰好一个半衰期之前时贡献恰好是一半」这种精确断言。
 * 时间注入进来之后，`scripts/probe-security-scoring.ts` 全是确定性断言。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  分数是算出来的，不是存下来的
 * ══════════════════════════════════════════════════════════════════════════
 * 数据库里**没有**「某人多少分」这一列。每次需要时，取这个特征的事件与首次出现时间，
 * 现算一遍。这样做换来两件事：
 *
 *   1. 没有会漂移的缓存。这个项目在别处吃过「写进去的派生值后来跟真相不一致」的亏。
 *   2. 改权重、改半衰期立即对所有历史生效，不需要回填、不需要迁移。
 *
 * 代价是每次判定都要查一次（见 `scoreQueryWindowDays` 的有界窗口）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三信号加权叠加，一条事件只计一次
 * ══════════════════════════════════════════════════════════════════════════
 * 站主定的规则是「IP 域 + 设备标识 + 用户 UID 一起评估」。实现上最容易犯的错是
 * 把三个信号各自的事件**相加** —— 而那会把同一条事件算三遍。
 *
 * 这里的做法是：一条事件对当前访客的**关联强度**取三者中最强的那一个，然后把
 * 「事件权重 × 衰减 × 关联强度」加成一项。同一条事件永远只贡献一次。
 *
 * 权重的排序不是随便定的：
 *
 *   user 1.0    登录身份。可追责，最难换。
 *   device 0.4  第一方 cookie。清一下就没了，但比 IP 精确得多。
 *   ip 0.1      **可伪造**（见 `posts/[slug]/page.tsx` 里那条警告），
 *               而且 NAT 之后整栋楼共用一个网段 —— 它只能当弱信号。
 *
 * IP 权重压到 0.1 是为了让「同一栋楼里另一个人干了坏事」最多让你掉几分，而不是
 * 直接把你挡在门外。
 */

import {
  DEFAULT_HALF_LIFE_DAYS,
  eventHalfLifeDays,
  eventWeight,
} from "./event-types";

/* -------------------------------------------------------------------------- */
/* 常量                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 基线分。所有人都从这里开始。
 *
 * 300 不是一个「满分」—— 分数可以涨到它上面（见 `positiveScore`），也会掉到它下面。
 * 它是**出厂状态**，不是上限。
 */
export const BASELINE_SCORE = 300;

export const SCORE_MIN = 0;
export const SCORE_MAX = 1000;

/**
 * 三个信号的权重。见文件头那段论证。
 *
 * 改这里会同时影响扣分与加分（两处都乘这个权重），这正是想要的：把 IP 调弱，
 * 意味着 IP 带来的扣分变少，**也**意味着靠 IP 累积的信任变少。
 */
export const SIGNAL_WEIGHTS = {
  user: 1,
  device: 0.4,
  ip: 0.1,
} as const;

export type RiskSignal = keyof typeof SIGNAL_WEIGHTS;

/**
 * 正向加分的速率：每天多少分。
 *
 * ── 标定 ────────────────────────────────────────────────────────────────
 * 站主要求「正常行为一个月涨 2–4 分」。一个登录用户带稳定设备时两个信号都在累积：
 *
 *   pos(30 天) = 0.07 × 30 × (1.0 + 0.4) ≈ 2.94 分
 *
 * 落在区间内。纯匿名设备只有 0.07 × 30 × 0.4 ≈ 0.84 分 —— 匿名身份得到的信任
 * 理应远少于可追责的身份，这个差距不是副作用，是目的。
 *
 * 它是**代码常量而不是设置项**：一个能把它调成「一天 100 分」的输入框，等于把
 * 整个评分体系交出去。
 */
export const POSITIVE_DAILY_RATE = 0.07;

/**
 * 正向加分的封顶天数（一年）。
 *
 * 没有封顶的话，一个存在了三年的设备会累积到 76 分以上，而分数的上限（1000）会
 * 变成事实上的「老用户免疫」。封顶之后，长期正常的访客稳定在 +36 分左右，
 * 仍然可能因为一次严重的异常掉进阈值 —— 这是想要的。
 */
export const POSITIVE_CAP_DAYS = 365;

/* -------------------------------------------------------------------------- */
/* 类型                                                                        */
/* -------------------------------------------------------------------------- */

/** 一条参与评分的事件。字段与 `security_events` 表对应。 */
export type ScoreEvent = {
  type: string;
  occurredAt: Date | number;
  userId: string | null;
  deviceId: string | null;
  ipBucket: string | null;
};

/** 当前访客的三个信号。任一为 `null` 表示这个信号不可用。 */
export type VisitorSignals = {
  userId: string | null;
  deviceId: string | null;
  ipBucket: string | null;
};

/**
 * 正向加分的锚点：一个信号第一次出现的时间。
 *
 * 它来自 `security_subjects` 表，而**不是**事件的 `MIN(occurred_at)` —— 事件会过期，
 * 拿它当锚点的话，清理一跑锚点就往前滑，信任分周期性归零。见 `schema.ts` 里那张表
 * 的注释。
 */
export type SubjectAnchor = {
  kind: RiskSignal;
  firstSeenAt: Date | number;
};

export type RiskLevel = "trusted" | "normal" | "guarded" | "restricted";

/* -------------------------------------------------------------------------- */
/* 基础                                                                        */
/* -------------------------------------------------------------------------- */

const MS_PER_DAY = 86_400_000;

function toEpochMs(value: Date | number): number {
  return value instanceof Date ? value.getTime() : value;
}

/** 两个时刻之间隔了多少天。可为负（事件时间在未来），调用方自行处理。 */
export function daysBetween(from: Date | number, to: Date | number): number {
  return (toEpochMs(to) - toEpochMs(from)) / MS_PER_DAY;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/* -------------------------------------------------------------------------- */
/* 负向                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一条事件与当前访客的关联强度。
 *
 * **取最强的那一个，不是求和** —— 这是「一条事件只计一次」的落点。如果这里写成相加，
 * 一个登录用户在自家设备上发的同一条事件会按 1.0 + 0.4 = 1.4 倍扣分，而换台设备
 * 就变成 1.0 倍，行为一样、分数不同。
 *
 * 三段 `if` 的**顺序就是优先级**（user > device > ip），所以不需要 `Math.max`。
 */
export function signalStrength(
  event: ScoreEvent,
  visitor: VisitorSignals,
): number {
  if (visitor.userId !== null && event.userId === visitor.userId) {
    return SIGNAL_WEIGHTS.user;
  }
  if (visitor.deviceId !== null && event.deviceId === visitor.deviceId) {
    return SIGNAL_WEIGHTS.device;
  }
  if (visitor.ipBucket !== null && event.ipBucket === visitor.ipBucket) {
    return SIGNAL_WEIGHTS.ip;
  }
  return 0;
}

/**
 * 指数衰减因子：`2^(-age/halfLife)`。
 *
 * 用半衰期的写法（而不是 `e^(-λt)`）是因为「半个月后剩一半」比「λ = 0.0495」更
 * 容易被人看懂，而这个参数是要被调的东西。
 *
 * 未来时间（时钟回拨、或者测试里故意背填）当作 age = 0，即全额计分。**不当作负数** ——
 * 负 age 会让因子大于 1，一条事件就比它本来的权重还重，那是个可以被利用的方向。
 */
export function decayFactor(ageDays: number, halfLifeDays: number): number {
  if (ageDays <= 0) return 1;
  if (halfLifeDays <= 0) return 0;
  return Math.pow(2, -ageDays / halfLifeDays);
}

/**
 * 全部负向事件的扣分总和。
 *
 * `now` 之后发生的事件（age < 0）按 age = 0 计，见 `decayFactor`。
 */
export function negativeScore(
  events: readonly ScoreEvent[],
  visitor: VisitorSignals,
  now: Date | number,
): number {
  let total = 0;

  for (const event of events) {
    const strength = signalStrength(event, visitor);
    if (strength === 0) continue;

    const weight = eventWeight(event.type);
    if (weight === 0) continue;

    const ageDays = daysBetween(event.occurredAt, now);
    total += strength * weight * decayFactor(ageDays, eventHalfLifeDays(event.type));
  }

  return total;
}

/* -------------------------------------------------------------------------- */
/* 正向                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 正向加分的总和：每个信号各按「它存在了多久」线性累积，再乘该信号的权重。
 *
 * ── 为什么用「持续时长」而不是「做了多少件好事」 ────────────────────────────
 * 事件的条数是可以刷的：多发几条评论就能涨分，那等于把信任分变成另一个可以刷的
 * 计数器。而「这个身份稳定存在了多久」刷不了 —— 它只能靠等。
 *
 * 站主要求的是「一个月涨 2–4 分」，那个速率本身就说明这是**时间**的函数，
 * 不是行为的函数。
 *
 * 封顶见 `POSITIVE_CAP_DAYS`。
 */
export function positiveScore(
  anchors: readonly SubjectAnchor[],
  now: Date | number,
): number {
  let total = 0;

  for (const anchor of anchors) {
    const weight = SIGNAL_WEIGHTS[anchor.kind];
    const days = Math.min(
      Math.max(daysBetween(anchor.firstSeenAt, now), 0),
      POSITIVE_CAP_DAYS,
    );
    total += POSITIVE_DAILY_RATE * weight * days;
  }

  return total;
}

/* -------------------------------------------------------------------------- */
/* 合成                                                                        */
/* -------------------------------------------------------------------------- */

export type ScoreInput = {
  events: readonly ScoreEvent[];
  anchors: readonly SubjectAnchor[];
  visitor: VisitorSignals;
  now: Date | number;
};

/**
 * 合成总分：`基线 − 扣分 + 加分`，再夹到 `[0, 1000]`。
 *
 * **返回值不取整。** 取整会丢掉「一个半衰期之前的事件恰好贡献一半」这类断言能用的
 * 精度，而那是探针要验的东西。需要整数的地方（后台显示）在那一层取整。
 */
export function riskScore(input: ScoreInput): number {
  const negative = negativeScore(input.events, input.visitor, input.now);
  const positive = positiveScore(input.anchors, input.now);

  return clamp(
    BASELINE_SCORE - negative + positive,
    SCORE_MIN,
    SCORE_MAX,
  );
}

/**
 * 分数落在哪一档。仅用于展示与后台日志 —— **它不决定要不要验证**。
 *
 * 「要不要强制验证」比的是每个受保护功能**自己的阈值**（见 `features.ts`），
 * 而不是这里的档位。两套东西分开是因为它们的用途不同：档位给人看（「这个访客不太
 * 对劲」），阈值给程序判定（「评论这个入口，低于 200 就挡」）。
 *
 * 四个边界值 —— 400 / 250 / 150 —— 是选出来的，不是量出来的。它们只影响后台把一个人
 * 描述成「可信」还是「正常」，不影响任何拦截行为，所以调它们不需要做回归。
 */
export function riskLevel(score: number): RiskLevel {
  if (score >= 400) return "trusted";
  if (score >= 250) return "normal";
  if (score >= 150) return "guarded";
  return "restricted";
}

/** 档位的中文说明，供以后的后台界面使用。 */
export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  trusted: "可信",
  normal: "正常",
  guarded: "留意",
  restricted: "受限",
};

/** 兜底用的半衰期。查询窗口与任何认不出类型的地方用它。 */
export { DEFAULT_HALF_LIFE_DAYS };
