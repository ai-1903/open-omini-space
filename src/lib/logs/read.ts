import "server-only";

import { and, count, desc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { systemLogs, type SystemLog } from "@/lib/db/schema";

import type { LogChannel, LogLevel } from "./levels";

/** 每页条数。与行为日志页取同一个数，两处翻页的手感才一致。 */
export const LOG_PAGE_SIZE = 50;

/**
 * 单次查询的条数上限。
 *
 * 页大小来自查询参数，没有上限的 limit 就是一次拒绝服务 —— 与
 * `security-events.ts` 的 `MAX_LOG_LIMIT` 是同一条判断。
 */
const MAX_LOG_PAGE_SIZE = 200;

export type LogListFilter = {
  channel: LogChannel;
  /** 不传表示不按级别筛。 */
  level?: LogLevel;
  page?: number;
  pageSize?: number;
};

export type LogListPage = {
  items: SystemLog[];
  /** 同一个过滤器下一共有多少条。页码栏要用。 */
  total: number;
};

/**
 * 过滤器到 where 条件。
 *
 * 列表查询与计数查询共用此处，不要各写一份：两者的 where 必须逐字一致，
 * 否则会出现「第二页是空的」或者「页码比实际多一页」，而症状看起来像查询写错了。
 * 判断与 `security-events.ts` 里的 `logConditions()` 是同一个。
 */
function conditionsFor(filter: {
  /*
    channel 允许传一个数组。界面翻页路线只传单个，而导出要能一包取两个通道
    （System Sysdiagnose 把系统与操作合在一起），所以本函数收数组。
  */
  channel?: LogChannel | readonly LogChannel[];
  level?: LogLevel;
  from?: Date;
  to?: Date;
}): SQL[] {
  const conditions: SQL[] = [];

  /*
    先归一成数组再判断，而不是就地写 Array.isArray(filter.channel) 三元。

    后者编译不过，而且理由值得记一句：`Array.isArray` 把 `readonly T[]` 宽化成
    `any[]` 之后不窄化联合类型，于是假分支里 filter.channel 仍然是整个联合，
    `eq()` 收到一个可能是数组的值。所以先收成数组，下面按长度分支。
  */
  const channels =
    filter.channel === undefined
      ? undefined
      : typeof filter.channel === "string"
        ? [filter.channel]
        : [...filter.channel];

  if (channels !== undefined && channels.length > 0) {
    conditions.push(
      channels.length === 1
        ? eq(systemLogs.channel, channels[0]!)
        : inArray(systemLogs.channel, channels),
    );
  }

  if (filter.level !== undefined) {
    conditions.push(eq(systemLogs.level, filter.level));
  }

  /*
    日期范围左闭右开：`from` 含、`to` 不含。

    按天打包时两端都含会让相邻两天在同一条记录上重叠：一个落在午夜整点的事件会同时
    进两份包。左闭右开与「第 N 天的区间是 [N 零点, N+1 零点)」是同一条，与时间轴
    本身的切法一致。
  */
  if (filter.from !== undefined) {
    conditions.push(gte(systemLogs.occurredAt, filter.from));
  }

  if (filter.to !== undefined) {
    conditions.push(lt(systemLogs.occurredAt, filter.to));
  }

  return conditions;
}

function whereOf(conditions: SQL[]): SQL | undefined {
  return conditions.length > 0 ? and(...conditions) : undefined;
}

/**
 * 取一页日志，按时间倒序。
 *
 * 排序带 `id` 作次键：同一秒里落进来的几条日志时间戳完全相同，只按时间排序时
 * 相对顺序由数据库决定，翻页会出现「第 2 页重复了第 1 页的最后一条」。
 */
export async function listLogs(filter: LogListFilter): Promise<LogListPage> {
  const conditions = conditionsFor(filter);
  const pageSize = Math.min(
    Math.max(filter.pageSize ?? LOG_PAGE_SIZE, 1),
    MAX_LOG_PAGE_SIZE,
  );
  const page = Math.max(filter.page ?? 1, 1);

  const [items, counted] = await Promise.all([
    db
      .select()
      .from(systemLogs)
      .where(whereOf(conditions))
      .orderBy(desc(systemLogs.occurredAt), desc(systemLogs.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(systemLogs).where(whereOf(conditions)),
  ]);

  return { items, total: counted[0]?.total ?? 0 };
}

export type LogExportFilter = {
  /**
   * 单个或一组。不传表示全部通道。
   *
   * 本字段先前只收单个，2026-09-20 放宽成也收数组：内测的 System Sysdiagnose 包
   * 按管理员定的形状要把系统与操作合成一份，而用两次查询再拼会丢掉全局的时间顺序。
   * 放宽形状属于改接口，`LOG_EXPORT_VERSION` 因此从 1 加到 2。
   */
  channel?: LogChannel | readonly LogChannel[];
  level?: LogLevel;
  /** 起点，含。 */
  from?: Date;
  /** 终点，不含。左闭右开的理由见 conditionsFor。 */
  to?: Date;
};

/**
 * 导出用：返回全部匹配行，不分页、不受 `MAX_LOG_PAGE_SIZE` 限制。
 *
 * 与 `listLogs` 是两条路，不能互相顶替：后者服务于界面翻页，limit 因而有上限 ——
 * 一个能被查询参数推到无限大的 limit 就是一次拒绝服务。而导出要的就是全部，
 * 量由保留策略限住（每通道一万条），不是由表的历史长度限住。
 *
 * 顺序与分页版一致，导出的第 N 行与界面上第 N 行因而是同一条。
 */
export async function listLogsForExport(
  filter: LogExportFilter = {},
): Promise<SystemLog[]> {
  const conditions = conditionsFor(filter);

  return db
    .select()
    .from(systemLogs)
    .where(whereOf(conditions))
    .orderBy(desc(systemLogs.occurredAt), desc(systemLogs.id));
}
