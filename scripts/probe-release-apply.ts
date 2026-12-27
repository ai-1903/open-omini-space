/**
 * 装一个更新包：下载、校验、解包、翻指针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-release-apply.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它在**临时目录**里跑，不碰任何真实的槽
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `RELEASES_DIR` 是给这件事留的口子（见 `lib/update/release.ts` 顶部）。这个探针
 * 在一个 `mkdtemp` 出来的目录里造两个槽、起一个本地 HTTP 服务器发假包，然后把整条
 * 路走一遍。
 *
 * ⚠️ 更新这件事**没法在生产上试错** —— 它要么装好、要么把站点弄停。所以它比
 * 这个仓库里任何一处都更需要一个能反复跑、能验失败路径的探针。而失败路径恰恰是
 * 这里最要紧的一半：**包坏了的时候，站点必须一根毫毛都没动。**
 *
 * ── 验的四类 ──────────────────────────────────────────────────────────────
 *
 *   顺利装完      另一个槽换成了新的、指针翻过去、记录写下来、回滚旗清掉
 *   包坏了        哈希对不上、下载失败、包里没有 server.js —— 三种都不许动任何槽
 *   同一时刻两次  第二次要被锁挡住，而不是两个都往下装
 *   旧版本还在    装完之后，原来那个槽一个字节都没变（回滚才有得回）
 */

import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import os from "node:os";
import path from "node:path";

let pass = 0;
let failed = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass++;
    console.log(`  ok    ${label}`);
    return;
  }

  failed++;
  console.error(`  FAIL  ${label}${detail === "" ? "" : `  (${detail})`}`);
}

function section(name: string): void {
  console.log(`\n${name}`);
}

