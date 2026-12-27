import "server-only";

import { and, count, desc, eq, gte, isNotNull, lt, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { articles, essays, moments } from "@/lib/db/schema";
import {
  getMonthlyWritingActivity,
  type MonthlyWritingPoint,
} from "@/lib/services/dashboard";
import { getTimeContext } from "@/lib/site-settings";
import { addFixedDays, formatDate, instantToZonedParts, zoneOffsetMs, zonedWallTimeToInstant } from "@/lib/time";

/**
 * 首页「更新频率」模块的数据。
 *
 * 写作节律复用后台概览的月度聚合（按 createdAt、站点时区切月），口径与后台
 * 「写作节律」一致：草稿同样计入写作量。
 *
 * 日热力图按 publishedAt 统计已发布内容，与月度写作量区分。
 * 最近更新另取三张内容表已发布行的最大 updatedAt —— 前台展示的时间只覆盖对外可见
 * 的内容，草稿的编辑时间不进入该值。服务并行读取聚合与更新时间，组件层不做查询。
 */

export type HomeWritingMonth = MonthlyWritingPoint;

export type HomeWritingSplit = {
  articles: number;
  essays: number;
  moments: number;
};

export type HomeWritingDay = HomeWritingSplit & {
  date: string;
  count: number;
};

export type HomeWritingLatest = {
  /** 内容类型名；取值：文章、随笔、瞬息。 */
  kind: string;
  /** 站点时区下的日期，例如 `2026年10月18日`。 */
  date: string;
};

export type HomeWritingActivity = {
  /** 近十二个月，按时间升序。 */
  months: HomeWritingMonth[];
  /** 站点时区下含今日的近 365 天，按发布时间计数。 */
  days: HomeWritingDay[];
  /** 近十二个月写作总量（文章、随笔、瞬息合计）。 */
  total: number;
  /** 近十二个月分类型小计。 */
  split: HomeWritingSplit;
  /** 最近一次已发布内容的更新时间；无已发布内容时为 null。 */
  latest: HomeWritingLatest | null;
};

/** 首页「更新频率」模块的完整数据。 */
export async function getHomeWritingActivity(): Promise<HomeWritingActivity> {
  const [months, latest, days] = await Promise.all([
    getMonthlyWritingActivity(12),
    getLatestPublishedUpdate(),
    getDailyPublishedActivity(),
  ]);

  const split = months.reduce<HomeWritingSplit>(
    (sum, point) => ({
      articles: sum.articles + point.articles,
      essays: sum.essays + point.essays,
      moments: sum.moments + point.moments,
    }),
    { articles: 0, essays: 0, moments: 0 },
  );

  return {
    months,
    days,
    total: split.articles + split.essays + split.moments,
    split,
    latest,
  };
}

async function getDailyPublishedActivity(): Promise<HomeWritingDay[]> {
  const { zone } = await getTimeContext();
  const now = new Date();
  const { year, month, day } = instantToZonedParts(now, zone);
  // PostgreSQL 文本偏移使用 POSIX 符号，固定偏移以区间传入。
  const sqlZone = /^[+-]/.test(zone)
    ? sql`make_interval(mins => ${zoneOffsetMs(zone, now) / 60_000})`
    : sql`${zone}::text`;
  // 在 UTC 上推进日历标签，查询边界再转换成站点时区的实际时间。
  const today = new Date(Date.UTC(year, month - 1, day));
  const start = addFixedDays(today, -364);
  const end = addFixedDays(today, 1);
  const toInstant = (date: Date) => zonedWallTimeToInstant({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  }, zone);

  const from = toInstant(start);
  const until = toInstant(end);
  const days = new Map<string, HomeWritingDay>();
  for (let date = start; date < end; date = addFixedDays(date, 1)) {
    const key = date.toISOString().slice(0, 10);
    days.set(key, { date: key, count: 0, articles: 0, essays: 0, moments: 0 });
  }

  const daysByKind = [
    ["articles", articles],
    ["essays", essays],
    ["moments", moments],
  ] as const;
  await Promise.all(daysByKind.map(async ([kind, table]) => {
    const rows = await db
      .select({
        date: sql<string>`to_char(${table.publishedAt} AT TIME ZONE ${sqlZone}, 'YYYY-MM-DD')`,
        total: count(),
      })
      .from(table)
      .where(and(
        eq(table.status, "published"),
        gte(table.publishedAt, from),
        lt(table.publishedAt, until),
        kind === "essays" ? or(eq(essays.isPrivate, false), isNotNull(essays.privatePasswordHash)) : undefined,
      ))
      .groupBy(sql`1`);

    for (const { date, total } of rows) {
      const bucket = days.get(date);
      if (!bucket) continue;
      bucket[kind] = total;
      bucket.count += total;
    }
  }));

  return [...days.values()];
}

type PublishedUpdate = {
  at: Date;
  kind: string;
};

/**
 * 已发布内容里最近的一次更新。
 *
 * 三张表各取一行再比较，而不是在 SQL 里做 UNION：行数固定为三，比较留在类型明确的
 * 位置，也避免把三份不同的表结构拼成同一条语句。已发布行的 publishedAt 非空由数据库
 * 的 CHECK 约束保证（见 schema 里 articles、essays、moments 三处），因此此处只按
 * status 过滤即可。
 */
async function getLatestPublishedUpdate(): Promise<HomeWritingLatest | null> {
  const [articleRows, essayRows, momentRows] = await Promise.all([
    db
      .select({ at: articles.updatedAt })
      .from(articles)
      .where(eq(articles.status, "published"))
      .orderBy(desc(articles.updatedAt))
      .limit(1),
    db
      .select({ at: essays.updatedAt })
      .from(essays)
      .where(eq(essays.status, "published"))
      .orderBy(desc(essays.updatedAt))
      .limit(1),
    db
      .select({ at: moments.updatedAt })
      .from(moments)
      .where(eq(moments.status, "published"))
      .orderBy(desc(moments.updatedAt))
      .limit(1),
  ]);

  const candidates: PublishedUpdate[] = [];

  if (articleRows[0]) candidates.push({ at: articleRows[0].at, kind: "文章" });
  if (essayRows[0]) candidates.push({ at: essayRows[0].at, kind: "随笔" });
  if (momentRows[0]) candidates.push({ at: momentRows[0].at, kind: "瞬息" });

  if (candidates.length === 0) return null;

  const newest = candidates.reduce((best, item) =>
    item.at > best.at ? item : best,
  );
  const time = await getTimeContext();

  return { kind: newest.kind, date: formatDate(newest.at, time) };
}
