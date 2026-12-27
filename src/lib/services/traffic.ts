import "server-only";

import {
  and,
  count,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { db } from "@/lib/db";
import {
  articles,
  categories,
  essayTopics,
  essays,
  moments,
  pages,
  trafficEvents,
  travelTracks,
} from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { isIndexablePath } from "@/lib/services/indexable-urls";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { PATH_SLOTS } from "@/lib/site-paths";
import { SITE_ROUTES } from "@/lib/site-routes";
import { getTimeContext } from "@/lib/site-settings";

/**
 * 推流优化的读取服务。
 *
 * ── 数据从哪来 
 * 只有一张事实表 `traffic_events`（见 `db/schema.ts`）：入站打开记一条 `inbound`，
 * 文章/随笔被读记一条 `read`。聚合全部在查询时做，不维护预聚合表 —— 个人站点的事件
 * 量级下 `date_trunc` 足够快，而预聚合表要处理「写入成功、聚合失败」此第三种状态。
 *
 * ── 时区 
 * `TrafficRange` 的 `from`/`to` 是站点时区下的日期（`YYYY-MM-DD`，闭区间）。
 * 「最近七天」是站主眼中的七天，不是 UTC 的七天 —— 差的该八小时会让他看到一份
 * 与直觉对不上的柱状图。所以边界在此处换算成瞬时，分组也按站点时区截断。
 *
 *  权限语义：服务层不证明身份。 以下读操作属于控制台，调用方（动作层）负责
 * 鉴权；`recordInboundVisit` 是匿名写，由动作层在协议边界上做限流与来源校验。
 */

export type TrafficRange = {
  /** 起始日，`YYYY-MM-DD`（含当天）。 */
  from: string;
  /** 结束日，`YYYY-MM-DD`（含当天）。 */
  to: string;
};

export type TrafficOverview = {
  /** 入站打开次数。 */
  inboundVisits: number;
  /** 阅读次数（文章/随笔详情被打开）。 */
  reads: number;
  /**
   * 直接访问（无来源域名）的入站次数。
   *
   * 与「入站根域名排行榜」的合计之差就是有来源的部分。单独给出该值，是因为
   * 排行榜故意不把「直接访问」当成一个域名条目。
   */
  directVisits: number;
  /**
   * 独立访客数。
   *
   *  恒为 `null`：`traffic_events` 不存 IP / 指纹，所以「独立访客」现在无
   * 数据来源。返回 0 会被读成「今天没人来」，返回一个估算值则是编的 —— 两者都比
   * `null`（明确表达「暂无此项」）更糟。
   */
  uniqueVisitors: null;
  /** 区间内打开次数最多的页面。无入站事件时为 `null`。 */
  topPage: { path: string; count: number } | null;
};

export type TrafficPoint = {
  /** `day`：`YYYY-MM-DD`；`hour`：`YYYY-MM-DDTHH:00`。 */
  bucket: string;
  inboundVisits: number;
  reads: number;
};

export type TrafficRow = {
  /** 页面路径或来源根域名。 */
  key: string;
  count: number;
};

/* 区间                                                                        */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type ResolvedRange = { start: Date; end: Date; zone: string };

/**
 * 把站点时区下的日期区间换算成瞬时区间 `[start, end)`。
 *
 * `to` 是闭区间（含当天），所以终点取「to 的次日零点」。直接用 `new Date("YYYY-MM-DD")`
 * 会按 UTC 解释，在 UTC+8 下整段区间提前八小时 —— 该正是该函数存在的理由。
 */
async function resolveRange(range: TrafficRange): Promise<ResolvedRange | null> {
  if (!DATE_PATTERN.test(range.from) || !DATE_PATTERN.test(range.to)) {
    return null;
  }

  const { zone } = await getTimeContext();

  const start = zonedMidnight(range.from, zone);
  const end = zonedMidnight(range.to, zone);

  if (start === null || end === null || end.getTime() < start.getTime()) {
    return null;
  }

  // 结束日当天 23:59:59.999 的下一瞬 —— 用「次日零点」表达开区间，避免毫秒边界。
  const exclusiveEnd = new Date(end.getTime() + 24 * 60 * 60 * 1000);

  return { start, end: exclusiveEnd, zone };
}

/**
 * 一个 `YYYY-MM-DD` 在给定 IANA 时区里的零点，转成瞬时。
 *
 * 用 `Intl.DateTimeFormat` 求该时区在该瞬的偏移，而不是加减一个固定小时数 ——
 * 夏令时地区一年里有两个小时的偏移不同，而站主的站点可以在任意时区。
 */
function zonedMidnight(date: string, zone: string): Date | null {
  const [year, month, day] = date.split("-").map(Number);

  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }

  /*
    先按 UTC 造一个候选，再用该时区在候选附近的偏移修正一次。零点落在夏令时切换该
    一小时的极端情况里，修正后的值与候选可能差一小时 —— 仍是一个合理的边界，
    而精确到此类边界的语义无产品意义。
  */
  const utcGuess = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const offset = zoneOffsetMs(new Date(utcGuess), zone);

  return new Date(utcGuess - offset);
}

