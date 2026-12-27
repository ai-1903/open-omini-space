import "server-only";

import type { SystemLog } from "@/lib/db/schema";

import { LOG_CHANNELS, type LogChannel, type LogLevel } from "./levels";
import { listLogsForExport } from "./read";

/**
 * 日志导出：把一批日志做成一个可以带走的文件。
 *
 * 为什么做成模块，而不是写在下载路由里
 * 导出有两个消费方：后台页面上的下载按钮，以及内测的反馈系统（投稿时把某一份导出
 * 一起带走）。两者的取数、信封形状、文件名规则必须逐字相同 —— 分成两份写的话，
 * 反馈系统收到的包与人工下载的包迟早长得不一样，而差异没人会发现。
 */

/**
 * 信封的格式标识。一个固定的字符串，用来认出该包是日志导出而不是别的东西。
 *
 * 不用 `"icerya-space"` 之类泛泛的名字：站点的导出物将来会有好几种（内容、媒体、
 * 用户），而认错一种的后果是拿日志去喂一个期望内容包的解析器。
 */
export const LOG_EXPORT_FORMAT = "icerya-space.logs";

/**
 * 信封的版本号。不能省。
 *
 * 反馈系统是随内测分发出去的，也就是旧版本会长期存在于别人的机器上。缺少版本
 * 号时，改动字段名之后，对面只能靠键在不在去猜，而猜错的失败是静默的。
 * 改信封形状时把此数加一，读的一端就能按版本分支。
 *
 * 版本 2（2026-09-20）：`filter.channel` 从单个取值放宽成「单个或一组」，另加
 * `from` / `to` 两个日期边界。内测的 System Sysdiagnose 包要把系统与操作合成一份，
 * 按天切分，而版本 1 的信封既说不出「两个通道」也说不出「哪一天」。
 */
export const LOG_EXPORT_VERSION = 2;

export type LogExportQuery = {
  /** 单个或一组。不传表示全部通道。 */
  channel?: LogChannel | readonly LogChannel[];
  /** 不传表示不按级别筛。 */
  level?: LogLevel;
  /** 起点，含。 */
  from?: Date;
  /** 终点，不含。左闭右开的理由见 read.ts 的 conditionsFor。 */
  to?: Date;
};

export type LogExportPayload = {
  format: string;
  version: number;
  exportedAt: string;
  /** 该包按什么筛出来的。事后翻出文件时，最先要问的就是此项。 */
  filter: {
    /** 一组通道，或 "all"。版本 2 起是数组，版本 1 里是单个取值。 */
    channel: readonly LogChannel[] | "all";
    level: LogLevel | "all";
    /** ISO 时刻，或 null 表示该侧不设边界。 */
    from: string | null;
    to: string | null;
  };
  count: number;
  logs: SystemLog[];
};

/**
 * 按条件取一批日志并包成信封。
 *
 * 取的是全部匹配行，不分页 —— 量由保留策略限住（每通道一万条），不是由表的历史
 * 长度限住。界面翻页另有一条路，其 `limit` 有上限，两者用途不同，不要互相顶替。
 */
export async function buildLogExport(
  query: LogExportQuery = {},
): Promise<LogExportPayload> {
  const logs = await listLogsForExport(query);

  return {
    format: LOG_EXPORT_FORMAT,
    version: LOG_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    filter: {
      channel:
        query.channel === undefined
          ? "all"
          : Array.isArray(query.channel)
            ? [...query.channel]
            : [query.channel],
      level: query.level ?? "all",
      from: query.from?.toISOString() ?? null,
      to: query.to?.toISOString() ?? null,
    },
    count: logs.length,
    logs,
  };
}

/** 信封变文本。缩进两个空格：导出的包是给人翻的，一行 JSON 没法读。 */
export function serializeLogExport(payload: LogExportPayload): string {
  return JSON.stringify(payload, null, 2);
}

/**
 * 文件名。
 *
 * 带筛选与时刻：一个人可能下载好几份包（今天的系统日志、昨天的操作日志），而浏览器
 * 把包全丢进同一个「下载」目录 —— 名字一样的话，第二份会变成 `xxx (1).json`，
 * 再过几天就分不清哪份是哪份。
 *
 * 时刻精确到秒，因为暂存用同一个名字落盘：只精确到分的话，同一分钟里的两次
 * 暂存会静默覆盖前一份，而两处都看不出发生过什么。
 *
 * 时刻取的是 UTC。文件名里的日期因此在东八区的傍晚会显得早一天，刻意不换算的理由是：
 * 换算要引入时区来源，而文件名只是一个标识，不是给人对时间用的。
 */
export function logExportFilename(
  query: LogExportQuery = {},
  at: Date = new Date(),
): string {
  const stamp = at.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const parts = [
    "logs",
    channelSlug(query.channel),
    query.level ?? "all",
    stamp,
  ];

  return `${parts.join("-")}.json`;
}

/**
 * 一组通道在文件名与数据库列里长什么样。
 *
 * 取值的唯一真源是 `levels.ts` 的 `LOG_CHANNELS`，所以顺序照该份来：传进来的
 * 数组顺序不同不该产生两个不同的名字，否则同一个筛选条件会得到两份对不上的记录。
 *
 * 用 `+` 连接而不是逗号：文件名里逗号不出问题，但库里该列是普通 text、将来可能
 * 被人拿去 grep，而 `+` 不会与任何通道名混淆。
 */
export function channelSlug(
  channel: LogChannel | readonly LogChannel[] | undefined,
): string {
  if (channel === undefined) return "all";

  const wanted = Array.isArray(channel) ? channel : [channel];
  const ordered = LOG_CHANNELS.filter((c) => wanted.includes(c));

  return ordered.length > 0 ? ordered.join("+") : "all";
}
