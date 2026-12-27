/**
 * 全站唯一的「时间」入口：获取、换算、格式化、自然语言表达。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它
 * ══════════════════════════════════════════════════════════════════════════
 * 在这之前，同一时刻在项目里会显示成三个样子：一部分地方硬编码 `timeZone: "UTC"`，
 * 一部分跟随服务器本地时区，还有一部分（客户端组件）跟随访客浏览器的时区。解析那边
 * 同样是三套口径：文章发布日按服务器时区、有效期按 UTC 零点、维护排期又是另一套。
 *
 * 这个模块把这几件事收成一处：**任何时间都显式地属于某个时区**，而那个时区由设置里
 * 的「站点时区」决定，不再由「代码跑在哪儿」决定。
 *
 * ── 本模块是纯的 ────────────────────────────────────────────────────────
 * 零依赖：不 import `server-only`、React、zod，也不读数据库。服务端组件、客户端组件、
 * Node 脚本都能加载 —— 与 `lib/settings/content.ts` 的约定一致。设置由调用方通过
 * `TimeContext` 传进来，所以这里的每个函数都是确定的、可测的。
 *
 * ── 两个必须遵守的约定 ──────────────────────────────────────────────────
 *
 * **一、不用 `.format()`，只用 `formatToParts()`。**
 * `.format()` 的输出随 ICU 版本、locale 数据、运行环境而变（月份名、数字形态、标点）。
 * 服务端渲染一次、浏览器再渲染一次，两次不同就是 hydration mismatch。这里只从
 * `formatToParts` 里取**数字字段**，再自己拼上固定的标点与中文，于是 Node 与浏览器
 * 的输出逐字节相同。相对时间同理，手写而不用 `Intl.RelativeTimeFormat`。
 *
 * **二、时区只从 `TimeContext` 来，绝不从运行环境来。**
 * 任何一处依赖「服务器本地时区」或 `resolvedOptions().timeZone`，都会重新引入这次
 * 要消除的那类问题。
 */

/* -------------------------------------------------------------------------- */
/* 上下文                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 格式化一个时间所需要的全部信息。
 *
 * ── 为什么是一个对象而不是四个参数 ──────────────────────────────────────
 * 每个格式化函数都需要「哪个时区」「12 还是 24 小时制」，而其中一部分还需要
 * 「要不要附 UTC」「相对时间开不开」。逐个往下传会让调用点变成一串位置参数，而
 * 传错顺序（zone 与一个布尔值互换）在类型上未必看得出来。一个对象还能整体塞进
 * props 递给客户端组件。
 *
 * 只含 string 与 boolean，因此可以安全地跨服务端/客户端边界序列化。
 */
export type TimeContext = {
  /** 站点时区，IANA 名。已经过 `resolveTimeZone` 解析，一定合法。 */
  zone: string;
  /** true = 12 小时制（下午 2:04）；false = 24 小时制（14:04）。 */
  hour12: boolean;
  /** 前台在时刻后附上对应的 UTC 时刻。 */
  showUtc: boolean;
  /** 前台文章列表：发布不足 `RELATIVE_DATE_DAYS` 天时显示相对时间。 */
  relativeDates: boolean;
  /** 前台文章列表：给新文章加「新」徽标。 */
  newBadge: boolean;
};

/** 兜底上下文。用在读不到设置的地方（构建期、纯脚本）。 */
export const FALLBACK_TIME_CONTEXT: TimeContext = {
  zone: "UTC",
  hour12: false,
  showUtc: false,
  relativeDates: false,
  newBadge: false,
};

/* -------------------------------------------------------------------------- */
/* 阈值                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 文章列表里，发布不足这么多天就显示相对时间。
 *
 * 与 `NEW_BADGE_DAYS` 刻意分开：这一条是**阅读辅助**（「3 天前」比一个日期更容易
 * 判断新旧），那一条是**吸引注意**。共用一个常量会让其中一方被迫妥协 —— 三天足够
 * 让人知道「这是新的」，却不足以让一个「新」徽标显得珍贵。
 */
