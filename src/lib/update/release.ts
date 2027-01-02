import "server-only";

import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";

import { setUpdateScreenSeen } from "@/lib/services/update-screen";
import { migrateSlot, type MigrateResult } from "./migrate";
import { RELEASES_DIR } from "./paths";

/**
 * A/B 分区那一侧：看现在跑的是哪一版、把新一版装进另一个槽、翻指针。
 *
 * 部署形态与四条承重规则见仓库里的 `docs/update.md`。这一层只负责**动文件**，
 * 不决定「该不该更新」——那是 `feed.ts` 与动作层的事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这个模块只在 A/B 部署下有意义
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 开发栈（源码 bind mount + dev server）与本地 `pnpm dev` 都没有 `/app-releases`。
 * 所以每个入口都要先问 `describeDeployment()`，而不是直接去读那个目录 ——
 * 读不到时抛异常的话，后台那一页会对着一台本来就不该有它的机器报错。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 工作目录是**槽目录**，不是 /app
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `server.js` 开头是 `process.chdir(__dirname)`，所以 `process.cwd()` 是
 * `/app-releases/a` 这样的东西。这个模块里所有路径都写成**绝对路径**，
 * 一个相对路径都不要有 —— 相对的会落进槽里，而槽是要被整体替换掉的。
 */

/**
 * 两个槽与那个指针住在哪儿。绝对路径，理由见文件头。
 *
 * ⚠️ 取值在 `./paths` —— `proxy.ts` 也要用同一个目录（读那一面「全站 502」的旗），
 * 而它不能 import 这个模块（`server-only`，还连着下载解包那一整套）。这里只是转出来。
 */
export { RELEASES_DIR };

export type ReleaseSlot = "a" | "b";

/** 一个槽里那一版的记录，由安装它的那一次写下来。 */
export type SlotMeta = {
  version: string;
  build: number;
  installedAt: string;
  /** 从哪个地址装的。事后要查「这一版是从哪儿来的」时用得着。 */
  source: string;
};

export type Deployment = {
  /** 这套部署支持 A/B 更新吗。开发栈与本地开发都是 false。 */
  ab: boolean;
  /** 现在跑的是哪个槽。不支持 A/B 时是 null。 */
  current: ReleaseSlot | null;
  /** 另一个槽。装新版本装到它里面。 */
  inactive: ReleaseSlot | null;
  /** 现在这一版的记录。文件不在或读不出时是 null —— 那不影响判断，只是没得显示。 */
  meta: SlotMeta | null;
  /** 不支持 A/B 时，为什么。直接给界面用。 */
  reason: string | null;
};

const slotDir = (slot: ReleaseSlot) => path.join(RELEASES_DIR, slot);
const metaPath = (slot: ReleaseSlot) => path.join(RELEASES_DIR, "meta", `${slot}.json`);
const currentPath = () => path.join(RELEASES_DIR, "current");
const rollbackFlag = () => path.join(RELEASES_DIR, "rolled-back");
const tmpDir = () => path.join(RELEASES_DIR, "tmp");
const lockPath = () => path.join(RELEASES_DIR, "tmp", "update.lock");
/** 已经铺好、等翻指针的那一版是哪一版。 */
const stagedPath = () => path.join(RELEASES_DIR, "staged.json");
/** 正在下载的那一次走到哪儿了。 */
const progressPath = () => path.join(RELEASES_DIR, "tmp", "staging.json");

const other = (slot: ReleaseSlot): ReleaseSlot => (slot === "a" ? "b" : "a");

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

/** 这个槽里有没有一个能跑的东西。判据与启动脚本那条一致：根上有 `server.js`。 */
async function slotUsable(slot: ReleaseSlot): Promise<boolean> {
  return exists(path.join(slotDir(slot), "server.js"));
}

/**
 * 读指针。
 *
 * ⚠️ 指针指向一个空槽时**不算** —— 那与「指针丢了」要走的处置一样（用另一个槽），
 * 而分开判会让调用方多一层。启动脚本里有同一套判据，两处都不认这种指针。
 */
