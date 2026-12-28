import "server-only";

import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  like,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { db } from "@/lib/db";
import {
  securityEvents,
  securitySubjects,
  type SecurityEvent,
  type SecuritySubject,
} from "@/lib/db/schema";
import { eventTtlDays, eventTypeById } from "@/lib/security/event-types";
import {
  subjectKey,
  subjectRefsFor,
  type SubjectKind,
  type SubjectRef,
} from "@/lib/security/subjects";
import type { VisitorSignals } from "@/lib/security/scoring";

/**
 * 行为日志与评分主体的数据访问。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一层不碰请求上下文
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `services/comments.ts` 同一条分工：IP、cookie、会话属于**请求**，不属于业务。
 * 想知道「现在是谁」的代码在 `lib/security/context.ts` 里，它把结果摊成三个值的
 * `VisitorSignals` 再传进来。
 *
 * 这样分的直接好处是这一层能被探针完整地测 —— `scripts/probe-security-events.ts`
 * 不需要伪造一个请求就能验证登记、查询与清理。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  登记事件会顺带把主体「碰」一下
 * ══════════════════════════════════════════════════════════════════════════
 * `recordEvent` 不只是一条 INSERT：它同时 upsert 这个访客的三个主体行，把
 * `lastSeenAt` 推到现在。这是主体行**唯一**的产生方式 —— 也就是说，一个身份是在
 * 「第一次做了某件被记录的事」时才诞生的，而不是在他第一次访问站点时。
 *
 * 这个取舍是有意的：读路径（渲染页面、判定要不要验证）**不该写库**，否则每个匿名
 * 访客的每次刷新都会写三行。代价是「首次出现」实际上是「首次有行为」，对正向加分
 * 而言这个差别是几天，而它换来读路径的干净。
 */

/* -------------------------------------------------------------------------- */
/* 类型                                                                        */
/* -------------------------------------------------------------------------- */

export type RecordEventInput = {
  /** 必须在 `lib/security/event-types.ts` 里登记过，否则拒绝写入（见下）。 */
  type: string;
  userId?: string | null;
  deviceId?: string | null;
  ipBucket?: string | null;
  /** 正文归一化后的哈希。**不要传正文本身。** */
  contentHash?: string | null;
  feature?: string | null;
  provider?: string | null;
  metadata?: Record<string, unknown> | null;
  /**
   * 事件发生的时刻。默认是现在。
   *
   * 允许调用方指定，是因为探针需要背填时间才能验证衰减 —— 而「一条事件在恰好一个
   * 半衰期之前贡献恰好一半」这个断言，靠等是等不出来的。
   */
  at?: Date;
};

/** 后台日志的筛选条件。本轮没有界面，这一组参数是给它的。 */
export type EventLogFilter = {
  kind?: string;
  /** 等值。只看某一种事件。 */
  type?: string;
  /** 前缀。看某一族事件，例如 `identity.` 开头的全部。与 `type` 互不替代。 */
  typePrefix?: string;
  feature?: string;
  userId?: string;
  deviceId?: string;
  since?: Date;
  until?: Date;
  limit?: number;
  offset?: number;
};

/** 事务执行器。与 `services/tags.ts`、`services/article-placement.ts` 同一套写法。 */
type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

const MS_PER_DAY = 86_400_000;
const DEFAULT_LOG_LIMIT = 50;
const MAX_LOG_LIMIT = 200;

/* -------------------------------------------------------------------------- */
/* 写入                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 登记一条行为事件。返回它是否真的被写进去了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  认不出的类型：**拒绝写入，并打印告警**，而不是抛错
 * ══════════════════════════════════════════════════════════════════════════
 * 数据库那一列是 `text`（理由见 `event-types.ts` 顶部），所以「类型是否合法」这件事
 * 只能在这里判。判的后果有两种选择：
 *
 *   抛错 —— 一个拼错的事件类型会让**用户的提交失败**。安全校验的旁路记录不该有权
 *          否决一个正常的评论，那属于「日志写不进去就不让干活」，是反的。
 *   跳过 —— 用户的请求照常完成，而开发时控制台里明明白白地写着哪个类型没登记。
 *
 * 选后者。返回 `false` 而不是 `void`，是为了让探针能断言「未注册的类型确实没落库」，
 * 而不是只能靠读日志。
 */
