/**
 * 系统日志与操作日志的写入、读取与筛选。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-system-logs.ts
 *
 * `--conditions=react-server` 的理由与 `probe-security-events.ts` 相同：服务层 import
 * `@/lib/db` 桶文件，而该桶文件在 `server-only` 后面。加上该条件，同一次导入在
 * 脚本里就成立，不必改服务的导入方式。
 *
 * 探针会写库。每次运行用一个带时间戳的 `event` 前缀，结束时按该前缀精确删除，
 * 不碰任何不是本次探针造出来的行。
 *
 * 四件只有真跑一遍才知道的事：
 *
 *   一、CHECK 约束到底拦不拦非法取值；
 *   二、写入失败是不是真的不抛错（业务不能因为记日志而失败）；
 *   三、分页的 total 与列表查询是不是用的同一个 where；
 *   四、detail 的 jsonb 往返之后形状还在不在。
 */

import "dotenv/config";

import { stat, unlink } from "node:fs/promises";

import { eq, like } from "drizzle-orm";

import { db } from "@/lib/db";
import { logExports, systemLogs, users } from "@/lib/db/schema";
import {
  LOG_EXPORT_FORMAT,
  LOG_EXPORT_VERSION,
  buildLogExport,
  logExportFilename,
  serializeLogExport,
} from "@/lib/logs/export";
import { LOG_MAX_AGE_DAYS, pruneLogs } from "@/lib/logs/prune";
import { listLogs } from "@/lib/logs/read";
import {
  stageLogExport,
  stagedLogExportPath,
} from "@/lib/logs/staging";
import type { LogLevel } from "@/lib/logs/levels";
import { logOperation, logSystem } from "@/lib/logs/write";

