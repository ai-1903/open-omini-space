import "server-only";

import { cache } from "react";

import {
  DEFAULT_MAINTENANCE_ICON,
  isWithinMaintenanceWindow,
  maintenanceIconValue,
  maintenanceScheduleValue,
  maintenanceWindowAt,
  MAINTENANCE_NOTICE_LEAD_MS,
  upcomingMaintenanceWindow,
  type MaintenanceIcon,
  type MaintenanceSchedule,
} from "@/lib/settings/content";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { getTimeContext } from "@/lib/site-settings";

/**
 * 维护模式当前是否生效、要呈现什么，以及排期带来的两个时间提示。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三种「不生效」，结论一样，原因不同
 * ══════════════════════════════════════════════════════════════════════════
 *   - 总开关关着，也没有落在排期区间内
 *   - 总开关开着，但排期开着且此刻不在区间内 —— 这时**仍然是维护中**。排期是「额外
 *     再开一段时间」而不是「只在排期内才维护」，两者取并集：站主手动按下的开关不该
 *     因为设了排期就失效。
 *   - 读不到（数据库出错）—— 按不维护处理。
 *
 * 最后一条与 `getRegistrationPolicy` 的选择相反，是刻意的：那个守的是一道权限，读不到
 * 时就该拒绝；这个守的是「站点能不能访问」，读不到时把整站关掉，等于一次数据库抖动
 * 变成一次全站下线。
 *
 * ── 读的是已发布版本 ────────────────────────────────────────────────────
 * `getCommittedSettingValue` 而不是 `getSettingValue`：开发模式期间把维护模式打开，
 * 在应用之前不该真的把访客挡在外面 —— 那正是开发模式要提供的预览能力。
 */

export type MaintenanceState = {
  title: string;
  icon: MaintenanceIcon;
  /** 空串表示不呈现这一段。 */
  message: string;
  /**
   * 排期维护的预计结束时刻；**只有**「因为排期而关闭」时才有值。
   *
   * 手动开关也开着的时候不给：那时即便排期结束，站点仍然关着，写一个结束时刻是在
   * 承诺一件不会发生的事。宁可不给时间，也不要给一个错的。
   */
  endsAt: Date | null;
};

/** 排期的那一份设置，读一次给下面几个入口共用。 */
async function readSchedule(): Promise<MaintenanceSchedule | null> {
  return getCommittedSettingValue<MaintenanceSchedule | null>(
    "maintenance.schedule",
    null,
    (value) => maintenanceScheduleValue(value),
  );
}

/**
 * 生效中的维护状态；不在维护时是 `null`。
 *
 * 用 `cache()` 包一层：同一个请求里，布局要问一次「要不要拦」，页面还可能再问一次。
 */
export const getMaintenanceState = cache(
  async (): Promise<MaintenanceState | null> => {
    try {
      const [enabled, schedule, title, icon, message] = await Promise.all([
        getCommittedSettingValue<boolean>("maintenance.enabled", false),
        readSchedule(),
        getCommittedSettingValue<string>("maintenance.title", "站点维护中"),
        /*
          这一条必须给 `parse`，不能只给一个 `null` 兜底。

          `resolveValue` 在拿到的值与兜底值**类型不符**时会退回兜底 —— 那是用来挡住
          库里坏值的守卫。而 `null` 的 `typeof` 是 `"object"`，与存着的字符串不符，
          于是这一项每次都会静默地变成 `null`，图标永远停在默认值上。给它一个同类型的
          兜底，再用 `parse` 把取值收敛到合法集合里，两条路都不会踩到那个守卫。
        */
        getCommittedSettingValue<MaintenanceIcon>(
          "maintenance.icon",
          DEFAULT_MAINTENANCE_ICON,
          (value) => maintenanceIconValue(value),
        ),
        getCommittedSettingValue<string>("maintenance.message", ""),
      ]);

      /*
        站点时区。`getTimeContext()` 也读公开设置（含 `site.timezone`），且与这里一样
        走已发布版本 —— 开发模式开着时两边都看快照，不会一个看快照一个看工作副本。
      */
      const zone = (await getTimeContext()).zone;
      const now = new Date();
      const scheduled =
        schedule !== null && isWithinMaintenanceWindow(schedule, now, zone);

      if (!enabled && !scheduled) return null;

      /*
        排期区间的结束时刻。

        `maintenanceWindowAt` 不要求「尚未开始」，正是这里需要的 —— 维护进行中时
        要的恰恰是那个**正在生效**的区间的结束时刻。
      */
      const endsAt =
        !enabled && scheduled && schedule
          ? (maintenanceWindowAt(schedule, zone)?.end ?? null)
          : null;

      return {
        title: title.trim() === "" ? "站点维护中" : title,
        icon: maintenanceIconValue(icon),
        message: message.trim(),
        // 只有「排期导致关闭」才给结束时刻，理由见 `endsAt` 的说明。
        endsAt,
      };
    } catch {
      return null;
    }
  },
);

/* -------------------------------------------------------------------------- */
/* 维护前提示                                                                  */
/* -------------------------------------------------------------------------- */

export type UpcomingMaintenance = {
  start: Date;
  end: Date;
  durationMs: number;
};

/**
 * 即将开始的排期维护；距开始不足 24 小时时非 `null`。
 *
 * 与 `getMaintenanceState` 分成两个入口，而不是让后者多带一个字段：它们回答的是两个
 * 互斥的问题 —— 「站点现在关着吗」与「站点快要关了吗」。合成一个返回值的话，调用方
 * 每次都要先从里面挑出自己那一半，而挑错的后果是访客同时看到维护页和「即将维护」的
 * 横幅。
 */
export const getUpcomingMaintenance = cache(
  async (): Promise<UpcomingMaintenance | null> => {
    try {
      const schedule = await readSchedule();
      if (!schedule) return null;

      const zone = (await getTimeContext()).zone;

      const window = upcomingMaintenanceWindow(
        schedule,
        new Date(),
        zone,
        MAINTENANCE_NOTICE_LEAD_MS,
      );

      return window
        ? { start: window.start, end: window.end, durationMs: window.durationMs }
        : null;
    } catch {
      return null;
    }
  },
);
