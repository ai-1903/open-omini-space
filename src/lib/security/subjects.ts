/**
 * 「评分主体」的命名规则。
 *
 * 纯数据，零依赖。它是**两张表之间的桥**：`security_events` 那三条特征是三个平铺的
 * 列（`user_id` / `device_id` / `ip_bucket`），而 `security_subjects` 把它们归一成一个
 * 带前缀的字符串（`user:<uuid>` / `device:<uuid>` / `ip:<网段>`）。这个模块是那个映射
 * 唯一被写下来的地方。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么前缀是必要的，而不是「存个值就够了」
 * ══════════════════════════════════════════════════════════════════════════
 * 没有前缀的话，一个 UID 与一个网段在库里长得一样，`kind` 就成了唯一能区分它们的
 * 东西 —— 而那意味着 `kind` 写错时没有任何东西能发现。加前缀之后，
 * `security_subjects_key_matches_kind` 这条 CHECK 能把「kind 说 device、key 却说
 * user」挡下来。
 *
 * 那种不一致是**静默失效**的：`kind` 决定正向加分的权重（user 1.0 / device 0.4 /
 * ip 0.1），两者对不上会让一个身份按错误的速率涨分，而界面上任何地方都看不出来。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么放在这一层而不是拼在 SQL 里
 * ══════════════════════════════════════════════════════════════════════════
 * 读路径（查主体）、写路径（登记事件时 upsert 主体）与探针都要构造这个字符串。
 * 三处各拼一次的话，改格式时改漏一处的症状是「主体查不到，于是一个老访客的信任分
 * 突然归零」—— 而它在功能上不报错，只是数字变小了。
 */

import type { RiskSignal, VisitorSignals } from "./scoring";

/**
 * 主体的三种类型。
 *
 * 与 `RiskSignal` 是同一个联合类型 —— 单独起一个名字是因为在数据库那一侧它叫
 * `kind`，而在评分的数学里它叫「信号」。两处指的是同一件事，但读代码的人在两处
 * 会问不同的问题。
 */
export type SubjectKind = RiskSignal;

export const SUBJECT_KINDS = ["user", "device", "ip"] as const;

/** 一个具体的、可落库的主体引用。`value` 保留原始值，便于按列查询事件。 */
export type SubjectRef = {
  kind: SubjectKind;
  /** `user:<uuid>` 形式。落进 `security_subjects.subject_key`。 */
  key: string;
  /** 去前缀的原始值。用来查 `security_events` 上对应的那一列。 */
  value: string;
};

/**
 * 拼一个主体 key。
 *
 * 不做任何转义或校验 —— 值本身要么是我们自己生成的 UUID（user / device），要么是
 * 从 IP 推出来的网段。**不要把用户可控的自由文本传进来**，那会让 `:` 的语义变得可疑。
 */
export function subjectKey(kind: SubjectKind, value: string): string {
  return `${kind}:${value}`;
}

/**
 * 把一个访客的三个信号收敛成一份主体清单，**丢掉所有为 null 的**。
 *
 * 丢空是这里唯一有分量的行为：一个未登录、没有设备 cookie、又拿不到 IP 的访客会产生
 * 一份空清单，于是既不登记主体也不参与评分 —— 那是正确的，而不是一个需要兜底的状态。
 */
export function subjectRefsFor(signals: VisitorSignals): SubjectRef[] {
  const refs: SubjectRef[] = [];

  if (signals.userId !== null) {
    refs.push({
      kind: "user",
      key: subjectKey("user", signals.userId),
      value: signals.userId,
    });
  }
  if (signals.deviceId !== null) {
    refs.push({
      kind: "device",
      key: subjectKey("device", signals.deviceId),
      value: signals.deviceId,
    });
  }
  if (signals.ipBucket !== null) {
    refs.push({
      kind: "ip",
      key: subjectKey("ip", signals.ipBucket),
      value: signals.ipBucket,
    });
  }

  return refs;
}

/**
 * 认不出的 kind 收敛到 `null`。
 *
 * 与 `providerById` 同一条理由：这里没有「保守的那一档」可兜。一个 kind 认不出的主体
 * 行参与评分时会取到 `undefined` 的权重，而 `undefined` 在乘法里产出 `NaN` —— 那会
 * 让整个分数变成 `NaN`，然后 `NaN < threshold` 恒为 `false`，于是**所有人永远不被挡**。
 * 悄悄坏掉比报错糟得多，所以这里必须能返回「不知道」。
 */
export function subjectKindOf(raw: unknown): SubjectKind | null {
  return (SUBJECT_KINDS as readonly string[]).includes(raw as string)
    ? (raw as SubjectKind)
    : null;
}