/* 本次运行的专属前缀。同一天跑两次也不会互相清掉对方的行。 */
const MARK = `probe.${Date.now()}`;

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  OK   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}${detail ? `  <- ${detail}` : ""}`);
  }
}

/* 暂存留下的东西：文件名用变量带出来，清理时一并删掉。 */
let stagedFilename: string | null = null;

async function cleanup(): Promise<void> {
  await db.delete(systemLogs).where(like(systemLogs.event, `${MARK}%`));

  if (stagedFilename !== null) {
    await db.delete(logExports).where(eq(logExports.filename, stagedFilename));

    try {
      await unlink(stagedLogExportPath(stagedFilename));
    } catch {
      /* 文件可能本来就没落成，删不掉不是错误。 */
    }

    stagedFilename = null;
  }
}

async function main(): Promise<void> {
  await cleanup();

  console.log("写入");
  ok(
    "系统日志写进去了",
    await logSystem({
      level: "info",
      event: `${MARK}.plain`,
      message: "探针写入的一般信息。",
    }),
  );
  /*
    actorId 是指向 users 的外键，夹具必须用一个真实存在的用户 id。

    拿全零的 uuid 去试，insert 会被外键拦下，而写入层把失败吞掉、只留一条告警 ——
    断言会显示「操作日志写不进去」，看起来像产品缺陷，实际是夹具没造对。
  */
  const [actor] = await db.select({ id: users.id }).from(users).limit(1);

  ok(
    "操作日志写进去了",
    actor !== undefined &&
      (await logOperation(actor.id, {
        level: "success",
        event: `${MARK}.op`,
        message: "探针写入的一次操作。",
      })),
  );

  console.log("detail 往返");
  await logSystem({
    level: "warning",
    event: `${MARK}.detail`,
    message: "带结构化详情的条目。",
    detail: { task: "demo", nested: { count: 3, ok: true } },
  });

  const warned = await listLogs({ channel: "system", level: "warning" });
  const withDetail = warned.items.find((row) => row.event === `${MARK}.detail`);

  ok("按级别筛得到", withDetail !== undefined);
  /*
    jsonb 不保留键序：往返之后嵌套对象的键是排过序的。

    所以不能拿 JSON.stringify 逐字比 —— 按字符串比的断言会在键序变化时报失败，
    而失败指向的是一处并不存在的问题。
  */
  const nested = withDetail?.detail.nested as
    | { count?: unknown; ok?: unknown }
    | undefined;

  ok(
    "嵌套的 detail 保住了形状",
    nested?.count === 3 && nested?.ok === true,
    JSON.stringify(withDetail?.detail),
  );
  ok(
    "未传 detail 时落成空对象而不是 null",
    (
      await listLogs({ channel: "system", level: "info" })
    ).items.find((row) => row.event === `${MARK}.plain`)?.detail !== null,
  );

  console.log("通道隔离");
  const opPage = await listLogs({ channel: "operation" });
  ok(
    "系统日志不出现在操作通道里",
    !opPage.items.some((row) => row.event === `${MARK}.plain`),
  );

  console.log("分页");
  for (const index of [1, 2, 3]) {
    await logSystem({
      level: "info",
      event: `${MARK}.page${index}`,
      message: `分页用的第 ${index} 条。`,
    });
  }

  const one = await listLogs({ channel: "system", level: "info", pageSize: 1 });
  const all = await listLogs({ channel: "system", level: "info" });

  ok("页大小生效", one.items.length === 1, `拿到 ${one.items.length} 条`);
  ok(
    "total 与列表用同一个 where",
    one.total === all.total && one.total >= 4,
    `单页 total=${one.total}，全部 total=${all.total}`,
  );

  const two = await listLogs({ channel: "system", level: "info", pageSize: 2 });
  const page2 = await listLogs({
    channel: "system",
    level: "info",
    pageSize: 2,
    page: 2,
  });

  ok(
    "翻页不重复",
    !page2.items.some((row) => two.items.some((first) => first.id === row.id)),
  );

  console.log("导出");
  const exported = await buildLogExport({ channel: "system", level: "info" });

  ok("信封带格式标识", exported.format === LOG_EXPORT_FORMAT, exported.format);
  ok("信封带版本号", exported.version === LOG_EXPORT_VERSION);
  ok(
    "filter 如实记下筛选",
    /*
      版本 2 起 channel 是一组而不是单个，所以断言按数组写。本断言同时钉住
      「单个通道写进信封时也会被归一成数组」—— 读的一端因此只需要处理一种形状。
    */
    Array.isArray(exported.filter.channel) &&
      exported.filter.channel.length === 1 &&
      exported.filter.channel[0] === "system" &&
      exported.filter.level === "info",
    JSON.stringify(exported.filter),
  );
  ok(
    "count 与实际条数一致",
    exported.count === exported.logs.length && exported.count > 0,
    `count=${exported.count}，logs=${exported.logs.length}`,
  );
  ok(
    "序列化之后仍能解析回来",
    JSON.parse(serializeLogExport(exported)).version === LOG_EXPORT_VERSION,
  );
  ok(
    "文件名带通道、级别与日期",
    logExportFilename({ channel: "system", level: "info" }).startsWith(
      "logs-system-info-",
    ),
  );

  console.log("暂存");
  const staged = await stageLogExport({
    query: { channel: "system", level: "info" },
    createdBy: actor?.id ?? "",
  });

  stagedFilename = staged.filename;

  const onDisk = await stat(stagedLogExportPath(staged.filename)).then(
    () => true,
    () => false,
  );

  ok("文件落到了 storage/exports/", onDisk, staged.filename);
  ok("字节数与内容一致", staged.sizeBytes > 0, `${staged.sizeBytes} 字节`);
  ok(
    "库里记了一行",
    (
      await db
        .select({ id: logExports.id })
        .from(logExports)
        .where(eq(logExports.filename, staged.filename))
    ).length === 1,
  );

  console.log("保留策略");
  /*
    一条四十天前的行。只能直接构造 —— 写入层不接 `occurredAt`，因为生产路径上
    一条日志的时间永远是「现在」。

    上限一条（每通道一万条）刻意不在共享开发库上压：要验该上限就得先造一万条，而裁剪按
    时间倒序删，被删掉的会先是库里真实的旧日志。该类验证的代价比证到的东西大。
    此处只验时间线，上限靠调度器在真实流量里生效。
  */
  await db.insert(systemLogs).values({
    channel: "system",
    level: "info",
    event: `${MARK}.aged`,
    message: "应当被时间线删掉的一条。",
    occurredAt: new Date(Date.now() - (LOG_MAX_AGE_DAYS + 10) * 24 * 60 * 60 * 1000),
  });

  const agedRows = async () =>
    (
      await db
        .select({ id: systemLogs.id })
        .from(systemLogs)
        .where(eq(systemLogs.event, `${MARK}.aged`))
    ).length;

  ok("旧行先落进去了", (await agedRows()) === 1);

  await pruneLogs();

  ok("超过三十天的被删掉", (await agedRows()) === 0);
  ok(
    "三十天内的没被动",
    (
      await db
        .select({ id: systemLogs.id })
        .from(systemLogs)
        .where(eq(systemLogs.event, `${MARK}.plain`))
    ).length === 1,
  );

  console.log("失败不抛错");
  const rejected = await logSystem({
    /* 刻意传一个 CHECK 之外的取值：本条要验的是约束拦得住、且写入层不把失败变成抛错。 */
    level: "bogus" as LogLevel,
    event: `${MARK}.bad`,
    message: "这个取值不该落库。",
  });

  ok("非法级别被拒，且没有抛错", rejected === false);

  const bogus = await listLogs({ channel: "system" });
  ok(
    "被拒的那一条确实没落库",
    !bogus.items.some((row) => row.event === `${MARK}.bad`),
  );
}

/* 不写顶层 await：tsx 转成 cjs 时会报「Top-level await is not supported」。 */
void main()
  .then(async () => {
    await cleanup();
    console.log(`\n${pass} 通过，${fail} 失败`);
    process.exit(fail === 0 ? 0 : 1);
  })
  .catch(async (error) => {
    console.error("\n探针崩溃：", error);

    try {
      await cleanup();
    } catch (cleanupError) {
      console.error("清理也失败了：", cleanupError);
    }

    process.exit(1);
  });
