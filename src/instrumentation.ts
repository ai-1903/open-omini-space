/**
 * Next 的启动钩子 —— 全站唯一一处「进程起来时做点什么」的地方。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  启动钩子做三件事，前两件顺序固定
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 一、**核对库与代码对不对得上**（`assertSchemaCurrent`）。
 * 二、同步应用注册表并执行 Rosetta 迁移 —— 两件都是「升级后第一次启动」要补的事。
 * 三、把调度器起起来。
 *
 * 为什么第一件在前面：调度器一起来就会跑周期任务，而那些任务要查库。库落后的时候
 * 它们会连着报错，把日志刷满 —— 而真正的那一条（schema 对不上）会被埋在下面。
 * 先核对，对不上就直接退出，日志里只留一条说得清的。
 *
 * 📌 这一条的来由是一次真实故障（2026-09-18）：正式栈换上新代码而库里少了四条迁移，
 * 应用照样起来、报告自己健康，然后把每个请求变成 500。`lib/db/schema-guard.ts` 的
 * 文件头写了完整的判据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 两条判据，都不是可选的
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**只在 Node 那一侧跑。** `NEXT_RUNTIME` 在 edge 里是 `"edge"` —— 而调度器要开
 * 定时器、要连库，那些在 edge runtime 里没有意义。不判这一条的话，构建期那次求值会
 * 在 edge 的分支里炸掉，而报错位置离原因很远。
 *
 * 二、**用动态 import。** 静态 import 会把整棵依赖（含 `lib/db`）拖进这个模块的求值
 * 路径 —— 也就是在任何条件判断之前。动态 import 让「不进这条路就不加载」成为真的。
 *
 * 📌 `register()` 在 dev 模式的热重载里会被再执行 —— `startScheduler()` 自己防重复
 * （句柄挂在 `globalThis` 上），所以这里不必再判一次。schema 核对是只读的，重跑无害。
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { assertSchemaCurrent } = await import("@/lib/db/schema-guard");
  const { logSystem } = await import("@/lib/logs/write");

  /*
    核对失败要记一条再把错误抛出去。

    进程随后就退出，而系统日志是唯一会被留在库里的痕迹 —— 容器日志在正式栈上
    没有人会去翻，而「库落后了几条迁移」是一个站主需要看到结论的问题。

    库落后到连 system_logs 本身都不存在时，本次写入也会失败。写入层对自身失败
    只打告警不抛错（见 lib/logs/write.ts），所以下面的 throw 照旧把真正的原因带出去。
  */
  try {
    await assertSchemaCurrent();
  } catch (error) {
    await logSystem({
      level: "error",
      event: "startup.schemaOutdated",
      message: "数据库结构与代码不一致，进程已停止启动。",
      detail: {
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
      },
    });

    throw error;
  }

  const { sendInstallPing } = await import("@/lib/telemetry/install-ping");
  sendInstallPing();

  /*
    应用注册表同步与 Rosetta 迁移

    两件事都排在调度器之前：注册表是模板可用性的判据，Rosetta 会建出页面记录，
    周期任务（sitemap、索引一类）要读到上述结果。

    两者失败都只记日志，不阻断启动。理由不同：

      · 注册表同步失败时，库里上一次同步的记录照旧可用，站点晚一次启动才看到
        新模板；
      · 迁移失败时台账不写，下次启动会重试（见 lib/rosetta/runner.ts 的不变量）。

    若让两者抛出去终止进程，一次与站点可用性无关的补数据失败会把站点挡在启动之外
    —— 两件事都不应拥有该权力。

    分开两个 try：注册表同步失败不影响迁移读取上一次的注册记录；迁移失败也不会
    把注册表同步成功记成失败。
  */
  const { syncBuiltinAppRegistry } = await import("@/lib/apps/registry");
  const { runRosettaMigrations } = await import("@/lib/rosetta/runner");

  try {
    const synced = await syncBuiltinAppRegistry();

    if (synced.updated.length > 0) {
      await logSystem({
        level: "info",
        event: "startup.appRegistrySynced",
        message: "应用注册表已与随包分发的模板同步。",
        detail: { updated: synced.updated },
      });
    }
  } catch (error) {
    await logSystem({
      level: "error",
      event: "startup.appRegistrySyncFailed",
      message: "应用注册表同步失败，本次启动继续，注册表保持上一次的样子。",
      detail: {
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
      },
    });
  }

  try {
    await runRosettaMigrations();
  } catch (error) {
    await logSystem({
      level: "error",
      event: "startup.rosettaFailed",
      message: "Rosetta 迁移执行失败，未写台账的迁移会在下次启动重试。",
      detail: {
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
      },
    });
  }

  const { startScheduler } = await import("@/lib/scheduler");

  try {
    startScheduler();
  } catch (error) {
    await logSystem({
      level: "error",
      event: "startup.schedulerFailed",
      message: "调度器启动失败，周期任务本轮不会运行。",
      detail: {
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
      },
    });

    throw error;
  }

  /*
    启动成功也要留一条。

    在此之前系统日志里只有失败（schema 对不上、调度器起不来），于是「实例是
    何时起来的」在界面上答不出来 —— 而重启之后第一件要问的往往正是该问题。
  */
  await logSystem({
    level: "info",
    event: "startup.ready",
    message: "应用已启动，数据库结构与代码一致。",
    detail: { schedulerStarted: true },
  });

  /*
    更新日志取一次。

    放在调度器之后，并且不放进上面两处 try：上述两件失败都要记一条并把错误抛出去，
    因为库结构对不上与调度器起不来都会让站点不正常。而一份日志取不到只是显示得旧一点，
    站点照常服务，所以该函数吞掉失败、回退到内置数据，也不重试。

    防重复由 `loadChangelogOnce` 判定（标记写在 globalThis 上），理由与调度器相同：
    dev 模式的热重载会再次执行 `register()`。
  */
  const { loadChangelogOnce } = await import("@/lib/changelog-remote");

  await loadChangelogOnce();
}