export const RELATIVE_DATE_DAYS = 3;

/** 发布不足这么多天的文章带「新」徽标。一周是这类标记的通行尺度。 */
export const NEW_BADGE_DAYS = 7;

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/* -------------------------------------------------------------------------- */
/* 墙上时间与绝对时刻                                                          */
/* -------------------------------------------------------------------------- */

export type ZoneParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
};

export type WallTimeParts = {
  year: number;
  month: number;
  day: number;
  hour?: number;
  minute?: number;
  second?: number;
};

/**
 * 墙上时间落在夏令时切换处时的结果。
 *
 * - `exact`   正常时刻，一一对应。
 * - `gap`     春季跳过的那一小时（这个钟点在当地**不存在**）。
 * - `overlap` 秋季回拨重复的那一小时（同一钟点出现两次）。
 *
 * 这两种边界一年各两次，但它们的处理方式必须与 `new Date(y, m, d, h)` 一致 ——
 * 否则把现有的解析迁过来时会悄悄改变行为。见 `resolveZonedWallTime`。
 */
export type WallTimeResolution = {
  instant: Date;
  kind: "exact" | "gap" | "overlap";
  /** 另一个合法候选；`exact` 时没有。 */
  alternative?: Date;
};

/**
 * `Intl.DateTimeFormat` 的构造有开销，且同一个时区会被反复用到。
 *
 * 缓存的是 formatter 而不是格式化结果 —— formatter 是无状态的，可以安全复用。
 * 不设上限：整个进程用到的时区数量等于站点的时区加上 UTC，不会有第二个。
 */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);

  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      /*
        必须是 `hourCycle: "h23"`，不能写 `hour12: false`。

        规范里 `hour12` 会**覆盖** `hourCycle`，而它落到哪个 h 变体由实现决定 ——
        部分 ICU 的 "h24" 在午夜给出 `24` 而不是 `00`。`h23` 才是「00-23」这个明确的
        区间。即便这样，下面仍然做了 `% 24` 的防御（见 `instantToZonedParts`）。
      */
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, formatter);
  }

  return formatter;
}

/** 一个绝对时刻在指定时区里的墙上时间。 */
export function instantToZonedParts(
  date: Date | number,
  zone: string,
): ZoneParts {
  const ms = typeof date === "number" ? date : date.getTime();

  if (!Number.isFinite(ms)) {
    throw new RangeError("instantToZonedParts: 收到了一个无效的时刻。");
  }

  const parts = formatterFor(zone).formatToParts(new Date(ms));

  const num = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");

  return {
    year: num("year"),
    month: num("month"),
    day: num("day"),
    // 历史 ICU 在 h24 下把午夜写成 24。归零是防御，不是多余 —— 一个 24 点会让
    // 「日期 + 时间」拼出 `2026-01-01 24:00`，而它既不是 00:00 也不是次日。
    hour: num("hour") % 24,
    minute: num("minute"),
    second: num("second"),
    // `Intl` 不提供毫秒，从 epoch 取模。负数要修正到 0-999。
    millisecond: ((ms % 1000) + 1000) % 1000,
  };
}

/**
 * 某一时刻、某个时区相对 UTC 的偏移（毫秒，东正西负）。
 *
 * 做法：把该时刻的墙上时间当成 UTC 再减回去，差就是偏移。毫秒要先抹掉 —— 墙上时间
 * 的精度只到秒，不抹的话偏移里会混进一个不足一秒的余数。
 */
export function zoneOffsetMs(zone: string, at: Date | number): number {
  const ms = typeof at === "number" ? at : at.getTime();
  const parts = instantToZonedParts(ms, zone);

  const asIfUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );

  return asIfUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * 偏移的短标签：`UTC` / `GMT+8` / `GMT-5` / `GMT+5:30`。
 *
 * 不用 `timeZoneName: "shortOffset"` —— 它的输出形态随 ICU 版本变（`GMT+8` 与
 * `GMT+08:00` 都出现过），会把已经消除掉的两端不一致重新引进来。手算的结果是确定的。
 */
