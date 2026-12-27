import "server-only";

import { pruneExpiredSessions } from "@/lib/auth/session";
import { pruneRateLimits } from "@/lib/identity/rate-limits";
import { pruneExpiredTokens } from "@/lib/identity/tokens";
import { refreshLegalDocumentsIfDue } from "@/lib/legal/documents";
import { refreshNoticesIfDue } from "@/lib/notices/feed";
import { runLinkerReachabilityIfDue } from "@/lib/linker/schedule";
import { pruneLogs } from "@/lib/logs/prune";
import { logSystem } from "@/lib/logs/write";
import { runDueAccountDeletions } from "@/lib/services/account-deletion";
import { pruneExpiredEvents } from "@/lib/services/security-events";

/**
 * 全站第一个调度器。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它出现之前，那些活是怎么干的
 * ══════════════════════════════════════════════════════════════════════════
 * 这个项目一直**没有**调度器，于是每一处周期任务都自己想办法，注释里写着「等调度器
 * 来接」的至少有四处（会话、令牌、限流窗口、友链活链检测），加上账号注销的到期删除。
 * 它们的办法是**惰性**的：借某个页面被打开时跑一次。
 *
 * 那套办法的代价写在各自的注释里，一句共同的判据是：**没人打开那一页就不会跑**。
 * 对一个个人站点，那意味着「管理员出差两周，那两周里到期的账号不会被删、死链不会被
 * 发现」—— 不是灾难，但也不是设计。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是 `instrumentation.ts` 而不是别的
 * ══════════════════════════════════════════════════════════════════════════
 * 三条件的成本比较（评估见下），选它是因为**零部署改动**：它是 Next 的启动钩子，
 * dev 与 standalone 两种跑法都会执行它，不需要动 Dockerfile、compose、也不需要
 * 往外暴露一个「定时触发」的端点。
 *
 *   方式                          代价
 *   instrumentation 的 register   一个文件 + 一个定时器（选它）
 *   容器里加一个 sidecar 进程      改 Dockerfile 与两套 compose，且要另起一个 Node 进程
 *   外部 cron 调一个端点           要暴露入口，而本站有蝴蝶锁与域名承重那套，得另想鉴权
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它不是「精确到点」的，而这个取舍是明说的
 * ══════════════════════════════════════════════════════════════════════════
 * 固定间隔轮询，每个 tick 顺手问一遍「有没有到期的」。所以：
 *
 *   - 粒度是 `TICK_MS`，不是「恰好在某一刻」。对这几件事足够 —— 最紧的一件
 *     （账号注销的 14 天冷静期）多等五分钟并无区别。
 *   - **进程活着它才跑。** 容器停着的那段时间不补 —— 这也是可接受的：所有任务都是
 *     「查到期的就做」，重启之后第一个 tick 自然会把攒下的做掉。
 *   - **多实例会各跑一份。** 本站是单容器的设计（正式栈与开发栈各一个进程），所以
 *     不成问题；哪天要横向扩，这里得先加一把锁 —— 而锁加在数据库里比加在这个文件里
 *     可靠。**那件事发生之前不要复制这个文件的用法到别处。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一个任务失败不带走其余的
 * ══════════════════════════════════════════════════════════════════════════
 * 每个任务各自 try/catch。否则一个查询炸了，它后面那些任务在**接下来的每一轮**里都
 * 不会跑 —— 而症状是「某个清理忽然永远不做了」，与它坏掉的原因隔着好几层。
 */

/**
 * 两轮之间隔多久。
 *
 * 五分钟是「够勤」与「够省」之间的一个位置：最紧的那件事（到期注销）粒度是十五天，
 * 最松的那件（限流窗口清理）是小时级 —— 五分钟远小于它们全部。而每个 tick 的开销
 * 是几次带索引的查询，空跑一轮的代价可以忽略。
 */
const TICK_MS = 5 * 60 * 1000;

type ScheduledTask = {
  /** 出错时打出来的名字。用中文，因为它会出现在运维看得见的那一行日志里。 */
  name: string;
  run: () => Promise<unknown>;
};