/** 给定瞬时，该时区相对 UTC 的偏移（毫秒）。 */
function zoneOffsetMs(instant: Date, zone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = Object.fromEntries(
    formatter
      .formatToParts(instant)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );

  return asUtc - instant.getTime();
}

/**
 * 按范围枚举全部时间桶（站点时区的日历日期）。
 *
 * 用 UTC 日期做纯日历加法：输入是 `YYYY-MM-DD` 字符串，与服务器时区无关，不能交给
 * 本地 `Date` 的月/日运算（夏令时切换日会多出或跳过一小时）。
 */
function enumerateBuckets(
  range: TrafficRange,
  by: "day" | "hour",
): string[] {
  const days: string[] = [];
  const cursor = new Date(`${range.from}T00:00:00.000Z`);
  const end = new Date(`${range.to}T00:00:00.000Z`);

  while (cursor.getTime() <= end.getTime()) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  if (by === "day") return days;

  return days.flatMap((day) =>
    Array.from({ length: 24 }, (_, hour) =>
      `${day}T${String(hour).padStart(2, "0")}:00`,
    ),
  );
}

/* 本站自身来源                                                               */

/**
 * 本站自身的主机名集合。
 *
 * 站内跳转会在 `referrer_host` 里留下本站域名；算作「外部来源」会让来源榜单与
 * 入站量虚高。集合覆盖站点地址、`www` 与裸域、以及本地开发的主机名。
 *
 * 只影响聚合口径，原始事件保留：站主仍可以在未来需要时看到完整事实表，而统计不该
 * 被自身噪声污染。
 */
export function selfReferrerHostCandidates(configuredSiteUrl: string): string[] {
  const hosts = new Set<string>(["localhost", "127.0.0.1"]);

  try {
    const url = new URL(configuredSiteUrl.trim());
    const host = url.hostname.toLowerCase();

    if (host !== "") {
      hosts.add(host);
      hosts.add(host.startsWith("www.") ? host.slice(4) : `www.${host}`);
    }
  } catch {
    /* 站点地址未配置或无效：只按本地开发主机名处理。 */
  }

  return [...hosts];
}

async function selfReferrerHosts(): Promise<string[]> {
  const configured = await getCommittedSettingValue<string>("site.url", "");

  return selfReferrerHostCandidates(configured);
}

/** 保留非入站事件；入站事件只保留来源为空或站外的行。 */
function visibleInboundCondition(hosts: string[]): SQL {
  return or(
    ne(trafficEvents.kind, "inbound"),
    isNull(trafficEvents.referrerHost),
    notInArray(trafficEvents.referrerHost, hosts),
  ) as SQL;
}