export function zoneOffsetLabel(zone: string, at: Date | number): string {
  const offset = zoneOffsetMs(zone, at);
  if (offset === 0) return "UTC";

  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const hours = Math.floor(abs / HOUR_MS);
  const minutes = Math.floor((abs % HOUR_MS) / MINUTE_MS);

  return minutes === 0
    ? `GMT${sign}${hours}`
    : `GMT${sign}${hours}:${String(minutes).padStart(2, "0")}`;
}

/**
 * 把一个**墙上时间**按指定时区解析成绝对时刻。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  算法
 * ══════════════════════════════════════════════════════════════════════════
 * 墙上时间 `W` 与绝对时刻 `t` 的关系是 `t = W - offset(t)`，而 `offset` 又取决于 `t`
 * —— 这是一个需要先知道答案才能算答案的方程。做法是先猜：令 `g = Date.UTC(W)`，把
 * `W` 错误地当成 UTC。因为真实偏移在 [-12h, +14h] 之间，所以 `|t - g| ≤ 14h`。
 *
 * 于是取 `g` 前后各 24 小时这两个探测点的偏移：48 小时内现代时区至多发生一次切换，
 * 因此这两个值正好覆盖 `W` 可能对应的**全部**偏移。对每个偏移算出候选时刻，再用
 * `instantToZonedParts` 反查它的墙上时间是否与 `W` 逐字段相等 —— 相等才算数。
 *
 * ── 为什么是「逐字段反查」而不是「迭代两次」 ────────────────────────────
 * 「按 g 的偏移算一次、再按结果的偏移修正一次」是常见写法，但它在回拨时会漏：伦敦
 * 秋季回拨那天 `g = 01:30Z` 已经落在切换之后，两次迭代都只会得到较晚那个候选，拿不到
 * 较早的。逐字段反查不依赖初始猜测落在哪一侧，缺口与重叠都能判出来。
 *
 * ── 边界情形的选择（已与 V8 对齐） ──────────────────────────────────────
 * - **缺口**（春季跳过的那一小时）：取**切换后**，与 `new Date(y, m, d, h)` 一致。
 * - **重叠**（秋季重复的那一小时）：取**较早那次**，同样与 V8 一致。
 *
 * 这两条不是随便定的：现有的解析全是 `new Date(字符串)`，迁移过来只是把「按运行环境
 * 的时区」换成「按站点时区」。边界行为保持一致，迁移就不会引入新的解析怪癖。
 * 实测对照见 `scripts/check-time.ts`。
 */
