import "server-only";

import { and, asc, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  monumentEntries,
  type MonumentEntry,
  type MonumentKind,
  type MonumentLevel,
} from "@/lib/db/schema";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/errors";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { getTimeContext } from "@/lib/site-settings";
import { instantToZonedParts } from "@/lib/time";

/**
 * The Monument（纪念日）的领域服务。
 *
 * ── 「今天」是哪天 
 * 纪念日按站点时区的墙上日期命中，不是 UTC。所以前台读取必须传一个瞬时进来，
 * 由此处换算成站点时区的月日再比较 —— 服务层读设置拿站点时区（`getTimeContext`），
 * 但调用方仍然要传 `at`，因为「今天」属于请求上下文，不该由服务层自身取系统时钟。
 *
 * ── 两种重复方式 
 *   annual  每年同月同日命中；`endsOn` 非空时是一段月日区间，允许跨年（12-31 至 01-02）
 *   single  只有 `startsOn` 该日；`endsOn` 非空时是完整日期区间
 *
 *  权限语义：服务层不证明身份。 写操作由动作层过 `requireEditor()`；此处只保证
 * 业务不变量（日期合法、区间有序、标题非空）。
 */

export type MonumentEntryView = {
  id: string;
  title: string;
  message: string | null;
  kind: MonumentKind;
  /** `YYYY-MM-DD`。 */
  startsOn: string;
  /** `YYYY-MM-DD`，`null` = 只有一天。 */
  endsOn: string | null;
  level: MonumentLevel;
  enabled: boolean;
  sortOrder: number;
  updatedAt: Date;
};

export type MonumentDraft = {
  title: string;
  message?: string | null;
  kind?: MonumentKind;
  startsOn: string;
  endsOn?: string | null;
  level?: MonumentLevel;
  enabled?: boolean;
  sortOrder?: number;
};

/* 校验                                                                        */

const dateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日期需要是 YYYY-MM-DD 形式。")
  .refine((value) => {
    // 逐字段比较而不是 `new Date()`：后者会把 2026-02-31 滚到 3 月 3 日。
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, "日期不存在。");

const draftSchema = z.object({
  title: z.string().trim().min(1).max(120),
  message: z.string().trim().max(500).nullish(),
  kind: z.enum(["annual", "single"]).default("annual"),
  startsOn: dateSchema,
  endsOn: dateSchema.nullish(),
  level: z.enum(["normal", "zero"]).default("normal"),
  enabled: z.boolean().default(true),
  sortOrder: z.number().int().min(-100_000).max(100_000).default(0),
});

const patchSchema = draftSchema.partial();

/* 投影与日期运算                                                              */

function toView(row: MonumentEntry): MonumentEntryView {
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    kind: row.kind,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    level: row.level,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt,
  };
}

/** `YYYY-MM-DD` 转成可比较的 `month * 100 + day`。 */
function monthDay(date: string): number {
  const [, month, day] = date.split("-").map(Number);

  return month * 100 + day;
}

/**
 * 一个瞬时在墙上时间中的「月日」键。
 *
 * 用 `instantToZonedParts` 而不是 `getMonth()`：后者取的是服务器本地时区，而站点
 * 可以配置成任意 IANA 时区。
 */
function monthDayOfInstant(instant: Date, zone: string): number {
  const parts = instantToZonedParts(instant, zone);

  return parts.month * 100 + parts.day;
}

function dateOfInstant(instant: Date, zone: string): string {
  const parts = instantToZonedParts(instant, zone);

  return [
    String(parts.year).padStart(4, "0"),
    String(parts.month).padStart(2, "0"),
    String(parts.day).padStart(2, "0"),
  ].join("-");
}

/**
 * 一条纪念日在给定「今天」是否命中。
 *
 * annual 用月日比较，且支持跨年区间：`start > end` 时命中条件是「≥ start 或 ≤ end」。
 * single 用完整日期比较。
 */
function matchesDay(
  row: MonumentEntry,
  today: string,
  todayMonthDay: number,
): boolean {
  if (row.kind === "single") {
    const end = row.endsOn ?? row.startsOn;

    return today >= row.startsOn && today <= end;
  }

  const start = monthDay(row.startsOn);
  const end = row.endsOn === null ? start : monthDay(row.endsOn);

  if (start <= end) {
    return todayMonthDay >= start && todayMonthDay <= end;
  }

  // 跨年区间（例如 12-31 至 01-02）：落在年底或年初都算命中。
  return todayMonthDay >= start || todayMonthDay <= end;
}