/** 入站事件里排除本站来源以后的条件（阅读事件不在本函数的适用范围）。 */
function externalInboundCondition(hosts: string[]): SQL {
  return or(
    isNull(trafficEvents.referrerHost),
    notInArray(trafficEvents.referrerHost, hosts),
  ) as SQL;
}

/* 聚合                                                                        */

/** 时间序列一次最多覆盖的天数。按天 366 天、按小时 90 天，避免单次响应过大。 */
export const TRAFFIC_SERIES_MAX_DAYS = 366;
export const TRAFFIC_SERIES_MAX_HOUR_DAYS = 90;

/** 两个日历日期之间相差的天数（闭区间按天数算）。 */
function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);

  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;

  return Math.round((end - start) / (24 * 60 * 60 * 1000)) + 1;
}

/** 区间内的汇总指标。 */
export async function getTrafficOverview(
  range: TrafficRange,
): Promise<TrafficOverview> {
  const resolved = await resolveRange(range);

  if (resolved === null) {
    throw new Error("日期区间无效。");
  }

  const { start, end } = resolved;
  const inRange = and(
    gte(trafficEvents.occurredAt, start),
    lt(trafficEvents.occurredAt, end),
  );
  const selfHosts = await selfReferrerHosts();

  const [totals, topPageRows, directRows] = await Promise.all([
    db
      .select({ kind: trafficEvents.kind, total: count() })
      .from(trafficEvents)
      .where(and(inRange, visibleInboundCondition(selfHosts)))
      .groupBy(trafficEvents.kind),
    db
      .select({ path: trafficEvents.path, total: count() })
      .from(trafficEvents)
      .where(
        and(
          inRange,
          eq(trafficEvents.kind, "inbound"),
          externalInboundCondition(selfHosts),
        ),
      )
      .groupBy(trafficEvents.path)
      .orderBy(desc(count()), trafficEvents.path)
      .limit(1),
    db
      .select({ total: count() })
      .from(trafficEvents)
      .where(
        and(
          inRange,
          eq(trafficEvents.kind, "inbound"),
          isNull(trafficEvents.referrerHost),
        ),
      ),
  ]);

  const totalOf = (kind: "inbound" | "read"): number =>
    Number(totals.find((row) => row.kind === kind)?.total ?? 0);

  const top = topPageRows[0];

  return {
    inboundVisits: totalOf("inbound"),
    reads: totalOf("read"),
    directVisits: Number(directRows[0]?.total ?? 0),
    uniqueVisitors: null,
    topPage: top ? { path: top.path, count: Number(top.total) } : null,
  };
}