async function main(): Promise<void> {
  /* ---------------------------------------------------------------------------
     在导入被测模块**之前**把根目录换掉
     ---------------------------------------------------------------------------
     `RELEASES_DIR` 是模块顶层求值的常量，所以必须用动态导入 —— 静态 import 会被
     提升到这一行之前，那时环境变量还没设。
     --------------------------------------------------------------------------- */

  const root = await mkdtemp(path.join(os.tmpdir(), "icerya-release-probe-"));

  process.env.RELEASES_DIR = root;

  const { commitStaged, describeDeployment, readCurrentSlot, readSlotMeta, readStaged, stagePackage } =
    await import("@/lib/update/release");

  /*
    ⚠️ **注入一个不连库的迁移桩。**

    这条探针验的是 A/B 槽那套机械 —— 铺、翻、回滚旗。它整个跑在 mkdtemp 出来的
    临时目录里、**故意不连库**，而「切换版本之前先把库迁移掉」那一步要连库。
    不注入的话，夹具里那个只放了 server.js 与 package.json 的槽会被迁移那一步的
    关卡挡住（找不到 drizzle/meta/_journal.json 就不切），于是这七条断言一起红 ——
    而它们与迁移没有任何关系。

    判据在哪一边：
      - 迁移本身能不能跑、幂不幂等、没有迁移文件时拦不拦 —— probe-migrate-slot.ts
      - commitStaged 确实会调它（接线没断）—— 那条探针末尾那一节，对着真库跑一次
        完整的提交
  */
  const noopMigrate = async () => ({ ok: true as const, applied: 0 });

  /* ---------------------------------------------------------------------------
     造一个「能跑的产物」
     --------------------------------------------------------------------------- */

  const OLD_MARKER = "old release";
  const NEW_MARKER = "new release";

  async function makeTree(dir: string, marker: string): Promise<void> {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "server.js"), `console.log(${JSON.stringify(marker)});\n`);
    await writeFile(path.join(dir, "package.json"), `{"marker":${JSON.stringify(marker)}}\n`);
  }

  /** 打一个 tar.gz。用系统 tar，与容器里解包用的是同一个。 */
  function tarGz(fromDir: string, toFile: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn("tar", ["-czf", toFile, "-C", fromDir, "."], { stdio: "ignore" });

      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`tar ${code}`))));
    });
  }

  async function sha256Of(file: string): Promise<string> {
    const hash = createHash("sha256");

    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(file);
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("end", resolve);
      stream.on("error", reject);
    });

    return hash.digest("hex");
  }

  /* ---------------------------------------------------------------------------
     一个发文件的本地服务器
     --------------------------------------------------------------------------- */

  const files = new Map<string, string>();

  const server: Server = createServer((request, response) => {
    const key = (request.url ?? "/").split("?")[0];
    const target = files.get(key);

    if (target === undefined) {
      response.writeHead(404).end("not found");
      return;
    }

    response.writeHead(200, { "content-type": "application/octet-stream" });
    createReadStream(target).pipe(response);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const port = (server.address() as { port: number }).port;
  const url = (name: string) => `http://127.0.0.1:${port}/${name}`;

  /* ---------------------------------------------------------------------------
     铺一个开始状态：槽 a 在跑，槽 b 是空的，回滚旗挂着
     --------------------------------------------------------------------------- */

  await makeTree(path.join(root, "a"), OLD_MARKER);
  await mkdir(path.join(root, "meta"), { recursive: true });
  await mkdir(path.join(root, "tmp"), { recursive: true });
  await writeFile(path.join(root, "current"), "a\n");
  await writeFile(path.join(root, "meta", "a.json"), `${JSON.stringify({ version: "0.0.1", build: 1, installedAt: "2026-01-01T00:00:00.000Z", source: "" })}\n`);
  // 回滚旗先挂上，好验「装完之后它被清掉」——不清的话新版本就享受不到自动回滚了。
  await writeFile(path.join(root, "rolled-back"), "");

  const goodTree = path.join(root, "src-good");
  await makeTree(goodTree, NEW_MARKER);
  const goodPack = path.join(root, "good.tar.gz");
  await tarGz(goodTree, goodPack);

  // 一个「解开来没有 server.js」的包。它必须被拒收，而且**不能动另一个槽**。
  const badTree = path.join(root, "src-bad");
  await mkdir(badTree, { recursive: true });
  await writeFile(path.join(badTree, "readme.txt"), "not a release\n");
  const badPack = path.join(root, "bad.tar.gz");
  await tarGz(badTree, badPack);

  files.set("/good.tar.gz", goodPack);
  files.set("/bad.tar.gz", badPack);

  const goodSha = await sha256Of(goodPack);
  const badSha = await sha256Of(badPack);

  /* ---------------------------------------------------------------------------
     一、开始状态
     --------------------------------------------------------------------------- */

  section("开始状态");

  const before = await describeDeployment();

  check("认得出这是一套 A/B 部署", before.ab);
  check("说的是槽 a 在跑", before.current === "a", String(before.current));
  check("另一个槽是 b", before.inactive === "b", String(before.inactive));

  /* ---------------------------------------------------------------------------
     二、下载：包坏了三种，都不许动任何槽
     --------------------------------------------------------------------------- */

  section("下载：包坏了 —— 一个槽都不许动");

  const wrongSha = await stagePackage({
    version: "9.9.9-probe",
    build: 9001,
    download: url("good.tar.gz"),
    sha256: badSha,
  });

  check("哈希对不上被拒", !wrongSha.ok, JSON.stringify(wrongSha));
  check("拒了之后指针还在 a", (await readCurrentSlot()) === "a");
  check(
    "拒了之后槽 b 还是空的（没被解进去）",
    !(await stat(path.join(root, "b")).catch(() => null)),
  );

  const notFound = await stagePackage({
    version: "9.9.9-probe",
    build: 9002,
    download: url("nothing-here.tar.gz"),
    sha256: null,
  });

  check("下载失败被拒", !notFound.ok, JSON.stringify(notFound));
  check("下载失败之后指针还在 a", (await readCurrentSlot()) === "a");

  const noServer = await stagePackage({
    version: "9.9.9-probe",
    build: 9003,
    download: url("bad.tar.gz"),
    sha256: badSha,
  });

  check("包里没有 server.js 被拒", !noServer.ok, JSON.stringify(noServer));
  check("拒了之后指针还在 a", (await readCurrentSlot()) === "a");
  check(
    "拒了之后槽 b 还是空的（解坏的残骸被清掉了）",
    !(await stat(path.join(root, "b")).catch(() => null)),
  );

  check("三次失败之后回滚旗还在", await stat(path.join(root, "rolled-back")).then(() => true, () => false));
  check("三次失败之后没有留下「已下载好」的记录", (await readStaged()) === null);

  /* ---------------------------------------------------------------------------
     三、下载：好的包铺进另一个槽，而**指针一动不动**
     ---------------------------------------------------------------------------

     ⚠️ 这一条是「下载过程中可以做正常的事情」的全部依据。下载不换版本 ——
     它只往另一个槽里写字，正在跑的那一版连一个字节都没被碰过。
     --------------------------------------------------------------------------- */

  section("下载：铺进另一个槽，指针不动");

  const staged = await stagePackage({
    version: "9.9.9-probe",
    build: 9004,
    download: url("good.tar.gz"),
    sha256: goodSha,
  });

  check("下载成功", staged.ok, JSON.stringify(staged));
  check("铺进了槽 b", staged.ok && staged.slot === "b");
  check("这一次不是复用", staged.ok && staged.reused === false);

  /*
    ⚠️ **下载完指针必须还在原地。**

    它要是跟着翻了，就等于「点一下下载，站就换了版本」—— 而站主的意思是下载完
    还可以继续用，什么时候换由他点「立即更新」决定。
  */
  check("指针还在 a（下载不换版本）", (await readCurrentSlot()) === "a");

  const installed = await readFile(path.join(root, "b", "server.js"), "utf8");
  check("槽 b 里是新那一份", installed.includes(NEW_MARKER), installed.trim());

  /*
    ⚠️ 这一条是**回滚的前提**：旧那一版必须原封不动。

    装的时候如果手滑把两个槽都动了，「退回去」就没有东西可退 —— 而那正是这套机制
    存在的全部理由。注意翻完指针之后，**正在跑的那个槽**才是退回去的目标，
    所以它在下载与更新这两步里都不能被动。
  */
  const kept = await readFile(path.join(root, "a", "server.js"), "utf8");
  check("槽 a 一个字节都没变（回滚才有得回）", kept.includes(OLD_MARKER), kept.trim());

  const record = await readStaged();
  check("记下了铺好的是哪一版", record !== null && record.build === 9004, JSON.stringify(record));

  check(
    "回滚旗还在（下载不算装上，自动回滚那套还没重挂）",
    await stat(path.join(root, "rolled-back")).then(() => true, () => false),
  );

  // 同一个构建号再点一次：不该把那三十多兆重下一遍。
  const again = await stagePackage({
    version: "9.9.9-probe",
    build: 9004,
    download: url("good.tar.gz"),
    sha256: goodSha,
  });

  check("同一版再点一次不再下一遍", again.ok && again.reused === true, JSON.stringify(again));

  /* ---------------------------------------------------------------------------
     四、更新：先核对是那一版，再翻指针
     --------------------------------------------------------------------------- */

  section("更新：核对之后才翻指针");

  /*
    ⚠️ 「下载」与「立即更新」之间隔着用户的一段时间，而那段时间里可能又下来了一版
    并把它铺进了同一个槽。不核对的话，点「立即更新」会装上一个**不是你想装的那一版**。
  */
  const mismatch = await commitStaged(9007, { migrate: noopMigrate });

  check("要装的不是铺好的那一版时被拒", !mismatch.ok, JSON.stringify(mismatch));
  check("被拒之后指针还在 a", (await readCurrentSlot()) === "a");

  const committed = await commitStaged(9004, { migrate: noopMigrate });

  check("翻指针成功", committed.ok, JSON.stringify(committed));
  check("指针翻到 b", (await readCurrentSlot()) === "b");

  const meta = await readSlotMeta("b");
  check("槽 b 的记录写下来了", meta !== null);
  check("记录里是这一版", meta?.build === 9004 && meta?.version === "9.9.9-probe", JSON.stringify(meta));

  check(
    "回滚旗被清掉了（新版本要能享受自动回滚）",
    !(await stat(path.join(root, "rolled-back")).then(() => true, () => false)),
  );

  /*
    ⚠️ 装完之后界面上**不该**还挂着「已下载好，立即更新」。

    那个记录是给「下载好了但还没装」那一小段时间用的，而现在已经装上了 ——
    继续显示的话，刚更新完的后台会请站主把同一版再装一遍。
  */
  check("装完之后不再提示「已下载好」", (await readStaged()) === null);

  /* ---------------------------------------------------------------------------
     五、同一时刻只能有一次
     --------------------------------------------------------------------------- */

  section("同一时刻只能有一次");

  // 手工把锁占上，模拟「另一次更新正在进行」。锁的文件名与内容见 release.ts。
  await writeFile(path.join(root, "tmp", "update.lock"), `${process.pid} ${Date.now()}`);

  const blocked = await stagePackage({
    version: "9.9.9-probe",
    build: 9005,
    download: url("good.tar.gz"),
    sha256: goodSha,
  });

  check("被锁挡住", !blocked.ok, JSON.stringify(blocked));
  /*
    ⚠️ 判据是**「另一次更新」**这个distinctive 的片段，不是整句话。

    第一版这里断言的是「正在进行」，而消息里写的是「在进行中」—— 探针红了，
    代码是对的。咬整句用户文案的断言就是这样：改一个字的措辞就红，而那次修改
    往往与它对不对毫无关系。这里要问的是「它是不是因为锁而拒绝的」，抓那个
    与其它几种失败**不会重合**的片段就够。
  */
  check(
    "挡住时说的是「另一次更新」",
    blocked.ok === false && blocked.reason.includes("另一次更新"),
    JSON.stringify(blocked),
  );
  check("挡住之后指针没动", (await readCurrentSlot()) === "b");

  /*
    换一个**已经不存在的进程**的 pid —— 那是一个中断的更新留下的锁。
    它必须能被认出来并接管，否则一次崩溃会把站点永久锁在「正在更新」上。
  */
  await writeFile(path.join(root, "tmp", "update.lock"), `99999999 ${Date.now()}`);

  const tookOver = await stagePackage({
    version: "9.9.9-probe-2",
    build: 9006,
    download: url("good.tar.gz"),
    sha256: goodSha,
  });

  check("死进程留下的锁能被接管", tookOver.ok, JSON.stringify(tookOver));
  check("接管之后铺进了另一个槽", tookOver.ok && tookOver.slot === "a");

  const done = await commitStaged(9006, { migrate: noopMigrate });

  check("接管之后翻指针成功", done.ok, JSON.stringify(done));
  check("指针翻回 a", (await readCurrentSlot()) === "a");

  /* ---------------------------------------------------------------------------
     收尾
     --------------------------------------------------------------------------- */

  server.close();
  await rm(root, { recursive: true, force: true });

  console.log(`\n${pass} 项通过，${failed} 项失败`);

  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
