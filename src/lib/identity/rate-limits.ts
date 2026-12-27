import "server-only";

import { lt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityRateLimits } from "@/lib/db/schema";

/*
  限流。

  ══════════════════════════════════════════════════════════════════════════
  为什么落库，而不是一个进程内的 Map
  ══════════════════════════════════════════════════════════════════════════
  本站跑在**多个容器**里（见 `docker-compose.yml`）。进程内的计数器各算各的 ——
  攻击者只要轮着打，实际允许的请求数就是「限制 × 容器数」。限流变成一道
  看起来在、实际不在的闸。

  落共享库才是全局的。代价是每次判定多一次数据库往返 —— 而令牌端点本来就
  要查库（验客户端、兑授权码），这一次多出来的开销可以忽略。

  ══════════════════════════════════════════════════════════════════════════
  固定窗口，以及它那个已知的弱点
  ══════════════════════════════════════════════════════════════════════════
  `(bucket_key, window_start)` 是主键，每来一次就 upsert +1。

  固定窗口的经典问题：在窗口交界处，攻击者可以在**一个窗口末尾**和
  **下一个窗口开头**各打满一轮，于是短时间内实际放行两倍的量。
  要根治得用滑动窗口或令牌桶。

  对这个项目来说它够用，而且**简单到不会有第二种解释** —— 这是当下更重要的性质。
  真要收紧时，换的是这个文件，接口不用动。
*/

export type RateLimitVerdict = {
  allowed: boolean;
  /** 这个窗口内还剩几次。已经超了就是 0。 */
  remaining: number;
  limit: number;
  resetAt: Date;
};

/**
 * 记一次，并判断放不放行。
 *
 * ⚠️ **它是有副作用的**（计数 +1）—— 名字用 `consume` 而不是 `check`，
 * 免得有人把它当只读函数放进一个会被重试的路径里。
 */
export async function consumeRateLimit(input: {
  bucketKey: string;
  limit: number;
  windowMs: number;
}): Promise<RateLimitVerdict> {
  const { bucketKey, limit, windowMs } = input;

  const now = Date.now();
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const resetAt = new Date(windowStart.getTime() + windowMs);

  /*
    一条 SQL 搞定「有则加一、无则插入」，并直接把新值取回来。

    先查后写会有竞态：两个并发请求都读到 count=limit-1，于是都放行。
    上面的授权码兑换也是同一个理由用了条件 UPDATE。
  */
  const [row] = await db
    .insert(identityRateLimits)
    .values({ bucketKey, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [identityRateLimits.bucketKey, identityRateLimits.windowStart],
      set: { count: sql`${identityRateLimits.count} + 1` },
    })
    .returning({ count: identityRateLimits.count });

  const count = row?.count ?? 1;

  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    limit,
    resetAt,
  };
}

/**
 * 桶的键。
 *
 * ⚠️ **两个维度分别计数**，不要合并成一个：
 *
 *   - `client` 维度挡的是「一个应用在暴力猜别人的授权码」；
 *   - `ip` 维度挡的是「一台机器在扫很多个应用」。
 *
 * 合成一个键的话，攻击者只要换一个 client_id 就重置了计数 —— 而那正是他
 * 最不缺的东西。IP 只存**网段**不存原文，与 `security_events` 的做法一致。
 */
export type RateLimitDimension =
  | "client"
  | "ip"
  /**
   * 一个登录账号。
   *
   * ⚠️ 搜索的「每位访客」用它和 `device` 是**二选一**的 —— 登录了按账号算、
   * 没登录按设备算。两个桶同时开着的话，一个登录用户会被按两种身份各扣一次。
   */
  | "user"
  /** 一枚设备 cookie（`security/device.ts`）。未登录访客的稳定标识。 */
  | "device"
  /**
   * 整台服务器 —— 不分主体，所有请求共用一个桶。
   *
   * 它挡的不是某一个攻击者，而是「总量把库或进程打满」：前两个维度各自都合规的
   * 一群访客凑在一起，仍然可能把搜索压垮。`value` 传固定串（通常是 `"all"`）。
   */
  | "server";

export function rateLimitBucket(
  scope: string,
  dimension: RateLimitDimension,
  value: string,
): string {
  return `${scope}:${dimension}:${value}`;
}

/** 清掉过期的窗口行。同样由 `lib/scheduler.ts` 调用 —— 与 `pruneExpiredSessions` 一个处境。 */
export async function pruneRateLimits(olderThanMs = 60 * 60 * 1000): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanMs);

  const removed = await db
    .delete(identityRateLimits)
    .where(lt(identityRateLimits.windowStart, cutoff))
    .returning({ bucketKey: identityRateLimits.bucketKey });

  return removed.length;
}
