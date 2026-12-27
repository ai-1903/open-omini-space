import "server-only";

import { desc, eq, inArray, lt } from "drizzle-orm";

import { db } from "@/lib/db";
import { systemLogs } from "@/lib/db/schema";

import { LOG_CHANNELS, type LogChannel } from "./levels";

/**
 * 系统日志与操作日志的保留策略。
 *
 * 两条同时生效，先到先得：每个通道最多留 `LOG_MAX_PER_CHANNEL` 条，以及最多留
 * `LOG_MAX_AGE_DAYS` 天。
 *
 * 两个取值的由来
 * 一天有 1440 分钟，一万条等于每分钟近七条。正常运行一天，系统日志几十条、操作日志
 * 几到几十条 —— 一万条容得下连续多天的正常量，也容得下一次几百条的故障风暴。真出现
 * 一天灌满一万条的场面，日志本身已经不是要处理的问题了。
 *
 * 单条约 400 到 800 字节（一行摘要加一个小的 jsonb），一万条乘两个通道约 8 到 16 MB。
 * 翻一倍也不痛，但没有必要。
 *
 * 只有条数上限是不够的：一个安静的站点会把半年前的日志一直留着。所以另有一条时间线。
 */

/**
 * 每个通道的条数上限。
 *
 * `ui` 比另两个低得多，理由不是省地方，而是两类来源不是一个量级：系统与操作日志由
 * 服务端产生，安静的站点一天几十条；前台日志由访客的浏览器产生，一个出问题的页面
 * 几秒钟能刷出几百条。一万条放在前台日志上可能只覆盖几个小时，而「按天打包的 UI
 * Sysdiagnose」于是会变成「最近几小时的 UI 日志」：名字与内容对不上，读的人会以为
 * 名字与内容对不上，读者也无从知道原本有多少。
 *
 * 三千条覆盖的是「出问题前后发生了什么」，而诊断关心的正是该窗口。
 *
 * 取值是每通道一个的映射，不是单一数字。换成数字就把前台日志的上限抬回与另两个一样，
 * 而避免该结果正是本映射存在的理由。
 */
export const LOG_MAX_PER_CHANNEL: Record<LogChannel, number> = {
  system: 10_000,
  operation: 10_000,
  ui: 3_000,
};

/** 最长保留天数。 */
export const LOG_MAX_AGE_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * 删掉超出保留策略的日志行，返回删了几条。
 *
 * 两步各自成一条 SQL，都不把行拉回 Node 再删：
 *
 *   一、条数上限。每个通道挑出第 N 条之后的行，一次删掉。拉回内存的话，一次清理要
 *       传一万行过来 —— 而数据量正是该步要处理掉的东西。
 *   二、时间上限。按 `occurred_at` 一刀切。
 *
 * 两步的顺序无所谓：两者删的是不同的行，而任何一行只要越过了任意一条线就该走。
 *
 * 幂等，随时可以重复调用 —— 调度器每五分钟跑一轮，多数轮次什么都不删。
 */
export async function pruneLogs(now: Date = new Date()): Promise<number> {
  let removed = 0;

  for (const channel of LOG_CHANNELS) {
    /*
      第 N 条之后的行：按时间倒序排，跳过前 N 条，剩下的一次删掉。

      排序带 `id` 作次键，与读取端一致 —— 同一秒落进来的几条时间戳完全相同，
      只按时间排序时哪些留下由数据库决定，于是同一条日志可能在两次运行里一次活下来、
      一次被删掉。
    */
    const overflow = db
      .select({ id: systemLogs.id })
      .from(systemLogs)
      .where(eq(systemLogs.channel, channel))
      .orderBy(desc(systemLogs.occurredAt), desc(systemLogs.id))
      .offset(LOG_MAX_PER_CHANNEL[channel]);

    const dropped = await db
      .delete(systemLogs)
      .where(inArray(systemLogs.id, overflow))
      .returning({ id: systemLogs.id });

    removed += dropped.length;
  }

  const cutoff = new Date(now.getTime() - LOG_MAX_AGE_DAYS * MS_PER_DAY);

  const aged = await db
    .delete(systemLogs)
    .where(lt(systemLogs.occurredAt, cutoff))
    .returning({ id: systemLogs.id });

  return removed + aged.length;
}