/*
  ⚠️ 顺序即优先级，而这里的顺序是**从最经不起拖的排到最经得起的**。

  同一轮里前面的任务慢，后面的就往后排；而它们各自都是「查到期的就做」，所以顺序只
  影响同一轮内的先后，不影响正确性。
*/
const TASKS: readonly ScheduledTask[] = [
  { name: "到期的账号注销", run: runDueAccountDeletions },
  { name: "过期的会话", run: pruneExpiredSessions },
  { name: "过期的令牌", run: pruneExpiredTokens },
  { name: "过期的限流窗口", run: pruneRateLimits },
  /*
    两个日志清理。

    行为日志按写入时算好的逐行期限删（`expiresAt`），系统与操作日志按全局的保留
    策略删（每通道一万条加三十天）。两者的清理函数早就写好了，缺的只是有人定期
    调一下 —— 在此之前两者都没有任何自动调用点。
  */
  { name: "过期的行为日志", run: pruneExpiredEvents },
  { name: "超出保留的系统日志", run: () => pruneLogs() },
  /*
    会往外发网络请求的几件排在一起。理由不再是「只有一件」—— 现在有三件 —— 而是
    同一个：一个慢的或者连不上的外部服务会让本轮流跑很久，不该把前面几件纯库操作
    堵在后面。
  */
  { name: "友链的活链检测", run: runLinkerReachabilityIfDue },
  /*
    ⚠️ 项目动态这一条**是「到点才跑」**，不是「每轮都跑」。

    它每一轮的判据是缓存里那份 `refresh_after`（服务端给的，一小时）——
    五分钟一轮的 tick 里绝大多数轮次什么都不做，连一次网络都不发。
    写成「每轮都拉」的话，一个后台永远开着的站点会按 tick 的频率去敲激活服务器。
  */
  { name: "项目动态", run: refreshNoticesIfDue },
  /*
    法律文稿也是「到点才跑」。判据是缓存里的 `refresh_after`（服务端给的，默认一天），
    所以绝大多数轮次在函数里什么都不做，连一次网络都不发。

    管理员 2026-09-19 定的：许可证与隐私政策不必等人点刷新。页面上的手动按钮仍在，
    管的是「现在就想拿最新的」；本任务管的是「放着不管也会自己变新」。
  */
  { name: "法律文稿", run: refreshLegalDocumentsIfDue },
];

/*
  ⚠️ 句柄挂在 `globalThis` 上，而不是模块作用域的一个 `let`。

  理由与 `lib/realtime/bus.ts` 那份相同：dev 模式的热重载会**重新求值这个模块**，
  模块级的变量跟着被重置，于是每热重载一次就多一个定时器。挂在 globalThis 上，
  「已经起过了」这件事才跨得过重载。
*/
declare global {
  var __iceryaSchedulerHandle: ReturnType<typeof setInterval> | undefined;
}

async function tick(): Promise<void> {
  for (const task of TASKS) {
    try {
      await task.run();
    } catch (error) {
      console.error(`[scheduler] 「${task.name}」这一轮失败了：`, error);

      /*
        同一件事记两处，各有各的读者：控制台给守着容器日志的人，系统日志给后台页面上
        的站主。在此之前，调度任务失败在界面上完全不可见 —— 补上此处是本轮的目的。
      */
      await logSystem({
        level: "error",
        event: "scheduler.taskFailed",
        message: `定时任务「${task.name}」执行失败。`,
        /*
          errorMessage 里可能引用失败行数据中的值。保留原文是有意的：少了原文，
          一条「任务失败了」在排查时派不上用场。导出成文件由站主主动发起。
        */
        detail: {
          task: task.name,
          errorName: error instanceof Error ? error.name : typeof error,
          errorMessage: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
}

/**
 * 起调度器。**重复调用是安全的** —— 进程里只会有一个定时器。
 *
 * 重复调用真的会发生：`register()` 在 dev 模式的热重载里会被再执行一次，而两个定时器
 * 各自跑一遍那些任务虽然结果一样（都是幂等的），却会让日志与实际开销翻倍。
 */
export function startScheduler(): void {
  if (globalThis.__iceryaSchedulerHandle) return;

  const handle = setInterval(() => void tick(), TICK_MS);

  /*
    ⚠️ `unref()` 是必须的。
    不调它的话，这个定时器会**拖住进程退出** —— 容器里那个进程本来就没有别的退出路径，
    而脚本或测试里 `closeDb()` 之后进程会挂在那里不结束，症状是「跑完了但命令行不回来」。
  */
  handle.unref();

  globalThis.__iceryaSchedulerHandle = handle;

  console.log(`[scheduler] 已启动，每 ${TICK_MS / 1000} 秒一轮。`);

  /*
     与启动期该条 startup.ready 配对：一条说进程起来了，一条说周期任务确实接上了。
     缺少第二条时，「调度器未起来」与「调度器起来了但一个任务都未执行」在日志上一样。

     不 await：startScheduler 是同步签名，而日志写入自身不抛（见 lib/logs/write.ts）。
  */
  void logSystem({
    level: "info",
    event: "scheduler.started",
    message: `调度器已启动，每 ${TICK_MS / 1000} 秒一轮。`,
    detail: { tickSeconds: TICK_MS / 1000, tasks: TASKS.length },
  });

  /*
    启动时先跑一轮，不等到第一个 tick。
    进程重启后的常见场景正是「停着的这几小时里攒了一批到期的」，没有理由让它再多等
    五分钟。这一轮是 `void` 出去的 —— 启动路径不该被它挡住。
  */
  void tick();
}
