import "server-only";

import { eq } from "drizzle-orm";

import { invalidateTag } from "@/lib/cache/store";
import { SETTINGS_TAG } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import { siteSettings } from "@/lib/db/schema";

import {
  dashboardNoticeFor,
  dashboardNoticeForTarget,
  type DashboardNotice,
} from "./dashboard-notice-match";

/**
 * 后台各处的待办提醒标记。
 *
 * 侧边栏的红点与数字由本模块的数据画出：有可用的软件更新时，主侧边栏的「设置」、
 * 设置侧边栏的「通用」与「软件更新」三处同时显示。标记回答的是「哪里有一件事
 * 需要处理」，不是一项数字统计。
 *
 * 存 site_settings，键 system.dashboardNotices，值是一个以标记名为键的对象。
 * 与 system.updateFeed、system.licenseState 同一类：存的是状态而不是业务数据，
 * jsonb 装得下。读写照 throttle.ts 的做法：读一个键、写回、非原子但低频。
 *
 * 写入之后必须让设置缓存失效。原因与 dev-mode.ts、services/settings.ts 的写路径
 * 相同：site_settings 有缓存层，不清的话读到的还是旧值，而症状是「标记置上了、
 * 侧边栏不显示」，排查方向会被带偏。
 *
 * 刻意不提供「用户点一下消掉」此类接口。
 *
 * 需求是标记在事情真正做完之前一直显示，提醒的是「还有更新可装」。清除的唯一途径
 * 是置上标记的一方在完成后调用 clearDashboardNotice。访问一次页面、点一下红点、
 * 换个路由，都不该让提醒消失。因此不要在此处添加 dismiss 一类的函数：否则会把
 * 「提醒」变成「一次性提示」，而需求不要后者。
 *
 * 形状与两个匹配函数在 `dashboard-notice-match.ts`。下面转出对应名字，调用点仍然
 * 只认本文件。
 */

export { dashboardNoticeFor, dashboardNoticeForTarget };
export type { DashboardNotice };

const KEY = "system.dashboardNotices";

/**
 * 库里该行的形状不可信，可能来自更早的版本或手工改库。逐字段兜底，而不是全局
 * 断言：加一个字段时，旧行不该让全部标记读不出来。
 */
function coerce(value: unknown): Record<string, DashboardNotice> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }

  const result: Record<string, DashboardNotice> = {};

  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;

    const item = raw as Partial<DashboardNotice>;

    if (typeof item.count !== "number" || !Number.isFinite(item.count)) continue;
    if (typeof item.since !== "string") continue;
    if (typeof item.summary !== "string") continue;
    if (
      !Array.isArray(item.targets) ||
      item.targets.some((target) => typeof target !== "string")
    ) {
      continue;
    }

    result[key] = {
      count: item.count,
      since: item.since,
      summary: item.summary,
      targets: item.targets as string[],
    };
  }

  return result;
}

async function write(all: Record<string, DashboardNotice>): Promise<void> {
  await db
    .insert(siteSettings)
    .values({
      key: KEY,
      value: all,
      category: "general",
      description: "后台各处的待办提醒标记。由系统写入，通常无需手动修改。",
      // 内部状态，不送到浏览器。
      exposure: "system",
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value: all, updatedAt: new Date() },
    });

  invalidateTag(SETTINGS_TAG);
}

/** 全部标记。不存在时返回一个空对象。 */
export async function readDashboardNotices(): Promise<
  Record<string, DashboardNotice>
> {
  const [row] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, KEY))
    .limit(1);

  return coerce(row?.value);
}

/**
 * 置上一条标记。幂等。
 *
 * 已经存在时保留原来的 since。since 记的是「什么时候开始需要提醒」，不是「上次
 * 刷新」，后者每次检查都会变，拿来显示会让人以为提醒是刚出现的。count、summary、
 * targets 随新值更新，因其描述的是当下状态。
 */
export async function raiseDashboardNotice(
  key: string,
  notice: { count: number; summary: string; targets: string[] },
): Promise<void> {
  const all = await readDashboardNotices();
  const previous = all[key];

  all[key] = {
    count: notice.count,
    summary: notice.summary,
    targets: [...notice.targets],
    since: previous?.since ?? new Date().toISOString(),
  };

  await write(all);
}

/**
 * 清除一条标记。只给置上标记的一方在事情完成后调用。
 *
 * 标记不存在时不做任何写入，避免一次无意义的落库。
 */
export async function clearDashboardNotice(key: string): Promise<void> {
  const all = await readDashboardNotices();

  if (!(key in all)) return;

  delete all[key];

  await write(all);
}