export function resolveZonedWallTime(
  parts: WallTimeParts,
  zone: string,
): WallTimeResolution {
  const { year, month, day } = parts;
  const hour = parts.hour ?? 0;
  const minute = parts.minute ?? 0;
  const second = parts.second ?? 0;

  const g = Date.UTC(year, month - 1, day, hour, minute, second);

  const before = zoneOffsetMs(zone, g - 24 * HOUR_MS);
  const after = zoneOffsetMs(zone, g + 24 * HOUR_MS);
  const offsets = before === after ? [before] : [before, after];

  const matches = (instantMs: number): boolean => {
    const at = instantToZonedParts(instantMs, zone);
    return (
      at.year === year &&
      at.month === month &&
      at.day === day &&
      at.hour === hour &&
      at.minute === minute &&
      at.second === second
    );
  };

  const candidates: number[] = [];

  for (const offset of offsets) {
    const candidate = g - offset;
    if (matches(candidate) && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  }

  if (candidates.length === 1) {
    return { instant: new Date(candidates[0]), kind: "exact" };
  }

  if (candidates.length > 1) {
    // 秋季回拨：同一钟点出现两次。取较早那次（切换前的偏移）。
    candidates.sort((a, b) => a - b);
    return {
      instant: new Date(candidates[0]),
      kind: "overlap",
      alternative: new Date(candidates[candidates.length - 1]),
    };
  }

  /*
    没有合法候选：这个钟点在当地不存在（春季缺口）。

    两个候选分列缺口两侧，取较晚的 —— 也就是切换之后的那一侧，与 V8 一致。
  */
  const bracketing = offsets.map((offset) => g - offset).sort((a, b) => a - b);

  return {
    instant: new Date(bracketing[bracketing.length - 1]),
    kind: "gap",
    alternative: new Date(bracketing[0]),
  };
}

/** `resolveZonedWallTime` 的简写，只取时刻。 */
export function zonedWallTimeToInstant(
  parts: WallTimeParts,
  zone: string,
): Date {
  return resolveZonedWallTime(parts, zone).instant;
}

/* -------------------------------------------------------------------------- */
/* 时区                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 这个名字是不是一个能用的时区。
 *
 * ⚠ **不要改用 `Intl.supportedValuesOf` 来校验。** 它并不列出全部可用取值：实测
 * （Node 24）418 项里没有 `UTC`，也没有 `Asia/Kolkata`（它按 CLDR 口径列的是
 * `Asia/Calcutta`）—— 而 `Intl` 对这两个都能正常构造。拿那份清单当白名单，会让站主
 * 填 `UTC` 被拒。
 *
 * 反过来，「能构造出来」正是「能用」的定义，所以直接试一次最准确。构造 formatter 的
 * 开销很小，而这个函数只在保存设置与解析候选时调用，不在热路径上。
 *
 * 注意它也接受别名（`US/Eastern`、`Etc/UTC`）。这是好事：它们是合法的 IANA 名。
 */
export function isValidTimeZone(name: unknown): name is string {
  if (typeof name !== "string" || name.trim() === "") return false;

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** 运行环境（服务器）的时区。 */
export function serverTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/**
 * 站点时区：设置里填了合法的就用它，否则回退到服务器时区。
 *
 * 留空是**一个合法的状态**（「跟随服务器」），不是配置缺失。非法值也走同一条路而不是
 * 抛错：库里可能存着旧版本写坏的字符串，而一个坏值不该让整站的时间显示全崩。
 *
 * ⚠ 不要用 `resolvedOptions().timeZone` 去**回写**这个值。它会把 `Asia/Kolkata`
 * 规范化成 `Asia/Calcutta`、把 `UTC` 变成 `UTC`（有的实现变成 `Etc/UTC`），于是站主
 * 填的东西会被悄悄换成另一个字符串。回写只发生在站主自己保存时。
 */
export function resolveTimeZone(configured: unknown): string {
  return isValidTimeZone(configured) ? configured.trim() : serverTimeZone();
}

/**
 * 下拉框里优先列出的常用时区。
 *
 * 一份短名单而不是全部四百多个：时区下拉是**选择**，不是浏览。填一个不在名单里的时区
 * 走「自定义」，那时输入框直接收下它 —— 所以这份名单短一点没有代价。
 */
export const COMMON_TIME_ZONES: readonly string[] = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Taipei",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Singapore",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Europe/Moscow",
  "Europe/Berlin",
  "Europe/Paris",
  "Europe/London",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Australia/Sydney",
  "Pacific/Auckland",
  "UTC",
];

/** `listTimeZones` 的结果缓存。`supportedValuesOf` 每次调用都要构造一遍 418 项的数组。 */
let zoneCache: string[] | null = null;

/**
 * 下拉框的候选集：常用时区 + `Intl` 报告的全部时区，去重排序。
 *
 * 只用于**呈现**。校验请用 `isValidTimeZone` —— 这份清单补上了常用项，但仍然不是
 * 白名单（例如它依赖运行环境的 ICU 版本）。
 */
export function listTimeZones(): string[] {
  if (zoneCache) return zoneCache;

  let reported: string[] = [];

  try {
    reported = Intl.supportedValuesOf("timeZone");
  } catch {
    // 旧运行环境没有这个方法。常用那份仍然可用，够下拉框用。
    reported = [];
  }

  const merged = new Set<string>(COMMON_TIME_ZONES);
  for (const zone of reported) merged.add(zone);

  zoneCache = [...merged].sort((a, b) => a.localeCompare(b, "en"));
  return zoneCache;
}

/* -------------------------------------------------------------------------- */
/* 解析                                                                        */
/* -------------------------------------------------------------------------- */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const WALL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * 这个年月日是不是真实存在的一天。
 *
 * `2026-02-30` 与 `2026-13-01` 都能通过正则，也都能被 `Date.UTC` 悄悄「修正」成
 * 另一天（3 月 2 日、次年 1 月）。一个被悄悄修正的日期比一个报错难查得多。
 */
function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const probe = new Date(Date.UTC(year, month - 1, day));

  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * `"YYYY-MM-DD"` → 站点时区**当日零点**。
 *
 * ⚠ 与 `new Date("2026-09-11")` 不同：那个按 ECMAScript 规定是 **UTC 零点**。两者
 * 在 +08:00 下差 8 小时，而有效期这类「某一天结束」的语义要的是**当地的**那一天。
 */
export function parseDateOnly(value: string, zone: string): Date | null {
  const match = DATE_ONLY.exec(value.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (!isRealCalendarDate(year, month, day)) return null;

  return zonedWallTimeToInstant({ year, month, day, hour: 0 }, zone);
}

/**
 * `"YYYY-MM-DDTHH:mm[:ss]"`（`<input type="datetime-local">` 的输出）→ 瞬时。
 *
 * 这个输入不带时区，所以必须**指定**一个时区来解释它 —— 那正是这个参数存在的理由。
 */
export function parseWallDateTime(value: string, zone: string): Date | null {
  const match = WALL_DATE_TIME.exec(value.trim());
  if (!match) return null;

  const parts: WallTimeParts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: match[6] ? Number(match[6]) : 0,
  };

  if (!isRealCalendarDate(parts.year, parts.month, parts.day)) return null;
  if (parts.hour! > 23 || parts.minute! > 59 || parts.second! > 59) return null;

  return zonedWallTimeToInstant(parts, zone);
}

/** 一个带时区的 ISO 串 → 瞬时。用于读回自己写出去的 `toISOString()`。 */
export function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string") return null;

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * 固定天数加法：`N × 24 小时`。
 *
 * 与「日历日加法」是两回事。日历日加法（`setDate(getDate() + 80)`）保持的是**钟点**
 * （今天 09:00 → 第 80 天的 09:00），代价是跨夏令时切换时实际经过的时长会差一小时。
 * 固定时长加法则保证「经过了整整 80 天」。
 *
 * 有效期用的是后者：「发布 80 天后过期」的自然语义是经过的时长，而且它与回填那条
 * SQL（`published_at + make_interval(days => 80)`）算出来的必须是同一个值。
 */
export function addFixedDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/* -------------------------------------------------------------------------- */
/* 格式化                                                                      */
/* -------------------------------------------------------------------------- */

/** 补零到两位。 */
function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * 小时的写法。
 *
 * ── 12 小时制**不带**上午/下午 ──────────────────────────────────────────
 * 这是明确的选择，不是漏了：14:04 写成 `2:04`，且没有任何标记区分它与凌晨那个
 * `2:04`。代价是同一个写法对应两个时刻，而收益是这一行更短、也不混进中文里显得
 * 突兀的英文缩略词。
 *
 * 需要精确到不产生歧义时，把 12 小时制关掉（设置里的「12 小时制」），或者打开
 * 「同时显示 UTC 时间」—— 那个附注里始终是 24 小时制。
 *
 * 午夜与正午都归到 `12`：`hour % 12` 对 0 和 12 都给 0，而钟面上写的是 12。
 */
function hourPart(hour: number, hour12: boolean): string {
  if (!hour12) return pad(hour);

  const display = hour % 12 === 0 ? 12 : hour % 12;

  return String(display);
}

function isValid(date: Date | null | undefined): date is Date {
  return Boolean(date) && !Number.isNaN(date!.getTime());
}

/**
 * `2026年9月11日`。
 *
 * 不补零：中文里「2026年09月11日」的零是多余的，而 `Intl` 的 zh-CN 输出也是不补的。
 * 数值化的那种写法见 `formatDateNumeric`。
 *
 * 日期**不附带** UTC —— `showUtc` 管的是时刻。给一个日期配一个 UTC 日期只是把同一天
 * 写两遍，而配一个 UTC 时刻则会让人误以为这个日期有精度到分钟的含义。
 */
export function formatDate(date: Date, ctx: TimeContext): string {
  const at = instantToZonedParts(date, ctx.zone);
  return `${at.year}年${at.month}月${at.day}日`;
}

const WEEKDAY_NAMES = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
] as const;