export async function recordEvent(input: RecordEventInput, executor?: Executor): Promise<boolean> {
  const definition = eventTypeById(input.type);

  if (!definition) {
    console.warn(
      `[security] 拒绝记录未登记的事件类型 "${input.type}"。` +
        `它需要先出现在 lib/security/event-types.ts 的 EVENT_TYPES 里。`,
    );
    return false;
  }

  const occurredAt = input.at ?? new Date();
  const expiresAt = new Date(
    occurredAt.getTime() + eventTtlDays(definition.id) * MS_PER_DAY,
  );

  const signals: VisitorSignals = {
    userId: input.userId ?? null,
    deviceId: input.deviceId ?? null,
    ipBucket: input.ipBucket ?? null,
  };

  const refs = subjectRefsFor(signals);

  /*
    一个事务里做两件事：碰主体、写事件。

    分开做的话，最坏情况是「事件写进去了、主体没建」—— 那条事件会永久地不参与任何
    人的评分（因为它对应的主体不存在），而它看起来完全正常。合起来之后要么都成、
    要么都不成。
  */
  const write = async (tx: Executor) => {
    if (refs.length > 0) {
      await touchSubjects(tx, refs, occurredAt);
    }

    await tx.insert(securityEvents).values({
      type: definition.id,
      /*
        `kind` 取自注册表，而不是让调用方传。它是一条**快照**（见 schema.ts 那张表的
        注释），而快照必须与「当时注册表里怎么写的」一致 —— 让调用方传的话，一个
        手滑的 `kind: "positive"` 就能让一次攻击行为在日志里显示成好事。
      */
      kind: definition.kind,
      userId: signals.userId,
      deviceId: signals.deviceId,
      ipBucket: signals.ipBucket,
      contentHash: input.contentHash ?? null,
      feature: input.feature ?? null,
      provider: input.provider ?? null,
      metadata: input.metadata ?? null,
      occurredAt,
      expiresAt,
    });
  };

  if (executor) await write(executor);
  else await db.transaction(write);

  return true;
}

/**
 * 登记一次「完成了人机验证」，把主体的通过计数加一。
 *
 * 单独一个函数而不是让 `recordEvent` 顺带做，是因为**不是每次通过都值得记一条事件**
 * （那会让日志被正常用户的成功验证淹没），但「通过了几次」这个计数以后很可能有用 ——
 * 反复失败又突然通过是可疑的，而现在多存一个整数远比以后回填历史便宜。
 */
export async function recordVerificationPass(
  refs: readonly SubjectRef[],
  at: Date = new Date(),
): Promise<void> {
  if (refs.length === 0) return;

  await db
    .insert(securitySubjects)
    .values(
      refs.map((ref) => ({
        subjectKey: ref.key,
        kind: ref.kind,
        firstSeenAt: at,
        lastSeenAt: at,
        verificationPassCount: 1,
      })),
    )
    .onConflictDoUpdate({
      target: securitySubjects.subjectKey,
      set: {
        lastSeenAt: at,
        // 自增交给数据库做 —— 读-改-写会在并发提交下丢掉计数。
        verificationPassCount: sql`${securitySubjects.verificationPassCount} + 1`,
      },
    });
}

/**
 * upsert 一批主体，只把 `lastSeenAt` 推向现在。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  `firstSeenAt` **刻意不在 `set` 里**
 * ══════════════════════════════════════════════════════════════════════════
 * 它是正向加分的锚点：分数按「这个身份存在了多久」累积。把它写进 `set` 的话，每次
 * 有事件发生锚点就会被推到当下，于是**越活跃的人涨分越慢，最后永远停在 0** ——
 * 而它的症状是「老用户的信任分莫名其妙一直是零」，从界面上完全看不出原因。
 *
 * 它只在 INSERT 那一支生效（`values()` 里的 `firstSeenAt`），而 INSERT 只在冲突时
 * 发生一次。
 */
async function touchSubjects(
  tx: Executor,
  refs: readonly SubjectRef[],
  at: Date,
): Promise<void> {
  await tx
    .insert(securitySubjects)
    .values(
      refs.map((ref) => ({
        subjectKey: ref.key,
        kind: ref.kind,
        firstSeenAt: at,
        lastSeenAt: at,
      })),
    )
    .onConflictDoUpdate({
      target: securitySubjects.subjectKey,
      set: { lastSeenAt: at },
    });
}

