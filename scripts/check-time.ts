/**
 * `src/lib/time.ts` 的断言表。
 *
 *   pnpm exec tsx scripts/check-time.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这个文件值得长期留着
 * ══════════════════════════════════════════════════════════════════════════
 * 时区换算错一个分支不会崩，只会**悄悄差一小时或一天** —— 上个月那张排期表设了却不
 * 生效，就是这类错误的一个实例，而它花了很久才被认出来。这里的每条断言都对应一个
 * 具体的失败方式，跑一遍只要几百毫秒。
 *
 * 期望值不是推导出来的，是**量出来的**：时区那几条与 V8 自己的
 * `new Date(y, m, d, h, mi)` 对拍过（设 `TZ` 后运行），因为迁移的承诺正是「把现有的
 * `new Date(字符串)` 换成按站点时区解析，边界行为保持不变」。
 */

import {
  isWithinMaintenanceWindow,
  maintenanceWindowAt,
  upcomingMaintenanceWindow,
} from "../src/lib/settings/content";
import {
  formatDate,
  formatDateNumeric,
  formatDateTime,
  formatDurationHours,
  formatPostDate,
  formatRelativeTime,
  formatTimeUntil,
  instantToZonedParts,
  isNewPost,
  isValidTimeZone,
  parseDateOnly,
  parseWallDateTime,
  resolveTimeZone,
  resolveZonedWallTime,
  toDateInputValue,
  toDateTimeInputValue,
  zoneOffsetLabel,
  type TimeContext,
} from "../src/lib/time";

let failures = 0;

