import "server-only";

import { db } from "@/lib/db";
import { systemLogs } from "@/lib/db/schema";

import type { LogChannel, LogLevel } from "./levels";

/**
 * 写一条系统日志或操作日志。
 *
 * 两个入口分开，而不是让调用方传 `channel`：通道由调用点决定，不该由调用方在参数里
 * 声明。系统日志的操作者恒为 NULL，操作日志的操作者恒为某个管理员 —— 两条都是
 * 位置决定的，写成参数就等于给了一个可以传错的位置。
 */

export type WriteLogInput = {
  level: LogLevel;
  /**
   * 稳定标识，例如 `scheduler.taskFailed`。筛选与聚合认该列。
   *
   * 与 `message` 的分工：标识是给机器与将来做统计用的，改标识等于改一个新事件；
   * 文案是给人读的，随时可以改得更清楚。
   */
  event: string;
  /** 一行摘要。多行内容放 `detail`。 */
  message: string;
  /** 结构化详情。只放标识符与计数，不放邮箱、口令、令牌原文 —— 见下面的警告。 */
  detail?: Record<string, unknown>;
};

/**
 * 写入失败时不抛错，只打一条告警。
 *
 * 与 `security-events.ts` 的 `recordEvent` 是同一条判断：把日志写不进去变成抛出，
 * 等于给了一条旁白否决一次业务操作的权力。最典型的场面是数据库连接抖动 ——
 * 此时业务本身也快不行了，再让写日志失败，等于把一次可恢复的抖动放大成一次失败。
 *
 * 返回值是给探针用的：能断言「确实没落库」，而不是只能读控制台。
 */
async function writeLog(
  channel: LogChannel,
  actorId: string | null,
  input: WriteLogInput,
): Promise<boolean> {
  try {
    await db.insert(systemLogs).values({
      channel,
      level: input.level,
      event: input.event,
      message: input.message,
      actorId,
      detail: input.detail ?? {},
    });

    return true;
  } catch (error) {
    console.warn(`[logs] 写入 ${channel} 日志失败，已忽略：`, error);
    return false;
  }
}

/**
 * 站点运行时的事。调度任务失败、启动期校验失败、外部依赖不可用，走此入口。
 *
 * 警告：`detail` 会被导出成文件交给内测的反馈流程。写进去的值等于出了站 ——
 * 只放标识符、计数、错误名，不放请求体、邮箱、令牌。
 */
export function logSystem(input: WriteLogInput): Promise<boolean> {
  return writeLog("system", null, input);
}

/**
 * 管理员的写操作。
 *
 * `actorId` 是必填的：一条查不到操作者的操作日志，在「谁改的」上面等于没记。
 * 调用点都在已经拿到当前用户之后（`requireUser()` 一类），参数总是拿得到。
 *
 * 与 `recordEvent` 并存，不是替代：同一件管理员操作会同时落进
 * `security_events` 与本表。两边问的不是同一个问题 —— 安全审计问「谁动了账号
 * 安全」，操作日志问「后台做过什么」。摘掉任何一边，都会让其中一个问题失去数据。
 */
export function logOperation(
  actorId: string,
  input: WriteLogInput,
): Promise<boolean> {
  return writeLog("operation", actorId, input);
}

/**
 * 访客浏览器里发生的事。脚本报错、资源加载失败、未被处理的异常走此入口。
 *
 * 与另两个通道最要紧的差别是来源：另两个由本站代码调用，一条就是一条；本档
 * 来自别人的浏览器，谁都能往里灌。所以单有一个函数不够，入队的一道守在
 * app/api/logs/ui/route.ts，由校验、限流与防刷把关。本函数假定调用方已经把过关。
 *
 * detail 与另两个通道同一条禁忌：该字段会随日志导出成文件交给内测的反馈流程，写进去的
 * 值等于出了站。不放页面地址里的查询串、不放用户输入、不放任何标识符。
 */
export function logUi(input: WriteLogInput): Promise<boolean> {
  /*
    操作者恒为 null：本档并无「谁」，只有「哪个页面」。刻意如此，记下是谁的浏览器
    出了错，等于把一份诊断数据变成一份用户追踪数据，而该行要随反馈包发给别人。
  */
  return writeLog("ui", null, input);
}
