import { NextResponse } from "next/server";

import { IS_INSIDER } from "@/lib/channel";
import { LOG_LEVELS, type LogLevel } from "@/lib/logs/levels";
import { logUi } from "@/lib/logs/write";
import { readVisitorIdentity } from "@/lib/security/context";

/**
 * 收一条来自访客浏览器的 UI 日志。
 *
 * 全站只有此处允许「不登录就往库里写一行」。同族的几个入口都由本站代码
 * 调用，一条就是一条；本入口来自别人的浏览器，所以多带三道闸。
 *
 * 三道闸
 *
 * 一、只在内测产物里存在。正式版直接 404，连入口都不该有。判据与 FeedBack 面板
 *     同一条：IS_INSIDER 是构建期常量，正式版里折成 false，打包器把下面整段判成
 *     死代码。
 *
 * 二、按 IP 限流，窗口内超过配额就丢。计数在进程内存里。本站是单进程，而浏览器报错
 *     的价值随延迟急剧下降（三小时前的记录对诊断没什么用），所以不值得为区区计数建一张表。
 *     代价说清楚：重启即清零，多副本各算各的。
 *
 * 三、字段全部收窄。级别必须是登记过的四个，事件名与摘要都有长度上限。一个能往库
 *     里塞任意长度文本的公开端点就是一次拒绝服务。
 *
 * 本站已有的判断在写端点不适用：docs/api.md 里「服务端不限流、额度归端侧」说的是
 * 读端点。写端点援引该句，等于把「任何人不用登录就能写库」变成一条敞开的门。
 */

/** 一个 IP 在一个窗口里能写几条。 */
const QUOTA_PER_WINDOW = 60;

/** 窗口长度，毫秒。 */
const WINDOW_MS = 60_000;

/** 单条摘要与事件名的长度上限。 */
const MAX_MESSAGE = 500;
const MAX_EVENT = 80;

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

function consume(key: string, now: number): boolean {
  const bucket = buckets.get(key);

  if (bucket === undefined || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });

    return true;
  }

  if (bucket.count >= QUOTA_PER_WINDOW) return false;

  bucket.count += 1;

  return true;
}

/** 定期把过期的桶清掉，免得此张表跟着访问过的 IP 数一直长。 */
function sweep(now: number): void {
  if (buckets.size < 1000) return;

  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  return trimmed === "" || trimmed.length > max ? null : trimmed;
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!IS_INSIDER) return new NextResponse(null, { status: 404 });

  const now = Date.now();
  sweep(now);

  const identity = await readVisitorIdentity();

  /*
    按 IP 分桶，取不到地址时退回一个全局桶。退回全局而不是放行：取不到地址多半是
    代理链断了，而此类情况下放行等于给了一个只要断开来源标记就能绕过的口子。
  */
  if (!consume(identity.clientIp ?? "unknown", now)) {
    return new NextResponse(null, { status: 429 });
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return new NextResponse(null, { status: 400 });
  }

  const raw = body as Record<string, unknown>;

  const level = text(raw.level, 16);
  const event = text(raw.event, MAX_EVENT);
  const message = text(raw.message, MAX_MESSAGE);

  if (level === null || !LOG_LEVELS.includes(level as LogLevel)) {
    return new NextResponse(null, { status: 400 });
  }

  if (event === null || message === null) {
    return new NextResponse(null, { status: 400 });
  }

  /*
    写进去的是收窄后的该三个字段，不是原始的 body。

    原始 body 里可能有调用方塞的任何东西，而本行会随日志导出成文件、再随内测反馈
    寄到别处。只挑明确认得的三样，其余一律不进库。
  */
  await logUi({ level: level as LogLevel, event, message });

  /*
    无论写没写进去都回 204。写失败是本站的事（库连不上之类），让浏览器知道并
    重试毫无意义 —— 其只会一直重试，而该条错误本身已经由 logUi 打在服务端日志里了。
  */
  return new NextResponse(null, { status: 204 });
}
