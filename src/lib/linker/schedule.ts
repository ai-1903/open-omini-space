import "server-only";

import { desc, isNotNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { linkerLinks } from "@/lib/db/schema";
import {
  LINKER_LINKTEST_DEFAULT_HOURS,
  LINKER_LINKTEST_KEY,
  LINKER_LINKTEST_MAX_HOURS,
  LINKER_LINKTEST_MIN_HOURS,
} from "@/lib/settings/custom-keys";
import { getSettingValue } from "@/lib/services/settings";

import { refreshReachability, type ProbeRunSummary } from "./probe";

/**
 * 活链检测的**定期**那一半。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  间隔是可配的，但不配也在跑
 * ══════════════════════════════════════════════════════════════════════════
 * 间隔存在自定义配置项 `system.mtlinker.linktest` 里（单位固定为小时，见那个键的
 * 说明）。**没配这一项时按 24 小时走** —— 缺省必须是一个真的会跑起来的间隔，
 * 而不是「不检测」：不做连通性检测的友链页，三个月后就是一堆死链。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是「惰性」的 —— 而 2026-09-18 起另有调度器来问
 * ══════════════════════════════════════════════════════════════════════════
 * 下一次该跑的时间记在**数据自己身上**（每行链接的 `checked_at` 取最大值），
 * 而不是另开一张「上次跑于」的表 —— 那个值本来就是「最近一次检测是什么时候」，
 * 而它已经有一个来源了。多一份记录就有两个会各自漂移的真相。
 *
 * 于是「到点了吗」可以随时回答，而**谁来问**是一个单独的选择，今天有两个答案：
 *
 *   · `lib/scheduler.ts` —— 每五分钟问一次。这是 2026-09-18 之后主要的那条路。
 *   · 后台打开 Linker 概览页时问一次（`runLinkerReachabilityIfDue()`）。它是**兜底**：
 *     调度器没起来时（宿主上跑一个短命进程、或者那个文件被换掉），管理员开后台
 *     仍然会把它带起来。
 *
 * 📌 两条路共用同一个函数，所以「什么时候该跑」只有一处实现 —— 而这一点当初就写成
 * 判据了（「接调度器时不需要改这个文件」），现在兑现：接的时候这个文件一个字没动。
 */

/** 并发保护 —— 两个请求同时进来时只跑一轮。 */
let inFlight: Promise<ProbeRunSummary> | null = null;

/**
 * 当前配置的检测间隔（小时）。
 *
 * ⚠️ **读出来的值仍要自己判一次范围**（与 `custom-keys.ts` 那条同一条理由）：
 * 那张表管的是「从设置页存进来的」，管不了手工改库与更早的历史数据。
 * 一个 0 会让检测变成每一秒一次，而这在这里就是一次自己对自己的拒绝服务。
 */
export async function linkerLinkTestHours(): Promise<number> {
  const stored = await getSettingValue<number>(
    LINKER_LINKTEST_KEY,
    LINKER_LINKTEST_DEFAULT_HOURS,
  );

  if (
    typeof stored !== "number" ||
    !Number.isFinite(stored) ||
    stored < LINKER_LINKTEST_MIN_HOURS ||
    stored > LINKER_LINKTEST_MAX_HOURS
  ) {
    return LINKER_LINKTEST_DEFAULT_HOURS;
  }

  return stored;
}

/** 最近一次检测发生在什么时候。**从数据自己身上读**，没有第二个来源。 */
export async function lastLinkTestAt(): Promise<Date | null> {
  const [row] = await db
    .select({ checkedAt: linkerLinks.checkedAt })
    .from(linkerLinks)
    /*
      ⚠️ `isNotNull` 不能省：`desc()` 在 PostgreSQL 里默认 **NULLS FIRST** ——
      少了它，一行「从来没测过」的链接会被当成「最近一次是……没有时间」，
      于是 `lastRun` 是 null，判据变成「从来没跑过」，检测就会**每一页都跑一遍**。
    */
    .where(isNotNull(linkerLinks.checkedAt))
    .orderBy(desc(linkerLinks.checkedAt))
    .limit(1);

  return row?.checkedAt ?? null;
}

/** 现在到点了吗。 */
export async function linkerLinkTestIsDue(
  now: number = Date.now(),
): Promise<boolean> {
  const last = await lastLinkTestAt();

  // 从来没测过 —— 当然该跑。
  if (last === null) return true;

  const hours = await linkerLinkTestHours();

  return now - last.getTime() >= hours * 60 * 60 * 1000;
}

/**
 * 到点了就跑一轮，没到点就什么都不做。
 *
 * ⚠️ **多调几次是安全的**（这是它能被「任何东西」触发的前提）：
 *
 *   · 没到点时它直接返回 `null`，一次库都不查之外什么都不做；
 *   · 到点了但已经有另一轮在跑时，它**复用那一轮**（`inFlight`），
 *     而不是再发一轮请求出去 —— 两轮叠在一起会让所有请求同时发出，
 *     那正是「加了个后台任务之后站点开始卡」的成因。
 *
 * @returns 真跑了就返回那一轮的摘要；没跑（没到点或已在跑）返回 `null` 或那一轮的
 *   结果 —— 调用方不必区分，两者都是「现在有结果可用」。
 */
export async function runLinkerReachabilityIfDue(): Promise<ProbeRunSummary | null> {
  if (inFlight) return inFlight;

  if (!(await linkerLinkTestIsDue())) return null;

  /*
    ⚠️ 赋值与清空要成对。用 `finally` 而不是在 `then` 里清 —— 抛错时也要清，
    否则一次失败会把 `inFlight` 永久占住，之后**再也不会跑**，
    而症状是「活链检测莫名其妙停了」。
  */
  inFlight = refreshReachability().finally(() => {
    inFlight = null;
  });

  return inFlight;
}