function check(name: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);

  if (a === e) {
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}\n         期望 ${e}\n         实际 ${a}`);
  }
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

const ctx = (over: Partial<TimeContext> = {}): TimeContext => ({
  zone: "Asia/Shanghai",
  hour12: false,
  showUtc: false,
  relativeDates: false,
  newBadge: false,
  ...over,
});

/* -------------------------------------------------------------------------- */
console.log("\n墙上时间 → 绝对时刻（与 V8 对拍）");
/* -------------------------------------------------------------------------- */

check(
  "上海 · 普通时刻",
  iso(parseWallDateTime("2026-06-01T12:00", "Asia/Shanghai")),
  "2026-06-01T04:00:00.000Z",
);

check(
  "加尔各答 · 半小时偏移",
  iso(parseWallDateTime("2026-06-01T12:00", "Asia/Kolkata")),
  "2026-06-01T06:30:00.000Z",
);

check(
  "纽约 · 春季缺口（02:30 不存在）→ 切换后",
  iso(parseWallDateTime("2026-03-08T02:30", "America/New_York")),
  "2026-03-08T07:30:00.000Z",
);

check(
  "纽约 · 秋季重叠（01:30 出现两次）→ 较早那次",
  iso(parseWallDateTime("2026-11-01T01:30", "America/New_York")),
  "2026-11-01T05:30:00.000Z",
);

check(
  "伦敦 · 春季缺口",
  iso(parseWallDateTime("2026-03-29T01:30", "Europe/London")),
  "2026-03-29T01:30:00.000Z",
);

check(
  "伦敦 · 秋季重叠",
  iso(parseWallDateTime("2026-10-25T01:30", "Europe/London")),
  "2026-10-25T00:30:00.000Z",
);

check(
  "UTC · 无偏移",
  iso(parseWallDateTime("2026-01-01T00:00", "UTC")),
  "2026-01-01T00:00:00.000Z",
);

check(
  "缺口会被标出来（供界面提示用）",
  resolveZonedWallTime({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, "America/New_York").kind,
  "gap",
);

check(
  "重叠会被标出来",
  resolveZonedWallTime({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, "America/New_York").kind,
  "overlap",
);

check(
  "普通时刻是 exact",
  resolveZonedWallTime({ year: 2026, month: 6, day: 1, hour: 12 }, "Asia/Shanghai").kind,
  "exact",
);

/* -------------------------------------------------------------------------- */
console.log("\n午夜不能变成 24 点");
/* -------------------------------------------------------------------------- */

check(
  "上海 · 当地午夜",
  instantToZonedParts(new Date("2026-01-01T16:00:00Z"), "Asia/Shanghai").hour,
  0,
);

check(
  "UTC · 当地午夜",
  instantToZonedParts(new Date("2026-01-01T00:00:00Z"), "UTC").hour,
  0,
);

/* -------------------------------------------------------------------------- */
console.log("\n偏移标签");
/* -------------------------------------------------------------------------- */

const at = new Date("2026-06-01T00:00:00Z");

check("上海", zoneOffsetLabel("Asia/Shanghai", at), "GMT+8");
check("加尔各答 · 半小时", zoneOffsetLabel("Asia/Kolkata", at), "GMT+5:30");
check("纽约 · 夏令时", zoneOffsetLabel("America/New_York", at), "GMT-4");
check("UTC", zoneOffsetLabel("UTC", at), "UTC");

/* -------------------------------------------------------------------------- */
console.log("\n时区校验（不能用 supportedValuesOf 当白名单）");
/* -------------------------------------------------------------------------- */

for (const zone of ["Asia/Shanghai", "UTC", "Etc/UTC", "Asia/Kolkata"]) {
  check(`${zone} 合法`, isValidTimeZone(zone), true);
}

for (const zone of ["", "  ", "Mars/Base", "Asia/Shanghai; DROP TABLE", 42, null]) {
  check(`${JSON.stringify(zone)} 非法`, isValidTimeZone(zone), false);
}

check(
  "留空回退到服务器时区",
  resolveTimeZone("") === Intl.DateTimeFormat().resolvedOptions().timeZone,
  true,
);

check(
  "非法值也回退而不是抛错",
  resolveTimeZone("Mars/Base") === Intl.DateTimeFormat().resolvedOptions().timeZone,
  true,
);

/* -------------------------------------------------------------------------- */
console.log("\n日期解析与输入框（不能按 UTC 取）");
/* -------------------------------------------------------------------------- */

check(
  "日期 → 站点时区当日零点",
  iso(parseDateOnly("2026-09-11", "Asia/Shanghai")),
  "2026-09-10T16:00:00.000Z",
);

check("不存在的日期被拒", parseDateOnly("2026-02-30", "Asia/Shanghai"), null);
check("月份越界被拒", parseDateOnly("2026-13-01", "Asia/Shanghai"), null);
check("闰日有效", iso(parseDateOnly("2028-02-29", "UTC")), "2028-02-29T00:00:00.000Z");

// 当地 9 月 11 日 07:00（+08:00）= 2026-09-10T23:00Z。toISOString 会给出 09-10，
// 也就是「前一天」—— 正是要避免的那个错。
const earlyMorning = new Date("2026-09-10T23:00:00Z");
check("清晨的时刻不退回前一天", toDateInputValue(earlyMorning, ctx()), "2026-09-11");
check(
  "同上的 UTC 取法会错（反证）",
  earlyMorning.toISOString().slice(0, 10),
  "2026-09-10",
);
check(
  "datetime-local 取值",
  toDateTimeInputValue(earlyMorning, ctx()),
  "2026-09-11T07:00",
);

check(
  "输入框往返不漂移",
  toDateInputValue(parseDateOnly("2026-09-11", "Asia/Shanghai")!, ctx()),
  "2026-09-11",
);

/* -------------------------------------------------------------------------- */
console.log("\n格式化");
/* -------------------------------------------------------------------------- */

check("日期", formatDate(earlyMorning, ctx()), "2026年9月11日");
check("数值日期", formatDateNumeric(earlyMorning, ctx()), "2026-09-11");
check("24 小时制", formatDateTime(earlyMorning, ctx()), "2026年9月11日 07:00");
// 12 小时制**不带**上午/下午：07:00 → `7:00`，14:04 → `2:04`。见 `hourPart` 的说明。
check(
  "12 小时制 · 上午",
  formatDateTime(earlyMorning, ctx({ hour12: true })),
  "2026年9月11日 7:00",
);
check(
  "12 小时制 · 下午（与上午写法相同）",
  formatDateTime(new Date("2026-09-11T06:04:00Z"), ctx({ hour12: true })),
  "2026年9月11日 2:04",
);
check(
  "12 小时制 · 正午归到 12",
  formatDateTime(new Date("2026-09-11T04:00:00Z"), ctx({ hour12: true })),
  "2026年9月11日 12:00",
);
check(
  "12 小时制 · 午夜归到 12",
  formatDateTime(new Date("2026-09-10T16:00:00Z"), ctx({ hour12: true })),
  "2026年9月11日 12:00",
);
check(
  "12 小时制 · UTC 附注仍是 24 小时",
  formatDateTime(earlyMorning, ctx({ hour12: true, showUtc: true })),
  "2026年9月11日 7:00（UTC 2026-09-10 23:00）",
);
check(
  "附 UTC",
  formatDateTime(earlyMorning, ctx({ showUtc: true })),
  "2026年9月11日 07:00（UTC 2026-09-10 23:00）",
);
check("时长 · 整点", formatDurationHours(2 * 3_600_000), "2");
check("时长 · 半小时", formatDurationHours(2.5 * 3_600_000), "2.5");

/* -------------------------------------------------------------------------- */
console.log("\n自然时间");
/* -------------------------------------------------------------------------- */

const now = new Date("2026-09-11T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

check("刚刚", formatRelativeTime(ago(20_000), now), "刚刚");
check("分钟", formatRelativeTime(ago(12 * 60_000), now), "12 分钟前");
check("小时", formatRelativeTime(ago(3 * 3_600_000), now), "3 小时前");
check("天", formatRelativeTime(ago(5 * 86_400_000), now), "5 天前");
check("月", formatRelativeTime(ago(70 * 86_400_000), now), "2 个月前");
check("年", formatRelativeTime(ago(800 * 86_400_000), now), "2 年前");
check("未来交给 formatTimeUntil", formatRelativeTime(new Date(now.getTime() + 3_600_000), now), "还有 1 小时");
check("还有几天", formatTimeUntil(new Date(now.getTime() + 3 * 86_400_000), now), "还有 3 天");

/* -------------------------------------------------------------------------- */
console.log("\n文章列表策略（3 天 / 7 天两个独立阈值）");
/* -------------------------------------------------------------------------- */

const postCtx = ctx({ relativeDates: true });

check("2 天前 → 相对", formatPostDate(ago(2 * 86_400_000), postCtx, now), "2 天前");
check("恰好 3 天 → 日期", formatPostDate(ago(3 * 86_400_000), postCtx, now), "2026年9月8日");
check("4 天前 → 日期", formatPostDate(ago(4 * 86_400_000), postCtx, now), "2026年9月7日");
check(
  "开关关闭 → 一律日期",
  formatPostDate(ago(2 * 86_400_000), ctx(), now),
  "2026年9月9日",
);

check("6 天前是新的", isNewPost(ago(6 * 86_400_000), now), true);
check("8 天前不是", isNewPost(ago(8 * 86_400_000), now), false);
check("未来不算新", isNewPost(new Date(now.getTime() + 86_400_000), now), false);

/* -------------------------------------------------------------------------- */
console.log("\n维护排期（按站点时区解析）");
/* -------------------------------------------------------------------------- */

const schedule = (start: string, end: string) => ({
  enabled: true,
  start,
  end,
});

const window = maintenanceWindowAt(
  schedule("2026-09-11T22:00", "2026-09-12T02:00"),
  "Asia/Shanghai",
);

check("区间起点", iso(window?.start ?? null), "2026-09-11T14:00:00.000Z");
check("区间终点", iso(window?.end ?? null), "2026-09-11T18:00:00.000Z");
check("时长 4 小时", window?.durationMs, 4 * 3_600_000);

check(
  "跨午夜：起点晚于终点时按次日算",
  iso(
    maintenanceWindowAt(schedule("2026-09-11T23:00", "2026-09-11T02:00"), "Asia/Shanghai")
      ?.end ?? null,
  ),
  "2026-09-11T18:00:00.000Z",
);

check(
  "非跨午夜：终点晚于起点时原样",
  iso(
    maintenanceWindowAt(schedule("2026-09-11T10:00", "2026-09-11T12:00"), "Asia/Shanghai")
      ?.end ?? null,
  ),
  "2026-09-11T04:00:00.000Z",
);

// 同一份排期在两个时区下指向两个不同的时刻 —— 这正是必须显式传时区的原因。
check(
  "换一个时区，同一个墙上时间指向另一刻",
  iso(maintenanceWindowAt(schedule("2026-09-11T12:00", "2026-09-11T14:00"), "UTC")?.start ?? null),
  "2026-09-11T12:00:00.000Z",
);

check(
  "同一份排期在 +08:00 下早 8 小时",
  iso(maintenanceWindowAt(schedule("2026-09-11T12:00", "2026-09-11T14:00"), "Asia/Shanghai")?.start ?? null),
  "2026-09-11T04:00:00.000Z",
);

check("开关关着时没有区间", maintenanceWindowAt({ enabled: false, start: "2026-09-11T10:00", end: "2026-09-11T12:00" }, "UTC"), null);
check("缺一半时没有区间", maintenanceWindowAt(schedule("2026-09-11T10:00", ""), "UTC"), null);
check("坏字符串时没有区间", maintenanceWindowAt(schedule("不是时间", "2026-09-11T12:00"), "UTC"), null);

check(
  "此刻在区间内",
  isWithinMaintenanceWindow(
    schedule("2026-09-11T10:00", "2026-09-11T14:00"),
    new Date("2026-09-11T04:00:00Z"),
    "Asia/Shanghai",
  ),
  true,
);

check(
  "此刻在区间外",
  isWithinMaintenanceWindow(
    schedule("2026-09-11T10:00", "2026-09-11T14:00"),
    new Date("2026-09-11T08:00:00Z"),
    "Asia/Shanghai",
  ),
  false,
);

check(
  "距开始不足 24 小时 → 提示",
  upcomingMaintenanceWindow(
    schedule("2026-09-12T10:00", "2026-09-12T12:00"),
    new Date("2026-09-11T20:00:00Z"),
    "Asia/Shanghai",
  ) !== null,
  true,
);

check(
  "距开始超过 24 小时 → 不提示",
  upcomingMaintenanceWindow(
    schedule("2026-09-14T10:00", "2026-09-14T12:00"),
    new Date("2026-09-11T20:00:00Z"),
    "Asia/Shanghai",
  ),
  null,
);

check(
  "已经开始 → 不提示（交给维护页）",
  upcomingMaintenanceWindow(
    schedule("2026-09-11T10:00", "2026-09-11T14:00"),
    new Date("2026-09-11T04:00:00Z"),
    "Asia/Shanghai",
  ),
  null,
);

/* -------------------------------------------------------------------------- */

console.log(
  failures === 0
    ? "\n全部通过\n"
    : `\n${failures} 项不符\n`,
);

process.exit(failures === 0 ? 0 : 1);