/** `星期三`。用固定表而不是 ICU 周名，避免不同运行环境输出的字面量差异。 */
export function formatWeekday(date: Date, ctx: TimeContext): string {
  const at = instantToZonedParts(date, ctx.zone);
  const weekday = new Date(
    Date.UTC(at.year, at.month - 1, at.day),
  ).getUTCDay();
  return WEEKDAY_NAMES[weekday] ?? "星期日";
}

type GreetingRange = { from: number; to: number; label: string };

const WINTER_GREETINGS: readonly GreetingRange[] = [
  { from: 17 * 60, to: 3 * 60, label: "晚上好" },
  { from: 3 * 60, to: 7 * 60 + 30, label: "晨安" },
  { from: 7 * 60 + 30, to: 11 * 60 + 20, label: "上午好" },
  { from: 11 * 60 + 20, to: 14 * 60, label: "午安" },
  { from: 14 * 60, to: 17 * 60, label: "下午好" },
];

const SUMMER_GREETINGS: readonly GreetingRange[] = [
  { from: 18 * 60 + 30, to: 2 * 60 + 30, label: "晚上好" },
  { from: 2 * 60 + 30, to: 6 * 60 + 30, label: "晨安" },
  { from: 6 * 60 + 30, to: 11 * 60, label: "上午好" },
  { from: 11 * 60, to: 14 * 60, label: "午安" },
  { from: 14 * 60, to: 18 * 60 + 30, label: "下午好" },
];

