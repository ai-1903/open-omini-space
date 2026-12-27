import "server-only";

import { securityEvents } from "@/lib/db/schema";
import { eventTypeById } from "@/lib/security/event-types";
import {
  countRecentEvents,
  listEventsForExport,
  listRecentEvents,
} from "@/lib/services/security-events";

import { normalizePaging, type Paged, type PageInput } from "./shared";

/*
  审计日志 —— `identity.*` 那一部分的行为事件。

  ══════════════════════════════════════════════════════════════════════════
  这一页只覆盖 `identity.` 那一族，全量的那个界面是另一页
  ══════════════════════════════════════════════════════════════════════════
  全表的界面做在**设置 - 隐私与安全性 - 行为日志 - 系统日志**
  （`/dashboard/settings/security/log`）。两页的读者不同：那边是在处理
  「有人在刷评论 / 被验证码挡住 / 分数掉了」的人，这边是在排查「统一身份中心
  做了什么」的人。合并的话，筛选条要同时服务两种扫法 —— 理由写在那两页的文件头上。

  所以这里的查询**默认就带前缀 `identity.`**，而不是「不传就返回全表」：
  这个函数叫 `listIdentityEvents`，返回评论垃圾事件不是它的职责，而一个名字与
  行为对不上的函数，下一次会被人在别处误用。

  ══════════════════════════════════════════════════════════════════════════
  取数走服务层那条路，这里不再自己拼查询
  ══════════════════════════════════════════════════════════════════════════
  它此前有一条自己的查询，与 `services/security-events.ts` 的 `listRecentEvents`
  是同一件事写了两遍。2026-09-15 收口：`listRecentEvents` / `countRecentEvents`
  补上了前缀、时间区间与总数，这里改成转手。

  ⚠️ **过滤条件只在服务层写一次。** 两边各补一个的话，症状是「审计页筛出来的与
  全量日志筛出来的不一样」—— 而两页看起来都在正常工作。
*/

export type IdentityEvent = {
  id: string;
  /** 登记过的类型 id，例如 `identity.tokenRevoked`。 */
  type: string;
  /**
   * 类型的可读名，取自 `event-types.ts` 的注册表（例如「撤销令牌」）。
   *
   * 页面拿它显示。没有它的话，界面上摆的就是 `identity.consentRevoked` 这种
   * 只对写代码的人有意义的字符串。取不到时退回 `type` 本身 ——
   * 库里有一条未登记的类型时，那一行仍然要显示出来，而不是空着。
   */
  label: string;
  /** `negative` / `neutral` / `positive`，写入那一刻的快照。 */
  kind: string;
  occurredAt: Date;
  /**
   * IP **网段**，例如 `203.0.113.0/24` —— 不是完整地址（见 `schema.ts` 该列注释）。
   *
   * ⚠️ 契约文档里这个字段叫 `ipPrefix`，而库里那一列叫 `ip_bucket`。这里用**列名**：
   * `ipPrefix` 在整个项目里没有任何东西叫这个名字，用它会让人以为它是另一个来源。
   */
  ipBucket: string | null;
  /** 事件归属的用户。匿名行为为 `null`。 */
  userId: string | null;
  /** 该列**永不索引**（见 schema）。是细节，不是可以拿来查询的字段。 */
  metadata: Record<string, unknown> | null;
  /**
   * 这一行的保留期限。
   *
   * 暴露出来是因为**这些日志会自己消失**（`eventTtlDays(type)` 之后由清理任务删掉）。
   * 界面上「怎么三个月前的记录没了」这个问题，答案就在这里 —— 而不是一个 bug。
   */
  expiresAt: Date;
};

/*
  ⚠️ **契约里还有一个 `userAgent` 字段，这里没有** —— `security_events` 表
  根本没有那一列（只有 `deviceId` / `ipBucket` / `provider`）。写不出一个没有
  来源的字段，所以它被去掉了，而不是填 `null` 装作有。详见协商区。
*/

/** 身份事件共用的前缀。不传 `type` 时就是它。 */
const IDENTITY_TYPE_PREFIX = "identity.";