/* 读取                                                                        */

/** 后台列表：全部纪念日（含停用的），可按键名搜索。 */
export async function listMonumentEntries(input?: {
  matching?: string;
}): Promise<MonumentEntryView[]> {
  const keyword = input?.matching?.trim();

  const rows = await db
    .select()
    .from(monumentEntries)
    .where(
      keyword
        ? or(
            ilike(monumentEntries.title, `%${keyword}%`),
            ilike(monumentEntries.message, `%${keyword}%`),
          )
        : undefined,
    )
    .orderBy(asc(monumentEntries.sortOrder), asc(monumentEntries.startsOn));

  return rows.map(toView);
}

/**
 * 前台：`at` 该刻（站点时区）命中的纪念日。
 *
 * 只返回启用的条目，按等级（0 级在前）与 `sortOrder` 排 —— 0 级纪念日当天要触发整页
 * 效果，排在第一个让调用方不必再排一次。
 */
export async function listActiveMonumentEntries(input?: {
  at?: Date;
}): Promise<MonumentEntryView[]> {
  const at = input?.at ?? new Date();
  const { zone } = await getTimeContext();
  const today = dateOfInstant(at, zone);
  const todayMonthDay = monthDayOfInstant(at, zone);

  const rows = await db
    .select()
    .from(monumentEntries)
    .where(eq(monumentEntries.enabled, true))
    .orderBy(asc(monumentEntries.sortOrder), asc(monumentEntries.startsOn));

  return rows
    .filter((row) => matchesDay(row, today, todayMonthDay))
    .sort((a, b) => {
      if (a.level !== b.level) return a.level === "zero" ? -1 : 1;

      return a.sortOrder - b.sortOrder;
    })
    .map(toView);
}

/* 当天状态与临近纪念日                                                          */

/** 一天的状态：命中的条目，以及 0 级纪念日是否触发。 */
export type MonumentDayState = {
  /** 当天命中的全部条目（0 级在前，其后按 sortOrder）。 */
  entries: MonumentEntryView[];
  /** 其中等级为 0 级的条目。 */
  zeroLevelEntries: MonumentEntryView[];
  /** 是否有 0 级纪念日命中，决定是否套用站点的 0 级效果。 */
  zeroLevelActive: boolean;
};

/**
 * 某一天（站点时区）的纪念日状态。
 *
 * 供前台在布局层一次取完：该日命中的条目与「0 级效果是否启用」的判断依据。
 */
export async function getMonumentDayState(input?: {
  at?: Date;
}): Promise<MonumentDayState> {
  const entries = await listActiveMonumentEntries(input);
  const zeroLevelEntries = entries.filter((entry) => entry.level === "zero");

  return {
    entries,
    zeroLevelEntries,
    zeroLevelActive: zeroLevelEntries.length > 0,
  };
}

/** 距离最近的一次纪念日（用于首页胶囊浮窗的「接下来」）。 */
export type UpcomingMonumentEntry = {
  entry: MonumentEntryView;
  /** 下一次发生的日期，`YYYY-MM-DD`。 */
  occursOn: string;
  /** 距今天数：0 表示当天。 */
  inDays: number;
};

/**
 * 未来若干天内会发生的纪念日。
 *
 * `annual` 按月日计算下一次发生；`single` 只看 `startsOn`。区间型条目取开始日作为
 * 「下一次」，因为胶囊需要的是一个具体日期。闰日（02-29）在平年跳过，不近似成
 * 02-28 或 03-01。
 */
export async function listUpcomingMonumentEntries(input?: {
  at?: Date;
  days?: number;
}): Promise<UpcomingMonumentEntry[]> {
  const at = input?.at ?? new Date();
  const days = Math.min(Math.max(Math.round(input?.days ?? 30), 1), 366);
  const { zone } = await getTimeContext();
  const today = dateOfInstant(at, zone);
  const todayParts = today.split("-").map(Number);
  const todayInstant = Date.UTC(
    todayParts[0],
    todayParts[1] - 1,
    todayParts[2],
  );
  const limit = todayInstant + days * 24 * 60 * 60 * 1000;

  const rows = await db
    .select()
    .from(monumentEntries)
    .where(eq(monumentEntries.enabled, true))
    .orderBy(asc(monumentEntries.sortOrder), asc(monumentEntries.startsOn));

  const upcoming: UpcomingMonumentEntry[] = [];

  for (const row of rows) {
    const occurrence = nextOccurrence(row, todayParts, todayInstant, limit);

    if (occurrence === null) continue;

    upcoming.push({
      entry: toView(row),
      occursOn: occurrence.date,
      inDays: Math.round((occurrence.instant - todayInstant) / (24 * 60 * 60 * 1000)),
    });
  }

  return upcoming.sort((a, b) => {
    if (a.inDays !== b.inDays) return a.inDays - b.inDays;

    return a.entry.sortOrder - b.entry.sortOrder;
  });
}

