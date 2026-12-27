import "server-only";

import type { SecurityEvent, SecuritySubject } from "@/lib/db/schema";
import {
  listEventsForSignals,
  listSubjectsForSignals,
} from "@/lib/services/security-events";
import { scoreQueryWindowDays } from "./event-types";
import {
  riskLevel,
  riskScore,
  type RiskLevel,
  type ScoreEvent,
  type SubjectAnchor,
  type VisitorSignals,
} from "./scoring";
import { subjectKindOf } from "./subjects";

/**
 * 风险快照：**对外只暴露分数与档位**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么返回值只有两个字段
 * ══════════════════════════════════════════════════════════════════════════
 * 站主定的规矩是「打分具体和单个权重不要外传」。所以这里刻意**不**返回：
 *
 *   - 命中了哪些事件（那会让人反推出权重：同一个类型出现两次、分数掉了多少）
 *   - 每个信号各贡献了多少
 *   - 扣分与加分的分解
 *
 * 需要那些东西的只有后台日志（`listRecentEvents`），它读的是**原始事件行**，
 * 而事件行里也没有权重（权重在读取时从注册表映射，见 `event-types.ts`）。
 *
 * 这不是洁癖：分数是一个**对抗性**的数值。知道「我离阈值还差几分」的人可以精确地
 * 把自己的行为卡在阈值之上，而不知道的人只能整体保持规矩。
 */

export type RiskSnapshot = {
  /** 取整后的分数。见下面 `Math.round` 处的说明。 */
  score: number;
  level: RiskLevel;
};

const MS_PER_DAY = 86_400_000;

function toScoreEvent(row: SecurityEvent): ScoreEvent {
  return {
    type: row.type,
    occurredAt: row.occurredAt,
    userId: row.userId,
    deviceId: row.deviceId,
    ipBucket: row.ipBucket,
  };
}

/**
 * 一行主体 → 一个正向加分的锚点。
 *
 * `kind` 认不出时返回 `null` 而不是兜一个默认值：那个字段决定权重
 * （user 1.0 / device 0.4 / ip 0.1），兜错会让一个身份按错误的速率涨分。数据库上有
 * 一条 CHECK 拦着它（`security_subjects_kind_known`），所以走到这里还是认不出说明
 * 有人手工改过库 —— 那种情况下宁可少一个锚点。
 */
function toAnchor(row: SecuritySubject): SubjectAnchor | null {
  const kind = subjectKindOf(row.kind);
  if (!kind) return null;

  return { kind, firstSeenAt: row.firstSeenAt };
}

/**
 * 算出这个访客此刻的风险快照。
 *
 * ── 每次现算，不存分数 ────────────────────────────────────────────────────
 * 数据库里没有「某人多少分」这一列。理由写在 `scoring.ts` 顶部：存下来就会变成一个
 * 会漂移的派生值（衰减谁去跑、跑漏了怎么办），而这个项目已经在别处吃过那种亏。
 *
 * ── 查询是有界的 ──────────────────────────────────────────────────────────
 * 只在 `scoreQueryWindowDays()` 天之内取事件（缺省 10 个半衰期，140 天）。窗口之外
 * 的事件贡献小于原值的 1/1024，算不算对整数分没有影响，所以干脆不取 —— 换来一次
 * 走索引的有界扫描，而不是随表增长越来越慢的全量查询。
 */
export async function readRiskSnapshot(
  signals: VisitorSignals,
  now: Date = new Date(),
): Promise<RiskSnapshot> {
  const since = new Date(now.getTime() - scoreQueryWindowDays() * MS_PER_DAY);

  const [events, subjects] = await Promise.all([
    listEventsForSignals(signals, since),
    listSubjectsForSignals(signals),
  ]);

  const anchors = subjects
    .map(toAnchor)
    .filter((anchor): anchor is SubjectAnchor => anchor !== null);

  const raw = riskScore({
    events: events.map(toScoreEvent),
    anchors,
    visitor: signals,
    now,
  });

  /*
    取整。

    `scoring.ts` 刻意返回不取整的值（探针要能断言「一个半衰期恰好是一半」那种精度），
    但对外取整有两个好处：后台显示的是一个说得清的数；而阈值比较用的是同一个数 ——
    否则会出现「显示 250 分、却因为实际是 249.7 而被挡住」这种解释不通的情况。

    四舍五入而不是向下取整：向下取整会让基线 300 在有微小扣分时显示成 299，
    看起来像「无缘无故掉了一分」。
  */
  const score = Math.round(raw);

  return { score, level: riskLevel(score) };
}