export async function readCurrentSlot(): Promise<ReleaseSlot | null> {
  let raw: string;

  try {
    raw = (await readFile(currentPath(), "utf8")).trim();
  } catch {
    return null;
  }

  if (raw !== "a" && raw !== "b") return null;

  return (await slotUsable(raw)) ? raw : null;
}

/** 读某个槽的版本记录。读不出就 null —— 缺一条记录不该让更新做不下去。 */
export async function readSlotMeta(slot: ReleaseSlot): Promise<SlotMeta | null> {
  try {
    const parsed = JSON.parse(await readFile(metaPath(slot), "utf8")) as Partial<SlotMeta>;

    if (typeof parsed.version !== "string" || typeof parsed.build !== "number") return null;

    return {
      version: parsed.version,
      build: parsed.build,
      installedAt: typeof parsed.installedAt === "string" ? parsed.installedAt : "",
      source: typeof parsed.source === "string" ? parsed.source : "",
    };
  } catch {
    return null;
  }
}

/**
 * 这套部署现在是什么形态。**每个入口先问它**，别直接去读目录。
 */
export async function describeDeployment(): Promise<Deployment> {
  if (!(await exists(RELEASES_DIR))) {
    return {
      ab: false,
      current: null,
      inactive: null,
      meta: null,
      reason:
        "当前部署方式不支持自动更新。需从源码重新构建并重启应用。",
    };
  }

  const current = (await readCurrentSlot()) ?? ((await slotUsable("a")) ? "a" : (await slotUsable("b")) ? "b" : null);

  if (current === null) {
    return {
      ab: true,
      current: null,
      inactive: null,
      meta: null,
      reason: "版本卷里两个槽都是空的，没有可跑的东西。",
    };
  }

  return {
    ab: true,
    current,
    inactive: other(current),
    meta: await readSlotMeta(current),
    reason: null,
  };
}

/* ---------------------------------------------------------------------------
   装一个新版本 —— 分成「下载」与「立即更新」两步
   ---------------------------------------------------------------------------

   ⚠️ **这两步分开是站主 2026-09-18 定的，理由是那两段的代价差得太远。**

   下载加解包要几十秒到几分钟，而且**完全不影响正在跑的那一版** —— 它写的是另一个
   槽。把这段时间放进黑屏里，等于让站主对着一块黑屏干等，而站里那几十秒本来可以
   正常用。翻指针则是一次写文件加一次重启。

   所以：

     stagePackage()   下载、核哈希、解包、铺进另一个槽、写记录。站点全程照常服务。
     commitStaged()   清回滚旗、翻指针。到这一步下一次启动就是新版本，调用方随即
                      让进程退出。

   顺序仍然是死的，每一步都为下一步铺路，**不要重排**：

     1. 下载到 tmp            装到一半断了也不碰任何槽
     2. 核哈希                对不上就到此为止，槽一个字节都没动
     3. 解到 <槽>.new         解坏了也只是一个临时目录，那个槽仍然完好
     4. 换名                  <槽> 换成新的。**这一步之前，那一版一直是可用的**
     5. 写记录 + staged.json  从这时候起后台可以显示「已下载好，立即更新」
     ── 上面全在 stagePackage，下面全在 commitStaged ──
     6. 清回滚旗              新版本要能享受「起来就倒就退回去」那一套
     7. 翻指针                到这一步，下一次启动就是新版本了

   ⚠️ **回滚靠的是「正在跑的那个槽」，不是「另一个槽」。**

   这一点容易看反：新版本铺进的是**另一个**槽，而翻完指针之后，原先正在跑的那一版
   连同它的槽一起变成「上一个槽」—— 那才是退回去的目标，而它自始至终一个字节都没
   被动过。所以「提前把新版本铺进另一个槽」并不破坏回滚，它本来就是这么写的。
   --------------------------------------------------------------------------- */

export type StageResult =
  | { ok: true; slot: ReleaseSlot; meta: SlotMeta; reused: boolean }
  | { ok: false; reason: string };

export type CommitResult =
  /** `migrated` 是这一次真的跑掉了几条迁移 —— 常常是 0，那不是异常。 */
  | { ok: true; slot: ReleaseSlot; migrated: number }
  | { ok: false; reason: string };