/** 按天或按小时的序列。两类事件各自一列，缺口填 0。 */
export async function getTrafficTimeseries(
  range: TrafficRange,
  by: "day" | "hour",
): Promise<TrafficPoint[]> {
  if (by !== "day" && by !== "hour") {
    throw new Error("时间粒度无效。");
  }

  const resolved = await resolveRange(range);

  if (resolved === null) {
    throw new Error("日期区间无效。");
  }

  const spanDays = daysBetween(range.from, range.to);
  const maxDays =
    by === "hour" ? TRAFFIC_SERIES_MAX_HOUR_DAYS : TRAFFIC_SERIES_MAX_DAYS;

  if (spanDays > maxDays) {
    throw new Error(`时间范围过大，最多 ${maxDays} 天。`);
  }

  const { start, end, zone } = resolved;
  const selfHosts = await selfReferrerHosts();

  /*
    `AT TIME ZONE` 把瞬时搬到站点的墙上时间，`date_trunc` 再在墙上时间上截断 ——
    直接对 timestamptz 截断会按服务器时区（通常是 UTC）分组。
  */
  const bucket = sql<string>`
    to_char(
      date_trunc(${by}, ${trafficEvents.occurredAt} AT TIME ZONE ${zone}),
      ${by === "day" ? 'YYYY-MM-DD' : 'YYYY-MM-DD"T"HH24:00'}
    )
  `;

  const rows = await db
    .select({
      bucket,
      kind: trafficEvents.kind,
      total: count(),
    })
    .from(trafficEvents)
    .where(
      and(
        gte(trafficEvents.occurredAt, start),
        lt(trafficEvents.occurredAt, end),
        visibleInboundCondition(selfHosts),
      ),
    )
    /*
       用序号而不是把 `bucket` 该 SQL 片段再传一遍：片段里有绑定参数，重复渲染
      会变成不同的占位符（$1 vs $6），PostgreSQL 就无法认定「SELECT 里的表达式」与
      「GROUP BY 里的表达式」是同一个，直接报 42803。GROUP BY 1 指向的是 select 列表
      第一项，语义完全一样，而表达式只出现一次。
    */
    .groupBy(sql`1`, trafficEvents.kind)
    .orderBy(sql`1`);

  const points = new Map<string, TrafficPoint>();

  for (const row of rows) {
    const point =
      points.get(row.bucket) ??
      ({ bucket: row.bucket, inboundVisits: 0, reads: 0 } satisfies TrafficPoint);

    if (row.kind === "inbound") {
      point.inboundVisits = Number(row.total);
    } else {
      point.reads = Number(row.total);
    }

    points.set(row.bucket, point);
  }

  /*
    缺口补 0：只返回「有事件」的桶会让折线图把空白段画成跳变，读起来像流量突然从
    有到无。按范围枚举全部桶，无事件的填 0，图表因此得到连续的时间轴。
  */
  return enumerateBuckets(range, by).map(
    (bucket) =>
      points.get(bucket) ?? { bucket, inboundVisits: 0, reads: 0 },
  );
}

/** 热门页面：按入站打开次数排。 */
export async function getTopPages(
  range: TrafficRange,
  limit = 10,
): Promise<TrafficRow[]> {
  const resolved = await resolveRange(range);

  if (resolved === null) throw new Error("日期区间无效。");

  const selfHosts = await selfReferrerHosts();

  const rows = await db
    .select({ path: trafficEvents.path, total: count() })
    .from(trafficEvents)
    .where(
      and(
        gte(trafficEvents.occurredAt, resolved.start),
        lt(trafficEvents.occurredAt, resolved.end),
        eq(trafficEvents.kind, "inbound"),
        externalInboundCondition(selfHosts),
      ),
    )
    .groupBy(trafficEvents.path)
    .orderBy(desc(count()), trafficEvents.path)
    .limit(Math.min(Math.max(limit, 1), 100));

  return rows.map((row) => ({
    key: row.path,
    count: Number(row.total),
  }));
}

/**
 * 入站根域名排行榜。
 *
 * `referrerHost IS NULL` 的行（直接访问、站内跳转）不进排行榜 —— 把相关行算成
 * 一个叫「直接访问」的条目会让榜单看起来完整，但该条目并不是一个域名，与别的
 * 条目不是同一种事实。要展示直接访问的量，用总入站量减去榜单之和。
 */
export async function getTopReferrers(
  range: TrafficRange,
  limit = 10,
): Promise<TrafficRow[]> {
  const resolved = await resolveRange(range);

  if (resolved === null) throw new Error("日期区间无效。");

  const selfHosts = await selfReferrerHosts();

  const rows = await db
    .select({ host: trafficEvents.referrerHost, total: count() })
    .from(trafficEvents)
    .where(
      and(
        gte(trafficEvents.occurredAt, resolved.start),
        lt(trafficEvents.occurredAt, resolved.end),
        eq(trafficEvents.kind, "inbound"),
        isNotNull(trafficEvents.referrerHost),
        notInArray(trafficEvents.referrerHost, selfHosts),
      ),
    )
    .groupBy(trafficEvents.referrerHost)
    .orderBy(desc(count()), trafficEvents.referrerHost)
    .limit(Math.min(Math.max(limit, 1), 100));

  return rows.map((row) => ({
    key: row.host ?? "",
    count: Number(row.total),
  }));
}

/* 入站路径的「已发布」判据                                                     */