/**
 * 这个字符串是不是一个登记过的身份事件类型。
 *
 * 界面与导出**都要**过这一关，所以它在这里而不是各写一遍：
 *
 *   · 页面：地址栏上写一个别的类型时退回「全部」，而不是显示一个空列表
 *     （空列表读起来像「这段时间什么都没发生」）
 *   · 导出：`type` 从查询串来，不校验的话它可以**绕过页面**去导出别的类别的日志 ——
 *     页面上只能看见 `identity.*`，而导出能拿到全部，那道界线就白画了
 *
 * 判据是「已登记 + 以 `identity.` 开头」两条。只查前缀不够：`identity.` 后面接一个
 * 没登记的名字会得到一个永远空的查询，而那看起来像没有数据。
 */
export function isIdentityEventType(value: string): boolean {
  return value.startsWith(IDENTITY_TYPE_PREFIX) && eventTypeById(value) !== null;
}

type EventFilter = {
  /**
   * **等值**匹配，取值必须是登记过的完整 id。
   *
   * ⚠️ 它此前是前缀匹配。改成等值是为了与全量日志那条读路径对齐 —— 见下面
   * `serviceFilter()` 里的说明。
   */
  type?: string;
  /** 闭区间（含 `since` 那一刻）。 */
  since?: Date;
  /** 闭区间（含 `until` 那一刻）—— 「查到 9 月 12 日」应当把 12 日算进去。 */
  until?: Date;
};

/*
  ⚠️ 这里此前有一份**自己的** `conditionsFor()`（前缀 LIKE + 时间区间）与一条自己拼的
  查询，服务层 `services/security-events.ts` 那边另有一条 `listRecentEvents()`。

  那是同一件事写了两遍 —— 上面那段注释原本就记着这笔账（「真要去重的话，是把那三样
  加到他那边，然后这里改成转手」）。2026-09-15 做了：三样（前缀、时间区间、总数）
  已经加到 `listRecentEvents` / `countRecentEvents` 上，这里改成转手。

  ⚠️ **转手之后两者的 where 必须逐字一致**，所以过滤条件只在服务层写一次。
  在两边各补一个条件，症状是「审计页筛出来的与全量日志筛出来的不一样」——
  而两页看起来都在正常工作。
*/
function serviceFilter(filter: EventFilter) {
  return {
    /*
      ⚠️ 给的是 `type`（等值）而不是前缀，与改动前**不同**，而且更准。

      此前把 `type` 当 `LIKE 'x%'` 用，于是 `?type=identity.totp` 会连
      `identity.totpEnabled` / `identity.totpFailed` 一起筛出来。页面那一层已经用
      `isIdentityEventType()` 把取值限定在登记过的完整 id 上，所以那个差别今天看不出来 ——
      但把「筛一个」写成「筛一族」，迟早会有一条日志莫名其妙地混进来。

      没有指定类型时才是前缀：整族 `identity.`。
    */
    ...(filter.type
      ? { type: filter.type }
      : { typePrefix: IDENTITY_TYPE_PREFIX }),
    since: filter.since,
    until: filter.until,
  };
}

function toEvent(row: typeof securityEvents.$inferSelect): IdentityEvent {
  return {
    id: row.id,
    type: row.type,
    label: eventTypeById(row.type)?.label ?? row.type,
    kind: row.kind,
    occurredAt: row.occurredAt,
    ipBucket: row.ipBucket,
    userId: row.userId,
    metadata: row.metadata,
    expiresAt: row.expiresAt,
  };
}

/** 分页的审计列表。排序是确定性的（`occurredAt desc, id`），否则翻页会重复或漏项。 */
export async function listIdentityEvents(
  input: PageInput & EventFilter = {},
): Promise<Paged<IdentityEvent>> {
  const { limit, offset } = normalizePaging(input);
  const filter = serviceFilter(input);

  const [rows, total] = await Promise.all([
    listRecentEvents({ ...filter, limit, offset }),
    countRecentEvents(filter),
  ]);

  return { items: rows.map(toEvent), total };
}

/**
 * 导出用：返回**全部**匹配行，不分页。
 *
 * 没有上限是契约里写死的取舍（「控制台量级下可接受；将来大了再改流式」），
 * 而它在这里是可承受的，因为**事件自带保留期**：`eventTtlDays()` 到了之后行会被
 * 清理任务删掉，所以「全部」是被保留策略限住的，不是被这张表的历史长度限住的。
 * 顺序与分页版一致，这样导出的第 N 行与界面上第 N 行是同一条。
 */
export async function listIdentityEventsForExport(
  input: EventFilter = {},
): Promise<IdentityEvent[]> {
  const rows = await listEventsForExport(serviceFilter(input));

  return rows.map(toEvent);
}