/** 已经铺好、只等翻指针的那一版。 */
export type StagedRelease = {
  build: number;
  version: string;
  at: string;
};

/** 正在下载/解包的那一次。界面据此画进度条，站点本身不受影响。 */
export type StageProgress = {
  build: number;
  version: string;
  phase: "downloading" | "unpacking";
  received: number;
  total: number;
  at: string;
};

/** 包体大小上限。一个独立的 Next 应用连 node_modules 大约 30 MB，留足余量。 */
const MAX_BYTES = 512 * 1024 * 1024;

/**
 * 下载进度多久往盘上写一次。
 *
 * 半兆是「够细，又不至于让写进度本身变成负担」。33 MB 的包总共六十来次。
 */
const PROGRESS_STEP_BYTES = 512 * 1024;

/** 下载超时。自托管站点的网络可能很慢，但半小时还没下完就该放弃了。 */
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * 拿住那个锁。返回释放函数。
 *
 * ⚠️ 两道门闩，缺一不可：
 *
 *   `wx` 标志    同**一个进程**里的两条并发请求会有一个 `EEXIST` 失败
 *   锁里那个 pid  **上一个进程**留下的锁要能认出来（它多半是崩了）
 *
 * 只有前者的话，一次中断的更新会把站点**永久**锁在「正在更新」上，而界面上
 * 只会说「有另一次更新在进行」—— 一句让人无处下手的话。
 */