/**
 * 固定的公开路由（`SITE_ROUTES` 里 `public` 的一批）。
 *
 * 此类路由无「发布状态」—— 地址一直都在，页面自身决定空态。所以直接接受。
 * 带方括号的是路由模式（`/trice/[id]` 该类），不在此张集合里，交给下面的
 * 动态段判定。
 */
const STATIC_PUBLIC_ROUTES = new Set(
  Object.entries(SITE_ROUTES)
    .filter(([route, visibility]) => visibility === "public" && !route.includes("["))
    .map(([route]) => route),
);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pathSegments(path: string): string[] {
  return path.split("/").filter((segment) => segment !== "");
}

/**
 * 该条路径是不是一个真实存在的公开地址。
 *
 *  该判据用于匿名信标写入，不是路径形状校验。形状校验只能挡住垃圾字符串，挡不住
 * 「一个不存在的路径」—— 而排行榜与热门页面是按路径分组的，接受任意路径等于让
 * 访客往统计里灌任意多个假条目。
 *
 * 判定范围与 `SITE_ROUTES` 对齐：
 *   · `public` 静态路由：直接接受（此类路由无发布状态）
 *   · 动态路由：查库确认对应内容已发布
 *       /posts/<slug>          已发布文章
 *       /essays/<slug>         已发布随笔
 *       /essays/topic/<slug>   存在的专题
 *       /categories/<slug>     存在的分类
 *       /trice/<uuid>          已发布瞬息
 *       /<slug>                已发布页面（0.40「页面」的公开地址，slug 可含多段）
 *       /travel/<uuid>         已发布旅迹（0.40 旅闻纪行的公开地址，含见证详情）
 *   · 自定义前台路径（`PATH_SLOTS`）：与站主当前配置的地址精确匹配
 *
 *  页面公开地址是根下一段 `/<slug>`（catch-all 路由），旅迹是 `/travel/<id>`
 * （0.40 定稿）。若将来再改，只需改该函数里的对应分支 —— 此函数是唯一知道
 * 「哪些地址算已发布」的地方。
 */
export async function isPublishedInboundPath(path: string): Promise<boolean> {
  const normalized = normalizePath(path);

  if (normalized === null) return false;

  // 归一化后去掉尾部斜杠再比较（根路径除外）。
  const withoutTrailingSlash =
    normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;

  if (STATIC_PUBLIC_ROUTES.has(withoutTrailingSlash)) return true;

  const segments = pathSegments(withoutTrailingSlash);

  if (segments.length === 2) {
    const [head, value] = segments;

    if (head === "posts") {
      const [row] = await db
        .select({ id: articles.id })
        .from(articles)
        .where(
          and(
            eq(articles.slug, value),
            eq(articles.status, "published"),
            isNotNull(articles.publishedAt),
          ),
        )
        .limit(1);

      return row !== undefined;
    }

    if (head === "essays") {
      const [row] = await db
        .select({ id: essays.id })
        .from(essays)
        .where(and(eq(essays.slug, value), eq(essays.status, "published")))
        .limit(1);

      return row !== undefined;
    }

    if (head === "categories") {
      const [row] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, value))
        .limit(1);

      return row !== undefined;
    }

    if (head === "trice" && UUID_PATTERN.test(value)) {
      const [row] = await db
        .select({ id: moments.id })
        .from(moments)
        .where(and(eq(moments.id, value), eq(moments.status, "published")))
        .limit(1);

      return row !== undefined;
    }

    if (head === "pages") {
      const [row] = await db
        .select({ id: pages.id })
        .from(pages)
        .where(and(eq(pages.slug, value), eq(pages.status, "published")))
        .limit(1);

      return row !== undefined;
    }

    if (head === "travel" && UUID_PATTERN.test(value)) {
      const [row] = await db
        .select({ id: travelTracks.id })
        .from(travelTracks)
        .where(and(eq(travelTracks.id, value), eq(travelTracks.published, true)))
        .limit(1);

      return row !== undefined;
    }

    return false;
  }

  if (segments.length === 3 && segments[0] === "essays" && segments[1] === "topic") {
    const [row] = await db
      .select({ id: essayTopics.id })
      .from(essayTopics)
      .where(eq(essayTopics.slug, segments[2]))
      .limit(1);

    return row !== undefined;
  }

  /*
    独立页面的公开地址是根下的整条路径。slug 可含 `/` 形成父子路径，因此按整条
    路径查已发布页面；只接受已发布的页面。
  */
  const pageSlug = segments.join("/");

  if (pageSlug !== "") {
    const [row] = await db
      .select({ id: pages.id })
      .from(pages)
      .where(and(eq(pages.slug, pageSlug), eq(pages.status, "published")))
      .limit(1);

    if (row !== undefined) return true;
  }

  /*
    自定义前台路径（友链页、申请页、一言页……）。地址由站主配置，存在设置里；
    默认值在槽位表里。只承认当前生效的该几个 —— 站主把一言页从 /says 改成
    /thoughts 之后，/says 就不再是一个公开地址。
  */
  for (const slot of PATH_SLOTS) {
    const configured = await getCommittedSettingValue<string>(
      slot.settingKey,
      slot.defaultPath,
      (value) =>
        typeof value === "string" && value.startsWith("/") ? value : undefined,
    );

    const normalizedConfigured =
      configured.length > 1 ? configured.replace(/\/+$/, "") : configured;

    if (normalizedConfigured === withoutTrailingSlash) return true;
  }

  return false;
}