/** 构造一个纯日历日期；该月无此日时返回 null（例如平年的 02-29）。 */
function calendarDate(
  year: number,
  month: number,
  day: number,
): { date: string; instant: number } | null {
  const instant = Date.UTC(year, month - 1, day);
  const check = new Date(instant);

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return {
    date: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    instant,
  };
}

/** 一条纪念日在范围里的下一次发生；不存在则返回 null。 */
function nextOccurrence(
  row: MonumentEntry,
  todayParts: number[],
  todayInstant: number,
  limitInstant: number,
): { date: string; instant: number } | null {
  const [year] = todayParts;

  if (row.kind === "single") {
    const [startYear, startMonth, startDay] = row.startsOn.split("-").map(Number);
    const start = calendarDate(startYear, startMonth, startDay);

    if (start === null) return null;

    if (start.instant < todayInstant || start.instant > limitInstant) return null;

    return start;
  }

  const [, month, day] = row.startsOn.split("-").map(Number);

  /*
    年度条目：从今天所在年份往前一年开始试。试三年足以覆盖「今年的已经过去」与
    跨年区间（下一次落在明年一月）两种情形。
  */
  for (let offset = -1; offset <= 2; offset += 1) {
    const candidate = calendarDate(year + offset, month, day);

    if (candidate === null) continue;

    if (candidate.instant < todayInstant) continue;
    if (candidate.instant > limitInstant) return null;

    return candidate;
  }

  return null;
}

/* 显示配置                                                                     */

export type MonumentDisplayConfig = {
  enabled: boolean;
  searchApp: boolean;
  searchContent: boolean;
  style: "capsule" | "toast" | "banner";
  effect: "none" | "desaturate" | "mono";
  desaturation: number;
  effectDuration: "always" | "ten-seconds-lock" | "ten-seconds";
  homeCapsule: boolean;
  siteCapsule: boolean;
  homeEffect: boolean;
  siteEffect: boolean;
};

/**
 * 前台展示所需的 Monument 设置（读已发布版本）。
 *
 * 与当天命中数据配套：调用方先取 `getMonumentDayState`，再按本配置决定是否渲染胶囊、
 * 以及 0 级效果如何呈现。读取走已发布设置，与访客端行为一致。
 */
export async function getMonumentDisplayConfig(): Promise<MonumentDisplayConfig> {
  const read = <T>(key: string, fallback: T) =>
    getCommittedSettingValue<T>(key, fallback);

  const [
    enabled,
    searchApp,
    searchContent,
    style,
    effect,
    desaturation,
    effectDuration,
    homeCapsule,
    siteCapsule,
    homeEffect,
    siteEffect,
  ] = await Promise.all([
    read<boolean>("apps.monument.enabled", false),
    read<boolean>("apps.monument.searchApp", true),
    read<boolean>("apps.monument.searchContent", true),
    read<MonumentDisplayConfig["style"]>("apps.monument.style", "capsule"),
    read<MonumentDisplayConfig["effect"]>("apps.monument.effect", "none"),
    read<number>("apps.monument.desaturation", 50),
    read<MonumentDisplayConfig["effectDuration"]>(
      "apps.monument.effectDuration",
      "always",
    ),
    read<boolean>("apps.monument.homeCapsule", true),
    read<boolean>("apps.monument.siteCapsule", false),
    read<boolean>("apps.monument.homeEffect", true),
    read<boolean>("apps.monument.siteEffect", true),
  ]);

  return {
    enabled,
    searchApp,
    searchContent,
    style,
    effect,
    desaturation,
    effectDuration,
    homeCapsule,
    siteCapsule,
    homeEffect,
    siteEffect,
  };
}

/* 写入                                                                        */

/**
 * 新建纪念日。
 *
 * `endsOn` 与 `startsOn` 的相对顺序由数据库 CHECK 兜底（annual 的跨年区间是合法的，
 * 所以该处只按完整日期比较）。此处再判一次是为了给出字段级错误而不是 500。
 */
