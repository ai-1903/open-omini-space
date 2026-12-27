import "server-only";

import { count, desc, eq, gte, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { articles, essays, moments, type CommentStatus } from "@/lib/db/schema";
import { getTimeContext } from "@/lib/site-settings";
import {
  formatDateNumeric,
  instantToZonedParts,
  zonedWallTimeToInstant,
} from "@/lib/time";
import { countCommentsByStatus } from "@/lib/services/comments";
import {
  getTrafficOverview,
  getTrafficTimeseries,
  type TrafficOverview,
  type TrafficPoint,
} from "@/lib/services/traffic";

/**
 * 后台概览（新版）的聚合读取。
 *
 * 为什么另起一个服务：新版概览需要的不是一张表的一次查询，而是三类内容的计数与
 * 总量、近一年按月分组、热门文章、今日流量共四组跨表聚合。语句写在页面里时，
 * 页面同时承担取数与排版，取数部分也无法被后续页面复用。
 *
 * 数据口径：计数一律读库实时值，不做估算、不写缓存。概览用于判断站点的当前状况，
 * 落后若干分钟的缓存会在刚发完文章时给出错误数字；个人站点的少量聚合查询代价可以
 * 忽略，而错一次就足以让人不再相信本页。
 *
 * 「总阅读」是文章、随笔、瞬息三张表 `view_count` 的合计。该列是可人工编辑的
 * 显示值（见 services/content-counts.ts），因此该数字是「对外显示的阅读总量」，
 * 而非「被读过多少次」的审计事实；本页需要的正是前者。
 *
 * 独立访客（UV）无数据来源：`traffic_events` 不存 IP 与指纹，服务层恒返回
 * `null`。界面必须显示「暂无」，不能用 0 或估算值冒充，理由在 traffic.ts。
 */

export type ContentCount = {
  total: number;
  published: number;
};

export type DashboardCounts = {
  articles: ContentCount;
  essays: ContentCount;
  moments: ContentCount;
  /** 按审核状态分组的评论数。 */
  comments: Record<CommentStatus, number>;
  totalComments: number;
  /** 三类内容对外显示的阅读量合计。 */
  totalReads: number;
};

type CountRow = { total: number; published: number; reads: number };

function countRow(rows: CountRow[]): CountRow {
  return rows[0] ?? { total: 0, published: 0, reads: 0 };
}

/** 概览顶部计数。 */
export async function getDashboardCounts(): Promise<DashboardCounts> {
  const [articleRows, essayRows, momentRows, commentCounts] = await Promise.all([
    db
      .select({
        total: count(),
        published:
          sql<number>`count(*) filter (where ${articles.status} = 'published')`.mapWith(
            Number,
          ),
        reads: sql<number>`coalesce(sum(${articles.viewCount}), 0)`.mapWith(Number),
      })
      .from(articles),
    db
      .select({
        total: count(),
        published:
          sql<number>`count(*) filter (where ${essays.status} = 'published')`.mapWith(
            Number,
          ),
        reads: sql<number>`coalesce(sum(${essays.viewCount}), 0)`.mapWith(Number),
      })
      .from(essays),
    db
      .select({
        total: count(),
        published:
          sql<number>`count(*) filter (where ${moments.status} = 'published')`.mapWith(
            Number,
          ),
        reads: sql<number>`coalesce(sum(${moments.viewCount}), 0)`.mapWith(Number),
      })
      .from(moments),
    countCommentsByStatus(),
  ]);

  const article = countRow(articleRows);
  const essay = countRow(essayRows);
  const moment = countRow(momentRows);

  return {
    articles: { total: article.total, published: article.published },
    essays: { total: essay.total, published: essay.published },
    moments: { total: moment.total, published: moment.published },
    comments: commentCounts,
    totalComments: Object.values(commentCounts).reduce(
      (sum, value) => sum + value,
      0,
    ),
    totalReads: article.reads + essay.reads + moment.reads,
  };
}

export type MonthlyWritingPoint = {
  /** `YYYY-MM`，站点时区下的月份。 */
  month: string;
  /** 图表横轴上的短标签，例如 `10月`。 */
  label: string;
  articles: number;
  essays: number;
  moments: number;
};

/**
 * 近若干个月的写作量。
 *
 * 按「创建时间」而非「发布时间」统计：写作节律回答的是「本月写了多少」，草稿也是
 * 写作；按发布时间会把仍在草稿中的内容隐去，读起来像当月未动笔。
 *
 * 月份按站点时区切分。直接对 `timestamptz` 截断会按服务器时区（多半是 UTC）分组，
 * 月初与月末的若干小时会落到相邻月份。
 */
export async function getMonthlyWritingActivity(
  months = 12,
): Promise<MonthlyWritingPoint[]> {
  const span = Math.min(Math.max(months, 1), 36);
  const { zone } = await getTimeContext();
  const nowParts = instantToZonedParts(new Date(), zone);

  const startIndex = nowParts.year * 12 + (nowParts.month - 1) - (span - 1);
  const startYear = Math.floor(startIndex / 12);
  const startMonth = (startIndex % 12) + 1;
  const start = zonedWallTimeToInstant(
    { year: startYear, month: startMonth, day: 1 },
    zone,
  );

  const articleMonth = sql<string>`to_char(date_trunc('month', ${articles.createdAt} AT TIME ZONE ${zone}), 'YYYY-MM')`;
  const essayMonth = sql<string>`to_char(date_trunc('month', ${essays.createdAt} AT TIME ZONE ${zone}), 'YYYY-MM')`;
  const momentMonth = sql<string>`to_char(date_trunc('month', ${moments.createdAt} AT TIME ZONE ${zone}), 'YYYY-MM')`;

  const [articleRows, essayRows, momentRows] = await Promise.all([
    db
      .select({ month: articleMonth, total: count() })
      .from(articles)
      .where(gte(articles.createdAt, start))
      .groupBy(sql`1`)
      .orderBy(sql`1`),
    db
      .select({ month: essayMonth, total: count() })
      .from(essays)
      .where(gte(essays.createdAt, start))
      .groupBy(sql`1`)
      .orderBy(sql`1`),
    db
      .select({ month: momentMonth, total: count() })
      .from(moments)
      .where(gte(moments.createdAt, start))
      .groupBy(sql`1`)
      .orderBy(sql`1`),
  ]);

  const buckets = new Map<
    string,
    { articles: number; essays: number; moments: number }
  >();

  const put = (
    rows: Array<{ month: string; total: number }>,
    key: "articles" | "essays" | "moments",
  ) => {
    for (const row of rows) {
      const bucket = buckets.get(row.month) ?? {
        articles: 0,
        essays: 0,
        moments: 0,
      };
      bucket[key] = row.total;
      buckets.set(row.month, bucket);
    }
  };

  put(articleRows, "articles");
  put(essayRows, "essays");
  put(momentRows, "moments");

  return Array.from({ length: span }, (_, offset) => {
    const index = startIndex + offset;
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    const key = `${year}-${String(month).padStart(2, "0")}`;
    const bucket = buckets.get(key) ?? {
      articles: 0,
      essays: 0,
      moments: 0,
    };

    return {
      month: key,
      label: `${month}月`,
      ...bucket,
    };
  });
}

export type PopularArticle = {
  id: string;
  title: string;
  slug: string;
  viewCount: number;
};

/** 热门文章：已发布内容按显示阅读量排序。 */
export async function getPopularArticles(limit = 5): Promise<PopularArticle[]> {
  const rows = await db
    .select({
      id: articles.id,
      title: articles.title,
      slug: articles.slug,
      viewCount: articles.viewCount,
    })
    .from(articles)
    .where(eq(articles.status, "published"))
    .orderBy(desc(articles.viewCount), desc(articles.updatedAt))
    .limit(Math.min(Math.max(limit, 1), 20));

  return rows;
}

export type TodayTraffic = {
  /** 站点时区下的今日日期，`YYYY-MM-DD`。 */
  day: string;
  overview: TrafficOverview;
  /** 今日 24 个小时的序列，无事件的桶补 0。 */
  series: TrafficPoint[];
};

/** 今日流量。汇总与逐小时序列一起取，两者共用同一个日期。 */
export async function getTodayTraffic(): Promise<TodayTraffic> {
  const time = await getTimeContext();
  const day = formatDateNumeric(new Date(), time);
  const range = { from: day, to: day };

  const [overview, series] = await Promise.all([
    getTrafficOverview(range),
    getTrafficTimeseries(range, "hour"),
  ]);

  return { day, overview, series };
}