/* 增强推流（设置读取与外部推送）                                                 */

export type EnhancedTrafficConfig = {
  /** Google Analytics Measurement ID（`G-` 等）。空串 = 未配置或格式无效。 */
  googleAnalyticsId: string;
  /** 百度站长验证 token。空串 = 未配置或格式无效。 */
  baiduToken: string;
};

/*
  两个公开凭据的格式。写入侧已有长度上限，读取侧再收一次：库里的行可能来自旧版本
  或手工改库，而此类值会直接写进页面 head —— 一个格式不明的字符串无投放价值。
*/
const GA_ID_PATTERN = /^(?:G|UA|GTM)-[A-Za-z0-9-]{4,32}$/;
const BAIDU_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * 「增强推流」里两项公开凭据，读已发布设置（访客端页面要按已发布版本注入）。
 *
 * 两项都要写进前台页面（GA 脚本、百度验证 meta 标签），所以是 `exposure: "public"`；
 * 与之相邻的 Bing Webmaster API Key 是 `secret`，只在服务端使用，不在此处返回 ——
 * 一个把三种凭据统一读出来的函数，迟早有人把整组凭据序列化进 HTML。
 */
export async function getEnhancedTrafficConfig(): Promise<EnhancedTrafficConfig> {
  const [googleAnalytics, baidu] = await Promise.all([
    getCommittedSettingValue<string>("seo.enhanced.googleAnalytics", ""),
    getCommittedSettingValue<string>("seo.enhanced.baiduToken", ""),
  ]);

  const googleAnalyticsId = googleAnalytics.trim();
  const baiduToken = baidu.trim();

  return {
    googleAnalyticsId: GA_ID_PATTERN.test(googleAnalyticsId)
      ? googleAnalyticsId
      : "",
    baiduToken: BAIDU_TOKEN_PATTERN.test(baiduToken) ? baiduToken : "",
  };
}

/**
 * Bing Webmaster API Key（服务端专用）。
 *
 * 不要放进会到达浏览器的返回值。该类凭据供「向 Bing 提交 URL」此类服务端任务使用；
 * 读取走已发布设置，与前台生效的一份一致。
 */
export async function getBingWebmasterApiKey(): Promise<string> {
  const key = await getCommittedSettingValue<string>(
    "seo.enhanced.bingApiKey",
    "",
  );

  return key.trim();
}