/**
 * 按站主给定的时段返回问候语。
 *
 * 冬季为 10 月 10 日至次年 4 月 1 日，其余日期按夏季；时段左闭右开，
 * 跨午夜的两段用「大于等于起点或小于终点」覆盖。
 */
export function dayGreeting(date: Date, ctx: TimeContext): string {
  const at = instantToZonedParts(date, ctx.zone);
  const minuteOfDay = at.hour * 60 + at.minute;
  const monthDay = at.month * 100 + at.day;
  const winter = monthDay >= 1010 || monthDay <= 401;
  const ranges = winter ? WINTER_GREETINGS : SUMMER_GREETINGS;

  for (const range of ranges) {
    if (range.from <= range.to) {
      if (minuteOfDay >= range.from && minuteOfDay < range.to) {
        return range.label;
      }
      continue;
    }

    if (minuteOfDay >= range.from || minuteOfDay < range.to) {
      return range.label;
    }
  }

  return "晚上好";
}

/** `2026-09-11`。给需要等宽对齐或便于排序的地方用。 */
export function formatDateNumeric(date: Date, ctx: TimeContext): string {
  const at = instantToZonedParts(date, ctx.zone);
  return `${at.year}-${pad(at.month)}-${pad(at.day)}`;
}

/** `14:04` / `下午 2:04`；`withSeconds` 时到秒。 */
export function formatTime(
  date: Date,
  ctx: TimeContext,
  withSeconds = false,
): string {
  const at = instantToZonedParts(date, ctx.zone);
  const seconds = withSeconds ? `:${pad(at.second)}` : "";

  return `${hourPart(at.hour, ctx.hour12)}:${pad(at.minute)}${seconds}`;
}