async function acquireLock(): Promise<(() => Promise<void>) | null> {
  await mkdir(tmpDir(), { recursive: true });

  try {
    await writeFile(lockPath(), `${process.pid} ${Date.now()}`, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;

    // 锁在，看它是不是上一个进程留下的。
    const raw = await readFile(lockPath(), "utf8").catch(() => "");
    const pid = Number(raw.split(" ")[0]);

    if (Number.isFinite(pid) && pid > 0 && isAlive(pid)) return null;

    await rm(lockPath(), { force: true });

    try {
      await writeFile(lockPath(), `${process.pid} ${Date.now()}`, { flag: "wx" });
    } catch {
      return null;
    }
  }

  return async () => {
    await rm(lockPath(), { force: true });
  };
}

/**
 * 这个 pid 还活着吗。
 *
 * `process.kill(pid, 0)` 不发信号、只做存在性检查 —— 这是判断「锁的主人还在不在」
 * 的标准做法。`EPERM` 意味着进程在、但不属于我们：那也算活着。
 */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * 下载时可注入的限值。只给判据用 —— 生产路径不传，使用下面的默认值。
 *
 * 理由与 `CommitDeps` 相同：缺少该参数时，判据只能用 512 MiB 的真实包体去验「超限中止」，
 * 该做法慢且真的占磁盘。
 */
export type DownloadLimits = {
  maxBytes?: number;
  timeoutMs?: number;
};

/**
 * 下载一个包到 tmp，边下边算哈希。
 *
 * 摘要边下边算，不是下完再算：后者要多读一遍磁盘，且中间文件是「已落盘但还没
 * 验过」的字节。
 *
 * 大小上限在读流过程中判：未知长度的响应不能等 `pipeline` 执行完再查，否则磁盘与
 * 带宽已经消耗掉了。达到上限时通过流错误中止管道，并在失败路径删掉本次临时文件。
 */
export async function download(
  url: string,
  target: string,
  onProgress?: (received: number, total: number) => void,
  limits: DownloadLimits = {},
): Promise<{ ok: true; sha256: string; bytes: number } | { ok: false; reason: string }> {
  const maxBytes = limits.maxBytes ?? MAX_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs ?? DOWNLOAD_TIMEOUT_MS);
  const hash = createHash("sha256");
  let bytes = 0;
  let reported = 0;

  /** 失败时顺便清掉本次临时文件：部分归档不该留在 tmp 里。 */
  const fail = async (reason: string) => {
    await rm(target, { force: true });

    return { ok: false as const, reason };
  };

  const tooLarge = () => Object.assign(new Error("包体超过大小上限。"), { code: "DOWNLOAD_TOO_LARGE" });

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { accept: "application/octet-stream" },
    });

    if (!response.ok) {
      return await fail(`下载失败，服务端回了 ${response.status}。`);
    }

    const declared = Number(response.headers.get("content-length") ?? "0");

    if (Number.isFinite(declared) && declared > maxBytes) {
      return await fail(`包体声明的大小超过上限（${Math.round(declared / 1024 / 1024)} MB）。`);
    }

    if (response.body === null) {
      return await fail("下载失败：响应无内容。");
    }

    const source = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);

    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        hash.update(chunk);

        if (bytes > maxBytes) {
          callback(tooLarge());
          return;
        }

        /*
          按量报，不按块报。一块通常是 64 KB，而包有三十多兆 —— 每块都回调一次
          就是五百多次「写一个进度文件」，而下载正是最不该被多余的磁盘 I/O 拖慢的时候。
        */
        if (onProgress !== undefined && bytes - reported >= PROGRESS_STEP_BYTES) {
          reported = bytes;
          onProgress(bytes, Number.isFinite(declared) ? declared : 0);
        }

        callback(null, chunk);
      },
    });

    await pipeline(source, limiter, createWriteStream(target));

    // 声明的长度对不上时也要拦 —— 截断的包会解出一个残缺的槽。
    if (Number.isFinite(declared) && declared > 0 && bytes !== declared) {
      return await fail(`下载不完整：收到 ${bytes} 字节，服务端说有 ${declared} 字节。`);
    }

    return { ok: true, sha256: hash.digest("hex"), bytes };
  } catch (error) {
    const aborted = (error as Error).name === "AbortError";

    if ((error as { code?: string }).code === "DOWNLOAD_TOO_LARGE") {
      return await fail("包体超过大小上限（已在下载途中中止）。");
    }

    return await fail(aborted ? "下载超时。" : `下载失败：${(error as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

/** 解开一个 tar.gz。解包器是 busybox 的 `tar` —— 见 `docs/update.md` 里选 tar.gz 的判据。 */
function extract(archive: string, into: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn("tar", ["-xzf", archive, "-C", into], { stdio: ["ignore", "ignore", "pipe"] });

    let stderr = "";

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => resolve(error.message));

    child.on("close", (code) => {
      resolve(code === 0 ? null : stderr.trim() || `tar 退出码 ${code}`);
    });
  });
}

/** 把内容原子地写进一个文件：先写 `.tmp`，再改名。 */
async function writeAtomic(target: string, content: string): Promise<void> {
  await writeFile(`${target}.tmp`, content);
  await rename(`${target}.tmp`, target);
}

/** 写一次进度。失败不管 —— 进度是给人看的，写不进去不该把下载弄断。 */
async function writeProgress(progress: StageProgress): Promise<void> {
  try {
    await mkdir(tmpDir(), { recursive: true });
    await writeAtomic(progressPath(), `${JSON.stringify(progress)}\n`);
  } catch {
    // 见上。
  }
}

/** 正在下载的那一次走到哪儿了。没有正在进行的、或者读不出，都是 null。 */
export async function readStageProgress(): Promise<StageProgress | null> {
  try {
    const parsed = JSON.parse(await readFile(progressPath(), "utf8")) as Partial<StageProgress>;

    if (typeof parsed.build !== "number" || typeof parsed.phase !== "string") return null;

    return {
      build: parsed.build,
      version: typeof parsed.version === "string" ? parsed.version : "",
      phase: parsed.phase === "unpacking" ? "unpacking" : "downloading",
      received: Number.isFinite(parsed.received) ? Number(parsed.received) : 0,
      total: Number.isFinite(parsed.total) ? Number(parsed.total) : 0,
      at: typeof parsed.at === "string" ? parsed.at : "",
    };
  } catch {
    return null;
  }
}

/**
 * 已经铺好、只等翻指针的那一版。没有就是 null。
 *
 * ⚠️ **光有一份 `staged.json` 不算数，还要跟那个槽对得上。**
 *
 * 那个文件只是一句声明，而槽是实际的东西。两者会分叉的地方不止一处：上一次更新装到
 * 一半进程就重启了、有人手工动过那个槽、或者紧接着又装了另一版。对着一个**空槽**
 * 报「已下载好，可以立即更新」，比什么都不说更坏 —— 点下去就是一次注定失败的更新。
 *
 * ⚠️ 还有一条：**已经跑在这一版上了就当没铺过**。
 *
 * 翻完指针之后、下一次启动之前，那个文件还在（清它要等进程起来，而进程正是被它送上
 * 路的）。少了这一条，刚更新完的后台会继续说「0.20.5 已下载好，立即更新」——
 * 而它跑的已经是 0.20.5 了。
 */
export async function readStaged(): Promise<StagedRelease | null> {
  const deployment = await describeDeployment();

  if (!deployment.ab || deployment.inactive === null) return null;

  let parsed: Partial<StagedRelease>;

  try {
    parsed = JSON.parse(await readFile(stagedPath(), "utf8")) as Partial<StagedRelease>;
  } catch {
    return null;
  }

  if (typeof parsed.build !== "number" || typeof parsed.version !== "string") return null;

  if (deployment.meta !== null && deployment.meta.build === parsed.build) return null;

  const meta = await readSlotMeta(deployment.inactive);

  if (meta === null || meta.build !== parsed.build) return null;

  if (!(await slotUsable(deployment.inactive))) return null;

  return {
    build: parsed.build,
    version: parsed.version,
    at: typeof parsed.at === "string" ? parsed.at : "",
  };
}

/**
 * 下载一个包，核哈希，解包铺进另一个槽。**不翻指针，站点全程照常跑。**
 *
 * `pkg.sha256` 为 null 时跳过校验 —— 那是「这一版没填」，不是「随便什么都行」。
 *
 * ⚠️ 已经铺好的就是这一版时**直接返回**，不再下一遍。站主可能反复点，也可能刷新页面
 * 之后再点一次：那 33 MB 重下一遍纯属浪费，而它写出来的字节与上一遍一模一样。
 */
export async function stagePackage(pkg: {
  version: string;
  build: number;
  download: string | null;
  sha256: string | null;
}): Promise<StageResult> {
  const deployment = await describeDeployment();

  if (!deployment.ab || deployment.inactive === null) {
    return { ok: false, reason: deployment.reason ?? "当前部署方式不支持自动更新。" };
  }

  if (pkg.download === null || pkg.download === "") {
    return { ok: false, reason: "这一版还没有可下载的包体地址。" };
  }

  const release = await acquireLock();

  if (release === null) {
    return { ok: false, reason: "已经有另一次更新在进行中了。" };
  }

  const slot = deployment.inactive;
  /* 在 try 外声明：失败分支也要能删掉本次的部分归档。 */
  const archive = path.join(tmpDir(), `release-${pkg.build}.tar.gz`);

  try {
    await mkdir(tmpDir(), { recursive: true });

    const already = await readStaged();

    if (already !== null && already.build === pkg.build) {
      const meta = await readSlotMeta(slot);

      if (meta !== null) return { ok: true, slot, meta, reused: true };
    }

    const startedAt = new Date().toISOString();

    await writeProgress({
      build: pkg.build,
      version: pkg.version,
      phase: "downloading",
      received: 0,
      total: 0,
      at: startedAt,
    });

    const fetched = await download(pkg.download, archive, (received, total) => {
      /*
        ⚠️ 这一句**不能 await**，而且失败不影响下载。

        `onProgress` 是在读流的 `data` 事件里同步调的，在那儿等一次写盘会把整个下载
        卡成「读一块、写一次盘」。进度是给人看的，丢几次没有关系。
      */
      void writeProgress({
        build: pkg.build,
        version: pkg.version,
        phase: "downloading",
        received,
        total,
        at: new Date().toISOString(),
      });
    });

    if (!fetched.ok) {
      await rm(progressPath(), { force: true });
      return { ok: false, reason: fetched.reason };
    }

    /*
      ⚠️ 校验在**解包之前**。

      一个坏包解进槽里之后，回滚只能靠启动脚本那个「起来就倒」的判据发现 ——
      而那要等一次完整的重启周期，还会在日志里留下一次像是「新版本有问题」的记录。
      在这里挡住的话，站点连重启都不会有。
    */
    if (pkg.sha256 !== null && pkg.sha256 !== fetched.sha256) {
      await rm(archive, { force: true });
      await rm(progressPath(), { force: true });
      return {
        ok: false,
        reason: `包体校验没通过（收到 ${fetched.sha256.slice(0, 12)}…，期望 ${pkg.sha256.slice(0, 12)}…）。没有动任何东西。`,
      };
    }

    await writeProgress({
      build: pkg.build,
      version: pkg.version,
      phase: "unpacking",
      received: fetched.bytes,
      total: fetched.bytes,
      at: new Date().toISOString(),
    });

    const unpacked = `${slotDir(slot)}.new`;

    // 上一次失败留下的残骸。清掉再解 —— 留着会让旧文件混进新版本里。
    await rm(unpacked, { recursive: true, force: true });
    await mkdir(unpacked, { recursive: true });

    const problem = await extract(archive, unpacked);

    if (problem !== null) {
      await rm(unpacked, { recursive: true, force: true });
      await rm(progressPath(), { force: true });
      return { ok: false, reason: `解包失败：${problem}` };
    }

    // 解出来的东西得真能跑。判据与启动脚本一致：根上有 server.js。
    if (!(await exists(path.join(unpacked, "server.js")))) {
      await rm(unpacked, { recursive: true, force: true });
      await rm(progressPath(), { force: true });
      return { ok: false, reason: "包里没有 server.js，不是一份能跑的产物。没有动任何东西。" };
    }

    /*
      换名。到这一步为止，那个槽一直是可用的（虽然它不是当前那一个）——
      从这里开始它变成新版本，而这是一次 rename，不是复制。
    */
    await rm(slotDir(slot), { recursive: true, force: true });
    await rename(unpacked, slotDir(slot));

    const meta: SlotMeta = {
      version: pkg.version,
      build: pkg.build,
      installedAt: new Date().toISOString(),
      source: pkg.download,
    };

    await mkdir(path.dirname(metaPath(slot)), { recursive: true });
    await writeAtomic(metaPath(slot), `${JSON.stringify(meta, null, 2)}\n`);

    await writeAtomic(
      stagedPath(),
      `${JSON.stringify({ build: pkg.build, version: pkg.version, at: meta.installedAt } satisfies StagedRelease, null, 2)}\n`,
    );

    await rm(archive, { force: true });
    await rm(progressPath(), { force: true });

    return { ok: true, slot, meta, reused: false };
  } catch (error) {
    await rm(progressPath(), { force: true });
    await rm(archive, { force: true });

    return { ok: false, reason: `下载或解包失败：${(error as Error).message}` };
  } finally {
    await release();
  }
}

/**
 * 翻指针。**这是「立即更新」那一下**，也就是黑屏里唯一做的事。
 *
 * ⚠️ **必须先核对铺的是哪一版。**
 *
 * 「下载」与「立即更新」是两个动作，中间隔着用户的一段时间 —— 那段时间里可能又下来
 * 了新的一版并把它铺进了同一个槽。不核对的话，点「立即更新」会装上一个**不是你想装
 * 的那一版**，而界面上显示的还是你点的那一版。
 *
 * 调用方在成功之后让进程退出，容器重启起来跑的就是新版本。
 */
/**
 * 这一步里可以换掉的东西。**只给探针用。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是参数，不是环境变量
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `probe-release-apply.ts` 整条跑在 `mkdtemp` 出来的临时目录里、**故意不连库** ——
 * 它验的是 A/B 槽那套机械（铺、翻、回滚旗），与 schema 无关。而迁移那一步要连库，
 * 于是它一挂上去就把那条探针挡住了（2026-09-18，冰糖退回）。
 *
 * 解法有两条：给它的夹具补上 `drizzle/`，或者留一个缝。**补夹具不行** ——
 * 补完之后 `migrateSlot` 会真的去连库，那条探针就再也不是「不连库的探针」了，
 * 而它整个价值就在于此。
 *
 * 缝也有两种开法，这里选了参数注入：
 *
 *   - 参数：类型上看得见，谁换了都写在调用点上，**生产代码里没有任何一处会去换它**。
 *   - 环境变量：能生效的范围更大，而且**设错了不会报错** —— 一个从别处继承来的
 *     `SKIP_...=1` 会让真实站点跳过迁移，而症状是回到 2026-09-18 那个局面。
 *
 * 默认值就是真的那个函数，所以运行时行为与没有这个参数时一模一样。
 */
export type CommitDeps = {
  migrate: (slot: string) => Promise<MigrateResult>;
};

/** 默认实现。抽成常量是为了让「默认就是真的迁移」在签名那一行看得见。 */
const REAL_DEPS: CommitDeps = { migrate: migrateSlot };

export async function commitStaged(
  expectedBuild: number,
  deps: CommitDeps = REAL_DEPS,
): Promise<CommitResult> {
  const deployment = await describeDeployment();

  if (!deployment.ab || deployment.inactive === null) {
    return { ok: false, reason: deployment.reason ?? "当前部署方式不支持自动更新。" };
  }

  const stagedRelease = await readStaged();

  if (stagedRelease === null) {
    return { ok: false, reason: "还没有下载好可以安装的版本。先点「下载」。" };
  }

  if (stagedRelease.build !== expectedBuild) {
    return {
      ok: false,
      reason: `已经下载好的是另一版（构建号 ${stagedRelease.build}），不是要装的这一版。`,
    };
  }

  const release = await acquireLock();

  if (release === null) {
    return { ok: false, reason: "已经有另一次更新在进行中了。" };
  }

  try {
    /*
      ══════════════════════════════════════════════════════════════════════
       迁移在翻指针之前，也在清回滚旗之前
      ══════════════════════════════════════════════════════════════════════

      **顺序反了就是 2026-09-18 那次故障**：指针翻了、容器起来跑新代码，而库里
      没有它要的列 —— 应用报告自己健康，然后把每一个请求变成 500。

      迁移用的是**另一个槽**的迁移文件（`deployment.inactive`）：当前进程跑的是
      旧代码，而它读得到新槽的目录。那正是要的顺序，也不需要执行新版本的代码。

      ⚠️ 放在清回滚旗**之前**：失败了就直接返回，回滚旗原样留着。先清了再迁移的话，
      一次失败的迁移会把「下一次启动自动回滚」也一起关掉 —— 而那时下一次启动跑的
      还是旧版本，旗本不该动。
    */
    const migrated = await deps.migrate(deployment.inactive);

    if (!migrated.ok) {
      return { ok: false, reason: migrated.reason };
    }

    /*
      清回滚旗。不清的话，装了新版本之后「起来就倒」那条自动回滚就永远不生效了 ——
      而它正是这套机制的意义所在。
    */
    await rm(rollbackFlag(), { force: true });

    // 最后一步。到这儿，下一次启动就是新版本。
    await writeAtomic(currentPath(), `${deployment.inactive}\n`);

    // 标记更新屏幕待展示（"0"）：独立容错，避免离线/无库探针受阻。
    await setUpdateScreenSeen("0").catch(() => {});

    return { ok: true, slot: deployment.inactive, migrated: migrated.applied };
  } catch (error) {
    return { ok: false, reason: `切换版本失败：${(error as Error).message}` };
  } finally {
    await release();
  }
}

/**
 * 清掉 tmp 里的下载残骸。
 *
 * 单独一个函数给后台那一页显示「暂存目录有多大」用 —— 一次失败的更新会留下
 * 几十兆的包体，而它躺在版本卷里，谁也不会注意到。
 */
export async function tmpUsage(): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;

  try {
    for (const entry of await readdir(tmpDir(), { withFileTypes: true })) {
      if (!entry.isFile()) continue;

      const info = await stat(path.join(tmpDir(), entry.name)).catch(() => null);

      if (info !== null) {
        files++;
        bytes += info.size;
      }
    }
  } catch {
    // 目录不在就是没用过。不是错误。
  }

  return { files, bytes };
}