/** 一次向 Bing 提交 URL 的结果。预期失败以返回值表达。 */
export type BingSubmitResult =
  | { ok: true; submitted: number; skipped: number }
  | {
      ok: false;
      code: "NOT_CONFIGURED" | "VALIDATION" | "UPSTREAM";
      message: string;
    };

/** 单次提交的 URL 上限（Bing 接口本身按批接收，此处保守取 100）。 */
export const BING_SUBMIT_BATCH_LIMIT = 100;

/** 单次提交的站点 URL 总上限，避免一次任务无限扩张。 */
export const BING_SUBMIT_TOTAL_LIMIT = 1000;

/** 外部请求超时（毫秒）。超时按 UPSTREAM 失败返回，不重试。 */
export const BING_SUBMIT_TIMEOUT_MS = 10_000;

/**
 * 向 Bing Webmaster 提交一批站点 URL。
 *
 * 现状：无调用方，也未做联网验收。先按「失败语义、超时、批量上限」把服务定稿，
 * 等真正需要主动推送时再接线（调用方应在后台任务里，不要在页面请求里同步等待）。
 *
 * 失败分类：
 *   NOT_CONFIGURED 未配置 API Key，或站点地址未配置。
 *   VALIDATION      URL 不是本站绝对地址、或数量超过上限。
 *   UPSTREAM        网络错误、超时、或 Bing 返回非 2xx。
 *
 * 不重试：一次任务失败由调用方记录并在下一次调度里重来；在此处重试会把一次外部
 * 故障放大成一批请求。
 */