/* -------------------------------------------------------------------------- */
/* 读取                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 三个信号各自对应的等值条件，丢掉为 null 的。
 *
 * 返回空数组是**有意义的**：那表示这个访客没有任何可归属的信号，于是他不匹配任何
 * 事件。调用方据此直接返回空结果，而不是拼一个 `WHERE NULL = NULL` 出来 ——
 * 后者在 SQL 里恒为 unknown，会把整条 `or` 变成一行都匹配不上，看起来「工作正常」
 * 但其实是另一回事。
 */
function signalConditions(signals: VisitorSignals): SQL[] {
  const conditions: SQL[] = [];

  if (signals.userId !== null) {
    conditions.push(eq(securityEvents.userId, signals.userId));
  }
  if (signals.deviceId !== null) {
    conditions.push(eq(securityEvents.deviceId, signals.deviceId));
  }
  if (signals.ipBucket !== null) {
    conditions.push(eq(securityEvents.ipBucket, signals.ipBucket));
  }

  return conditions;
}

/**
 * 取某个访客在时间窗口内的全部事件。
 *
 * 三条信号是「或」的关系：任何一条命中就取回来。至于**该算多重**，由 `scoring.ts`
 * 的 `signalStrength` 决定 —— 这里只负责取，不负责判。
 *
 * 窗口由调用方给（`scoreQueryWindowDays()`），这样查询是有界的、走索引的。
 */
export async function listEventsForSignals(
  signals: VisitorSignals,
  since: Date,
): Promise<SecurityEvent[]> {
  const conditions = signalConditions(signals);
  if (conditions.length === 0) return [];

  return db
    .select()
    .from(securityEvents)
    .where(and(gte(securityEvents.occurredAt, since), or(...conditions)))
    .orderBy(desc(securityEvents.occurredAt));
}

/** 取某个访客的三个主体行（存在的那些）。用于正向加分的锚点。 */
export async function listSubjectsForSignals(
  signals: VisitorSignals,
): Promise<SecuritySubject[]> {
  const refs = subjectRefsFor(signals);
  if (refs.length === 0) return [];

  return db
    .select()
    .from(securitySubjects)
    .where(
      inArray(
        securitySubjects.subjectKey,
        refs.map((ref) => ref.key),
      ),
    );
}

/**
 * 这个访客最近有没有提交过同一份正文。
 *
 * 只回一个布尔而不是把行取回来：调用方要的只是「命中过没有」，而返回行意味着正文
 * 哈希会在两层之间流动 —— 它不该离开这个模块的边界更远。
 */
export async function hasRecentContentHash(
  contentHash: string,
  signals: VisitorSignals,
  since: Date,
): Promise<boolean> {
  const conditions = signalConditions(signals);
  if (conditions.length === 0) return false;

  const rows = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.contentHash, contentHash),
        gte(securityEvents.occurredAt, since),
        or(...conditions),
      ),
    )
    .limit(1);

  return rows.length > 0;
}

/**
 * 把这个过滤器翻译成 where 条件。两条读路径共用，见下面 `listRecentEvents`。
 */
function logConditions(filter: EventLogFilter): SQL[] {
  const conditions: SQL[] = [];

  if (filter.kind) conditions.push(eq(securityEvents.kind, filter.kind));
  if (filter.type) conditions.push(eq(securityEvents.type, filter.type));
  if (filter.feature) conditions.push(eq(securityEvents.feature, filter.feature));
  if (filter.userId) conditions.push(eq(securityEvents.userId, filter.userId));
  if (filter.deviceId) conditions.push(eq(securityEvents.deviceId, filter.deviceId));

  /*
    ⚠️ `typePrefix` 与 `type` 是两件事，别用一个兼两个。

    `type` 是等值（「只看 captcha.rejected 这一种」），`typePrefix` 是前缀
    （「identity. 开头的全部」）。混成一个的话，「筛某一类」与「筛某一个」在
    界面上会长得一模一样，而它们要的结果差很多。

    ⚠️ 前缀里的 `%` 与 `_` 要转义。类型名是代码里登记的常量，今天不含这两个字符 ——
    但它是从**查询参数**来的路径，而 `%` 一旦漏进去就成了通配符：`?type=%` 会变成
    「全部」，界面上看起来仍然正常。
  */
  if (filter.typePrefix) {
    conditions.push(
      like(
        securityEvents.type,
        `${filter.typePrefix.replace(/[\\%_]/g, (m) => `\\${m}`)}%`,
      ),
    );
  }

  if (filter.since) conditions.push(gte(securityEvents.occurredAt, filter.since));
  if (filter.until) conditions.push(lte(securityEvents.occurredAt, filter.until));

  return conditions;
}