/**
 * `2026年9月11日 14:04`。
 *
 * `showUtc` 打开时在末尾附上对应的 UTC 时刻 —— 这是「在前台同时显示 UTC 时间」那个
 * 开关唯一的作用点，所以它必须**无处不在**地生效：一个有时附、有时不附的开关，用的人
 * 得记住哪些地方附了。
 */
export function formatDateTime(
  date: Date,
  ctx: TimeContext,
  options: { seconds?: boolean } = {},
): string {
  const base = `${formatDate(date, ctx)} ${formatTime(date, ctx, options.seconds)}`;

  if (!ctx.showUtc) return base;

  return `${base}（UTC ${formatUtcDateTime(date, options)}）`;
}

/** 只输出 UTC 的那一半，供 `formatDateTime` 拼接。 */
export function formatUtcDateTime(
  date: Date,
  options: { seconds?: boolean } = {},
): string {
  const at = instantToZonedParts(date, "UTC");
  const seconds = options.seconds ? `:${pad(at.second)}` : "";

  return `${at.year}-${pad(at.month)}-${pad(at.day)} ${pad(at.hour)}:${pad(at.minute)}${seconds}`;
}

/**
 * 一个**日历日期**（`"2026-09-11"`）的展示。
 *
 * 这类值不是时刻，没有时区可言 —— 它说的就是「那一天」。绝不能拿它去构造 `Date`
 * 再做时区换算：在 UTC-5 的读者那里，`2026-09-11T00:00:00Z` 会显示成 9 月 10 日，
 * 于是同一份更新日志在两个半球显示两个日期。
 */
export function formatCalendarDate(value: string): string {
  const match = DATE_ONLY.exec(value.trim());
  if (!match) return value;

  return `${Number(match[1])}年${Number(match[2])}月${Number(match[3])}日`;
}

/* -------------------------------------------------------------------------- */
/* 自然时间                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 过去某时刻的通俗说法：`刚刚` / `12 分钟前` / `3 小时前` / `5 天前` / `2 个月前`。
 *
 * 手写而不用 `Intl.RelativeTimeFormat`：后者的措辞与单位形态随 ICU 版本和 locale
 * 数据变化，而服务端与浏览器未必是同一份数据 —— 那正是 hydration mismatch 的来源。
 * 手写的六个分支还更好读。
 *
 * 不设「多少天以上就回退到日期」的判断 —— 那是**策略**，由 `formatPostDate` 决定。
 * 这个函数只负责把一段差值说成人话。
 */
export function formatRelativeTime(date: Date, now: Date = new Date()): string {
  const diff = now.getTime() - date.getTime();

  // 未来时间交给 `formatTimeUntil`。这里给一个不偏向任何一方的说法。
  if (diff < 0) return formatTimeUntil(date, now);

  if (diff < 45_000) return "刚刚";
  if (diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)} 分钟前`;
  if (diff < DAY_MS) return `${Math.floor(diff / HOUR_MS)} 小时前`;

  const days = Math.floor(diff / DAY_MS);
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前`;

  return `${Math.floor(days / 365)} 年前`;
}

/** 未来某时刻的通俗说法：`还有 3 天` / `还有 2 小时`。 */
export function formatTimeUntil(date: Date, now: Date = new Date()): string {
  const diff = date.getTime() - now.getTime();

  if (diff <= 0) return formatRelativeTime(date, now);

  if (diff < MINUTE_MS) return "不到 1 分钟";
  if (diff < HOUR_MS) return `还有 ${Math.floor(diff / MINUTE_MS)} 分钟`;
  if (diff < DAY_MS) return `还有 ${Math.floor(diff / HOUR_MS)} 小时`;

  const days = Math.floor(diff / DAY_MS);
  if (days < 30) return `还有 ${days} 天`;

  return `还有 ${Math.floor(days / 30)} 个月`;
}

