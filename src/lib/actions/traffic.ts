"use server";

import { headers } from "next/headers";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { consumeRateLimit, rateLimitBucket } from "@/lib/identity/rate-limits";
import { ipBucketFromHeaders } from "@/lib/security/ip";
import {
  getTopPages,
  getTopReferrers,
  getTrafficOverview,
  getTrafficTimeseries,
  recordInboundVisit as recordInboundVisitInService,
  TRAFFIC_SERIES_MAX_DAYS,
  TRAFFIC_SERIES_MAX_HOUR_DAYS,
  type TrafficOverview,
  type TrafficPoint,
  type TrafficRange,
  type TrafficRow,
} from "@/lib/services/traffic";

/**
 * 推流优化的 Server Actions。
 *
 * 聚合读取只给控制台（`requireEditor()`）；`recordInboundVisit` 是「匿名写入口」，
 * 理由与边界见 recordInboundVisit 的注释。
 *
 * 注意：聚合读取刻意「不捕获」数据库异常：统计前端把「查不到」显示成「无流量」，
 * 该比报错更难发现。只有入参形状是预期失败。
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TOP_LIMIT_MAX = 100;
const TOP_DEFAULT_LIMIT = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 区间跨度（含首尾日）。日期非法时返回 null。 */
function spanDaysOf(from: string, to: string): number | null {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.floor((end - start) / DAY_MS) + 1;
}

/** 读出 `{ in: { from, to } }` 并校验日期形状、先后与跨度上限。 */
function rangeOf(input: unknown, maxSpanDays = TRAFFIC_SERIES_MAX_DAYS): TrafficRange | null {
  const options = asRecord(input);
  const range = options ? asRecord(options.in) : null;
  if (!range) return null;

  const { from, to } = range;

  if (typeof from !== "string" || typeof to !== "string") return null;
  if (!DATE_PATTERN.test(from) || !DATE_PATTERN.test(to)) return null;
  if (to < from) return null;

  const span = spanDaysOf(from, to);
  if (span === null || span > maxSpanDays) return null;

  return { from, to };
}

function limitOf(input: unknown, fallback = TOP_DEFAULT_LIMIT): number | null {
  const options = asRecord(input);
  const value = options?.limit;

  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < 1 || value > TOP_LIMIT_MAX) return null;

  return value;
}

export async function fetchTrafficOverview(input: {
  in?: { from?: string; to?: string };
}): Promise<ActionResult<TrafficOverview>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const range = rangeOf(input);
  if (!range) return fail("VALIDATION", "日期区间无效。");

  return ok(await getTrafficOverview(range));
}

export async function fetchTrafficTimeseries(input: {
  in?: { from?: string; to?: string };
  by?: "day" | "hour";
}): Promise<ActionResult<TrafficPoint[]>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const by = asRecord(input)?.by;
  if (by !== "day" && by !== "hour") {
    return fail("VALIDATION", "时间粒度无效。");
  }

  const range = rangeOf(
    input,
    by === "hour" ? TRAFFIC_SERIES_MAX_HOUR_DAYS : TRAFFIC_SERIES_MAX_DAYS,
  );
  if (!range) return fail("VALIDATION", "日期区间无效。");

  return ok(await getTrafficTimeseries(range, by));
}

export async function fetchTopPages(input: {
  in?: { from?: string; to?: string };
  limit?: number;
}): Promise<ActionResult<TrafficRow[]>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const range = rangeOf(input);
  if (!range) return fail("VALIDATION", "日期区间无效。");

  const limit = limitOf(input);
  if (limit === null) return fail("VALIDATION", "数量无效。");

  return ok(await getTopPages(range, limit));
}

export async function fetchTopReferrers(input: {
  in?: { from?: string; to?: string };
  limit?: number;
}): Promise<ActionResult<TrafficRow[]>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const range = rangeOf(input);
  if (!range) return fail("VALIDATION", "日期区间无效。");

  const limit = limitOf(input);
  if (limit === null) return fail("VALIDATION", "数量无效。");

  return ok(await getTopReferrers(range, limit));
}

/**
 * 每个网段每小时最多记多少条入站事件。
 *
 * 该接口是「信标」，不是读取接口：一次页面打开一条，正常访客远低于该数；超过的基本
 * 是脚本或循环调用。与文章观看计数采用同一种取舍 —— 被灌水只影响一个统计数字。
 */
const INBOUND_EVENTS_PER_HOUR = 120;

/**
 * 记一次入站打开（匿名）。
 *
 * 放宽「写入口一律 requireEditor」的理由（四条，缺一条都不该放过）：
 *
 *   1. 「只追加」一条事件，不改写任何已有数据；写入的字段由服务层固定，调用方
 *      无法指定 `kind`、时间或归属。
 *   2. 「不返回任何内容」：成功时 `data` 为 `undefined`，不能用于探测草稿或路径
 *      是否存在。
 *   3. 「只接受站内路径」：`path` 必须以 `/` 开头、无协议、长度有上限；下游服务
 *      再去掉查询串、只保留来源根域名，非 http(s) 的 referrer 一律丢弃。
 *   4. 「按网段限流」：超限返回 `RATE_LIMITED` 且不写库；被灌水的后果是统计里一个
 *      数字偏大，不是任何内容被泄露或改写。
 *
 * 不触发 `revalidatePath`：统计由仪表盘按需读取，信标不该让任何页面重新渲染。
 */
export async function recordInboundVisit(input: {
  with?: { path?: unknown; referrer?: unknown };
}): Promise<ActionResult<void>> {
  const payload = asRecord(asRecord(input)?.with);
  if (!payload) return fail("VALIDATION", "参数无效。");

  const path = payload.path;
  if (typeof path !== "string" || path.length === 0 || path.length > 500) {
    return fail("VALIDATION", "路径无效。");
  }
  if (!path.startsWith("/") || path.startsWith("//")) {
    return fail("VALIDATION", "路径无效。");
  }

  const referrer = typeof payload.referrer === "string" ? payload.referrer : null;

  const requestHeaders = await headers();
  const ipBucket =
    ipBucketFromHeaders(
      requestHeaders.get("x-forwarded-for"),
      requestHeaders.get("x-real-ip"),
    ) ?? "unknown";

  const verdict = await consumeRateLimit({
    bucketKey: rateLimitBucket("traffic.inbound", "ip", ipBucket),
    limit: INBOUND_EVENTS_PER_HOUR,
    windowMs: 60 * 60 * 1000,
  });

  if (!verdict.allowed) {
    return fail("RATE_LIMITED", "请求过于频繁，请稍后再试。");
  }

  return recordInboundVisitInService({ path, referrer });
}