/**
 * 后台日志用的分页查询。界面在「设置 - 隐私与安全性 - 行为日志」，
 * 身份中心那个审计页也走这一条（它只是固定了一个 `identity.` 前缀）。
 *
 * 载荷里只有事件本身，没有权重 —— 权重是内部评分细节，不进任何对外结构
 * （见 `scoring.ts` 顶部那条「打分细节不外传」）。
 */
export async function listRecentEvents(
  filter: EventLogFilter = {},
): Promise<SecurityEvent[]> {
  const conditions = logConditions(filter);

  const limit = Math.min(
    Math.max(filter.limit ?? DEFAULT_LOG_LIMIT, 1),
    MAX_LOG_LIMIT,
  );

  return db
    .select()
    .from(securityEvents)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(securityEvents.occurredAt), desc(securityEvents.id))
    .limit(limit)
    .offset(Math.max(filter.offset ?? 0, 0));
}

/**
 * 导出用：返回**全部**匹配行，不分页、不受 `MAX_LOG_LIMIT` 限制。
 *
 * ⚠️ 它与 `listRecentEvents` 是两条路，不能互相顶替：那一条的 `limit` 有上限
 * （200），因为它是给界面翻页用的 —— 一个能被查询参数推到无限大的 limit 就是一次
 * 拒绝服务。而导出**要的就是全部**，它的量由保留策略（`eventTtlDays()`）限住，
 * 不是由这张表的历史长度限住。
 *
 * 顺序与分页版一致，这样导出的第 N 行与界面上第 N 行是同一条。
 */
export async function listEventsForExport(
  filter: EventLogFilter = {},
): Promise<SecurityEvent[]> {
  const conditions = logConditions(filter);

  return db
    .select()
    .from(securityEvents)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(securityEvents.occurredAt), desc(securityEvents.id));
}

/**
 * 同一个过滤器下**一共有多少条**，分页页码要用。
 *
 * ⚠️ 与 `listRecentEvents` 分开是必要的，不是拆分癖：两个查询的 where 必须逐字
 * 一致，否则会出现「第二页是空的」或者「页码比实际多一页」—— 而症状看起来像
 * 查询写错了。所以两者共用一个 `logConditions()`，**不要各写一份**。
 */
export async function countRecentEvents(
  filter: EventLogFilter = {},
): Promise<number> {
  const conditions = logConditions(filter);

  const [row] = await db
    .select({ total: count() })
    .from(securityEvents)
    .where(conditions.length > 0 ? and(...conditions) : undefined);

  return row?.total ?? 0;
}

/* -------------------------------------------------------------------------- */
/* 清理                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 删掉已经过期的日志行，返回删了几条。
 *
 * ── 为什么它删的是事件，而不是主体 ──────────────────────────────────────────
 * `security_subjects` **没有** TTL，而且绝不能有：它是正向加分的锚点，删掉一个主体
 * 等于让那个身份的信任分归零。事件过期是有意的（依据不必永久保留），而主体过期不是。
 *
 * ── 谁来调用它 ──────────────────────────────────────────────────────────────
 * `lib/scheduler.ts` 的 `TASKS` 里的一项「过期的行为日志」。在此之前没有任何自动
 * 调用点，于是本表一直在无上限增长。
 *
 * 也可以手工调用 —— 探针直接调用来验证「只删过期的」。
 */
export async function pruneExpiredEvents(now: Date = new Date()): Promise<number> {
  const deleted = await db
    .delete(securityEvents)
    .where(lt(securityEvents.expiresAt, now))
    .returning({ id: securityEvents.id });

  return deleted.length;
}

/* -------------------------------------------------------------------------- */
/* 重导出                                                                      */
/* -------------------------------------------------------------------------- */

export { subjectKey };
export type { SubjectKind, SubjectRef };
