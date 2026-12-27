import "server-only";

import { eventTypeById } from "@/lib/security/event-types";
import {
  countRecentEvents,
  listRecentEvents,
} from "@/lib/services/security-events";

/**
 * 系统日志的读路径 —— 「设置 - 隐私与安全性 - 行为日志」那一页用的。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与 `identity/console/audit.ts` 的分工
 * ══════════════════════════════════════════════════════════════════════════
 * 两张页面看的是**同一张表** `security_events`，区别只在范围与读者：
 *
 *   · 身份中心的「审计日志」（`/dashboard/identity/security/audit`）
 *     固定一个 `identity.` 前缀 —— 只有身份中心自己产生的事件（签发、撤销、
 *     授权、绑定）。读者是在排查「统一身份中心做了什么」的人。
 *
 *   · 这里的「系统日志」（`/dashboard/settings/security/log`）
 *     全表。人机验证、风险评分、评论防护、登录与注册那些**不属于身份中心**的
 *     行为也在里面。读者是在处理「有人在刷评论 / 被验证码挡住 / 分数掉了」的人，
 *     而那件事与「用户」「评论」那两页的运营工作是连着的。
 *
 * 📌 **两张页面的取数走同一条路**（`services/security-events.ts` 的
 * `listRecentEvents` / `countRecentEvents`）。谁也不是另一方的子集 —— 身份中心那些
 * 事件有它自己的一套字段语义，把它塞进这一页的筛选里只会让两边都变模糊。
 *
 * ⚠️ **不要在这里再写一份过滤条件。** 两页的 where 一旦不一致，症状是「同一段时间
 * 里两页的总数对不上」，而两页看起来都在正常工作。
 */

/** 一页多少条。与身份中心那个审计页取同一个数，两列表翻起来的节奏一致。 */
export const PAGE_SIZE = 50;

/**
 * 一行系统日志。
 *
 * ⚠️ **不解析 `metadata`，直接原样带出去。** 它那一列在库里**永不索引**（见
 * `schema.ts` 该列注释），是给人看的细节而不是可查询的字段；在服务端挑挑拣拣地
 * 展开它，等于给「这份结构长什么样」加了一层没人维护的约定。
 *
 * ⚠️ **不带用户名。** 与身份中心那个 `IdentityEvent` 同一条理由：一页五十条去目录里
 * 逐个取人，是五十次查询，而这个列表的用途是**追时间线**，不是认人。uuid 前 8 位够把它
 * 与「用户」那一页对上。
 */
export type SystemEvent = {
  id: string;
  /** 登记过的类型 id，例如 `captcha.rejected`。 */
  type: string;
  /** 登记过的可读名，例如「验证失败」。取不到时退回 `type` 本身。 */
  label: string;
  /** `negative` / `neutral` / `positive`，写入那一刻的快照。 */
  kind: string;
  occurredAt: Date;
  /** IP **网段**，不是完整地址（见 `schema.ts` 该列注释）。 */
  ipBucket: string | null;
  /** 事件归属的用户。匿名行为为 `null`。 */
  userId: string | null;
  /** 产生这条事件的功能入口，例如 `auth.adminLogin`。没有就是 `null`。 */
  feature: string | null;
  metadata: Record<string, unknown> | null;
};

/** 按性质筛选时能取的值。`undefined` 是「全部」。 */
export type SystemEventKind = "negative" | "neutral" | "positive";

/**
 * 这一页要显示的那一批。
 *
 * ⚠️ `page` 从地址栏来，**这里再夹一次下限**。服务端组件拿到的 `searchParams` 是
 * 字符串，`?page=-3` 会算出一个负的 offset —— 而 Postgres 对负 offset 是直接报错，
 * 界面上看起来就是「这一页坏了」。
 */
export async function listSystemEvents(input: {
  page: number;
  kind?: SystemEventKind;
}): Promise<{ items: SystemEvent[]; total: number }> {
  const page = Math.max(1, Math.trunc(input.page));
  const filter = input.kind ? { kind: input.kind } : {};

  const [rows, total] = await Promise.all([
    listRecentEvents({
      ...filter,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    }),
    countRecentEvents(filter),
  ]);

  return { items: rows.map(toSystemEvent), total };
}

function toSystemEvent(row: {
  id: string;
  type: string;
  kind: string;
  occurredAt: Date;
  ipBucket: string | null;
  userId: string | null;
  feature: string | null;
  metadata: Record<string, unknown> | null;
}): SystemEvent {
  return {
    id: row.id,
    type: row.type,
    /*
      取不到就退回 `type` 本身，而不是空着：库里可能有一条**未登记**的类型
      （`recordEvent` 会拒绝写入，但改过登记表之后历史行仍在）。那一行要能显示出来，
      否则界面上会出现一条「什么都没有的事件」。
    */
    label: eventTypeById(row.type)?.label ?? row.type,
    kind: row.kind,
    occurredAt: row.occurredAt,
    ipBucket: row.ipBucket,
    userId: row.userId,
    feature: row.feature,
    metadata: row.metadata,
  };
}