/**
 * 文章列表里的发布日期。
 *
 * 只有**发布不足 `RELATIVE_DATE_DAYS` 天**才说「3 天前」—— 再往前，读者要的是确切
 * 年月日：「187 天前」既没信息量，还得自己去算。这不是一个可以两边讨好的取舍，
 * 所以阈值是一个明确的常量而不是「大概几天」。
 *
 * 开关关着时一律给日期，不做任何相对表达。
 */
export function formatPostDate(
  date: Date,
  ctx: TimeContext,
  now: Date = new Date(),
): string {
  if (!ctx.relativeDates) return formatDate(date, ctx);

  const age = now.getTime() - date.getTime();
  const within = age >= 0 && age < RELATIVE_DATE_DAYS * DAY_MS;

  return within ? formatRelativeTime(date, now) : formatDate(date, ctx);
}

/**
 * 文章列表里的发布日期加星期：`3 天前 星期三` / `2026年9月11日 星期五`。
 *
 * 两个函数各自负责一件事，此处只负责拼接 —— 分开调用两次的地方会各自决定
 * 要不要留空格、谁在前，而两处一旦不同，同一页上就会出现两种写法。
 */
export function formatPostDateWithWeekday(
  date: Date,
  ctx: TimeContext,
  now: Date = new Date(),
): string {
  return `${formatPostDate(date, ctx, now)} ${formatWeekday(date, ctx)}`;
}

/** 这篇文章该不该带「新」徽标。未来时间不算新。 */
export function isNewPost(
  date: Date,
  now: Date = new Date(),
  days: number = NEW_BADGE_DAYS,
): boolean {
  const age = now.getTime() - date.getTime();

  return age >= 0 && age < days * DAY_MS;
}

/* -------------------------------------------------------------------------- */
/* 输入框                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * `Date` → `<input type="date">` 的值（`YYYY-MM-DD`），按站点时区取。
 *
 * ⚠ 不能用 `date.toISOString().slice(0, 10)` —— 那是 **UTC** 的那一天。在 +08:00 下，
 * 当地 9 月 11 日早上 8 点之前的时刻，`toISOString()` 给的还是 9 月 10 日，于是输入框
 * 显示的是前一天；存回去之后又往前挪一天，来回几次日期就漂走了。
 */
export function toDateInputValue(date: Date, ctx: TimeContext): string {
  const at = instantToZonedParts(date, ctx.zone);
  return `${at.year}-${pad(at.month)}-${pad(at.day)}`;
}

/** `Date` → `<input type="datetime-local">` 的值（`YYYY-MM-DDTHH:mm`）。 */
export function toDateTimeInputValue(date: Date, ctx: TimeContext): string {
  const at = instantToZonedParts(date, ctx.zone);
  return `${toDateInputValue(date, ctx)}T${pad(at.hour)}:${pad(at.minute)}`;
}

/* -------------------------------------------------------------------------- */
/* 时长                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 时长 → `2.5` / `2`（小时）。
 *
 * 整点不写小数点，非整点保留一位。一位足够：这个数是给人判断「要等多久」的，
 * 精确到分钟没有意义。
 */
export function formatDurationHours(durationMs: number): string {
  const hours = durationMs / HOUR_MS;

  return Number.isInteger(hours) ? String(hours) : hours.toFixed(1);
}

/** 供 `formatDate` 这类函数在拿不到有效日期时使用的占位。 */
export const UNKNOWN_TIME = "未知";

/** `formatDate` 的空值安全版本。 */
export function formatDateSafe(date: Date | null | undefined, ctx: TimeContext) {
  return isValid(date) ? formatDate(date, ctx) : UNKNOWN_TIME;
}

/** `formatDateTime` 的空值安全版本。 */
export function formatDateTimeSafe(
  date: Date | null | undefined,
  ctx: TimeContext,
  options: { seconds?: boolean } = {},
) {
  return isValid(date) ? formatDateTime(date, ctx, options) : UNKNOWN_TIME;
}