export async function submitUrlsToBing(input: {
  urls: readonly string[];
}): Promise<BingSubmitResult> {
  const apiKey = await getBingWebmasterApiKey();

  if (apiKey === "") {
    return { ok: false, code: "NOT_CONFIGURED", message: "未配置 Bing API Key。" };
  }

  const siteUrl = (
    await getCommittedSettingValue<string>("site.url", "")
  ).trim();

  if (siteUrl === "") {
    return { ok: false, code: "NOT_CONFIGURED", message: "未配置站点地址。" };
  }

  if (input.urls.length === 0) {
    return { ok: false, code: "VALIDATION", message: "无可用地址。" };
  }

  if (input.urls.length > BING_SUBMIT_TOTAL_LIMIT) {
    return {
      ok: false,
      code: "VALIDATION",
      message: `一次最多提交 ${BING_SUBMIT_TOTAL_LIMIT} 个地址。`,
    };
  }

  let origin: string;

  try {
    origin = new URL(siteUrl).origin;
  } catch {
    return { ok: false, code: "VALIDATION", message: "站点地址无效。" };
  }

  const accepted: string[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const candidate of input.urls) {
    try {
      const url = new URL(candidate);

      if (url.origin !== origin) {
        return {
          ok: false,
          code: "VALIDATION",
          message: "只能提交本站地址。",
        };
      }

      /*
        只提交可公开索引的地址：后台、接口、登录、上传物与草稿内容一律跳过。
        跳过而不是整体失败 —— 调用方给的是一批候选，噪声地址不该让整批失败；
        全部被跳过时明确返回「无可提交地址」。
      */
      if (!isIndexablePath(url.pathname)) {
        skipped += 1;
        continue;
      }

      const normalized = url.toString();

      if (seen.has(normalized)) {
        skipped += 1;
        continue;
      }

      seen.add(normalized);
      accepted.push(normalized);
    } catch {
      return { ok: false, code: "VALIDATION", message: "地址无效。" };
    }
  }

  if (accepted.length === 0) {
    return { ok: false, code: "VALIDATION", message: "无可提交的公开地址。" };
  }

  let submitted = 0;

  for (
    let offset = 0;
    offset < accepted.length;
    offset += BING_SUBMIT_BATCH_LIMIT
  ) {
    const batch = accepted.slice(offset, offset + BING_SUBMIT_BATCH_LIMIT);

    try {
      const response = await fetch(
        `https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlbatch?apikey=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json; charset=utf-8" },
          body: JSON.stringify({ siteUrl: origin, urlList: batch }),
          signal: AbortSignal.timeout(BING_SUBMIT_TIMEOUT_MS),
        },
      );

      if (!response.ok) {
        /*
          限流与拒绝单独给一句：调用方据此决定是「稍后再试」还是「检查凭据」，
          而不是把一个笼统的状态码写进日志。
        */
        const message =
          response.status === 429
            ? "Bing 请求被限流（429）。"
            : response.status === 403
              ? "Bing 拒绝请求（403），请检查 API Key 与站点权限。"
              : `Bing 返回状态 ${response.status}。`;

        return { ok: false, code: "UPSTREAM", message };
      }

      submitted += batch.length;
    } catch {
      return { ok: false, code: "UPSTREAM", message: "请求 Bing 失败或超时。" };
    }
  }

  return { ok: true, submitted, skipped };
}

/* 写入                                                                        */

/**
 * 归一化一个站内路径。
 *
 * 只接受以 `/` 开头的站点路径；查询串与 hash 一律丢掉（聚合按路径分组，带着查询串
 * 会让同一个页面变成许多行）。长度上限是防御性的。
 */
function normalizePath(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;

  const withoutQuery = trimmed.split(/[?#]/)[0] ?? "/";

  if (withoutQuery.length > 500) return null;

  return withoutQuery === "" ? "/" : withoutQuery;
}

/**
 * 从来源地址里取出根域名。
 *
 * 只保留 hostname（小写、无端口）。解析失败、或协议不是 http(s) 的，一律当成「无
 * 来源」—— `javascript:` / `data:` 该类「referrer」不是来源，不该进排行榜。
 */
function referrerHostOf(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;

  try {
    const url = new URL(value.trim());

    if (url.protocol !== "http:" && url.protocol !== "https:") return null;

    return url.hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * 记一次入站打开。
 *
 * 权限语义：服务层不鉴权。此即匿名写入路径的一部分，来源与限流由动作层在协议
 * 边界上负责（与 `recordArticleView` 同一条评估：只能追加一行计数事件，不改写已有
 * 数据，也不返回内容）。
 */
export async function recordInboundVisit(input: {
  path: string;
  referrer?: string | null;
}): Promise<ActionResult<void>> {
  const path = normalizePath(input.path);

  if (path === null) return fail("VALIDATION", "路径无效。");

  /*
     只接受真实存在的公开路径（Lead 的硬性要求）。形状合法远远不够：
    统计是按路径分组的，任意路径都能写入的话，访客就能往热门页面里灌无数假条目。
    判定逻辑集中在 `isPublishedInboundPath` 一处。
  */
  if (!(await isPublishedInboundPath(path))) {
    return fail("VALIDATION", "路径无效。");
  }

  await db.insert(trafficEvents).values({
    kind: "inbound",
    path,
    referrerHost: referrerHostOf(input.referrer ?? null),
  });

  return ok();
}

/**
 * 记一次阅读。仅供服务层内部调用（`recordArticleView` / `recordEssayView`），
 * 不暴露给动作层 —— 动作层已有该两个记录接口。
 *
 * 失败不抛出：阅读计数的正文已经在同一个请求里成功自增过了，此处再抛会把一次成功的
 * 阅读变成 500。统计数据缺失是可接受的降级（`view_count` 仍然是权威的累计值）。
 */
export async function recordRead(path: string): Promise<void> {
  const normalized = normalizePath(path);

  if (normalized === null) return;

  try {
    await db.insert(trafficEvents).values({ kind: "read", path: normalized });
  } catch {
    /*
      统计是附加物，不是阅读本身的必要条件。此处刻意吞掉异常，但只在写入侧：
      读取侧（`fetchTraffic*`）必须让数据库错误显形，否则控制台会把「查不到」显示成
      「无流量」。该处的取舍写在函数的文档里，而不是靠一句空 catch 让人去猜。
    */
  }
}