export async function createMonumentEntry(
  draft: MonumentDraft,
): Promise<ActionResult<MonumentEntryView>> {
  const parsed = draftSchema.safeParse(draft);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;

  if (data.endsOn !== null && data.endsOn !== undefined) {
    if (data.endsOn < data.startsOn) {
      return fail("VALIDATION", "结束日期不能早于开始日期。", {
        endsOn: ["结束日期不能早于开始日期。"],
      });
    }
  }

  const [row] = await db
    .insert(monumentEntries)
    .values({
      title: data.title,
      message: data.message ?? null,
      kind: data.kind,
      startsOn: data.startsOn,
      endsOn: data.endsOn ?? null,
      level: data.level,
      enabled: data.enabled,
      sortOrder: data.sortOrder,
    })
    .returning();

  return ok(toView(row));
}

/** 修改纪念日。只写 patch 里出现的字段。 */
export async function updateMonumentEntry(input: {
  id: string;
  patch: Partial<MonumentDraft>;
}): Promise<ActionResult<MonumentEntryView>> {
  const parsed = patchSchema.safeParse(input.patch);
  if (!parsed.success) return validationFailure(parsed.error);

  const [current] = await db
    .select()
    .from(monumentEntries)
    .where(eq(monumentEntries.id, input.id))
    .limit(1);

  if (!current) return fail("NOT_FOUND", "纪念日不存在。");

  const patch = parsed.data;
  const startsOn = patch.startsOn ?? current.startsOn;
  const endsOn =
    patch.endsOn !== undefined ? patch.endsOn : current.endsOn;

  if (endsOn !== null && endsOn !== undefined && endsOn < startsOn) {
    return fail("VALIDATION", "结束日期不能早于开始日期。", {
      endsOn: ["结束日期不能早于开始日期。"],
    });
  }

  const [row] = await db
    .update(monumentEntries)
    .set({
      title: patch.title ?? current.title,
      message: patch.message !== undefined ? patch.message : current.message,
      kind: patch.kind ?? current.kind,
      startsOn,
      endsOn: endsOn ?? null,
      level: patch.level ?? current.level,
      enabled: patch.enabled ?? current.enabled,
      sortOrder: patch.sortOrder ?? current.sortOrder,
    })
    .where(eq(monumentEntries.id, input.id))
    .returning();

  return ok(toView(row));
}

/** 删除纪念日。 */
export async function deleteMonumentEntry(
  id: string,
): Promise<ActionResult<void>> {
  const [row] = await db
    .delete(monumentEntries)
    .where(and(eq(monumentEntries.id, id)))
    .returning({ id: monumentEntries.id });

  if (!row) return fail("NOT_FOUND", "纪念日不存在。");

  return ok();
}

/* 批量操作                                                                     */

/** 批量启用 / 停用纪念日（全量 id 校验，事务）。 */
export async function setMonumentEntriesEnabled(input: {
  ids: readonly string[];
  enabled: boolean;
}): Promise<ActionResult<{ updated: number }>> {
  const existing = await db
    .select({ id: monumentEntries.id })
    .from(monumentEntries);
  const existingIds = new Set(existing.map((row) => row.id));
  const incoming = [...new Set(input.ids)];

  if (incoming.length === 0 || incoming.length !== input.ids.length) {
    return fail("VALIDATION", "批量操作至少选择一条记录且不能重复。");
  }

  if (incoming.some((id) => !existingIds.has(id))) {
    return fail("VALIDATION", "所选记录中有不存在的项。");
  }

  await db.transaction(async (tx) => {
    for (const id of incoming) {
      await tx
        .update(monumentEntries)
        .set({ enabled: input.enabled })
        .where(eq(monumentEntries.id, id));
    }
  });

  return ok({ updated: incoming.length });
}

/** 批量删除纪念日（全量 id 校验，事务）。 */
export async function deleteMonumentEntries(input: {
  ids: readonly string[];
}): Promise<ActionResult<{ updated: number }>> {
  const existing = await db
    .select({ id: monumentEntries.id })
    .from(monumentEntries);
  const existingIds = new Set(existing.map((row) => row.id));
  const incoming = [...new Set(input.ids)];

  if (incoming.length === 0 || incoming.length !== input.ids.length) {
    return fail("VALIDATION", "批量操作至少选择一条记录且不能重复。");
  }

  if (incoming.some((id) => !existingIds.has(id))) {
    return fail("VALIDATION", "所选记录中有不存在的项。");
  }

  await db.transaction(async (tx) => {
    for (const id of incoming) {
      await tx.delete(monumentEntries).where(eq(monumentEntries.id, id));
    }
  });

  return ok({ updated: incoming.length });
}
