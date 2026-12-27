#!/usr/bin/env node
/*
  发布前一条命令：十道闸 + 探针批次。

    pnpm preflight                       十道闸，全过再执行探针批次
    pnpm preflight -- --probe-only       只执行探针批次
    pnpm preflight -- --with-production  额外执行需要生产凭据的探针
    pnpm preflight -- --with-build       末尾再执行一次构建（发布批次；必需项未执行会阻断）
    pnpm preflight -- --list             只列出会执行什么，不执行
    pnpm preflight -- --timeout 180      单条探针的超时秒数（默认 120）
    pnpm preflight -- --only gallery     只执行名字里含该片段的一项

  判据总则：一条命令，一个退出码。

  汇总里的数字与退出码同源：都从同一份 results 算出（见 tally 与 exitCodeFor）。
  probe-gallery 此前出现过「汇总行说通过、退出码却非 0」两张皮，此处从结构上
  不给此类写法留位置。

  闸的执行方式：读 package.json 里的命令原样执行，不在此处重写判据 —— 重写一遍等于
  把闸复制成两份，两份迟早分叉，而分叉之后「哪一份算数」无人知道。
  脚本连同生命周期钩子一起展开（pre<名>、<名>、post<名>），因此 build 会带上 postbuild。

  探针的发现、环境与运行器登记见 `lib-preflight-manifest.mjs`；结果分类与退出码见
  `lib-preflight-results.mjs`。两处都单独成模块，清单完整性有独立判据。

  不在此命令内的步骤：obfuscate（scripts/obfuscate.mjs）。该步骤会就地改产物，而此命令的
  语义是「验」——混进来会让「验过了」的含义变浑。该步骤属于发布流程的独立一步：官方镜像走
  Dockerfile 自动执行，宿主机打更新包须手工先执行。见 docs/build.md。
*/

import { execFile } from "node:child_process";
import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { validateManifest } from "./lib-preflight-manifest.mjs";
import {
  classifyProbeResult,
  exitCodeFor,
  requiredFor,
  skipReason,
  summaryLine,
  tally,
} from "./lib-preflight-results.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/* 闸的顺序：静态判据在前，构建在最后（构建默认不纳入，见 --with-build）。 */
const GATE_NAMES = [
  "typecheck",
  "lint",
  "check:time",
  "check:routes",
  "check:settings",
  "check:identity",
  "check:data",
  "check:colors",
  "check:motion",
  "check:install",
  "check:profiles",
  "check:ai-artifact",
];

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
};

const probeOnly = flag("--probe-only");
const withProduction = flag("--with-production");
const withBuild = flag("--with-build");
const listOnly = flag("--list");
const probeTimeoutMs = Number(option("--timeout", "120")) * 1000;
/* 只执行名字里含该片段的一项，用于复现刚失败的一条。 */
const onlyFilter = option("--only", "");
/* 闸里有 typecheck 与 lint，慢得多，超时单独给。 */
const gateTimeoutMs = 900 * 1000;
/*
  发布批次 = 带构建的批次。发布必需项被跳过时阻断：跳过只表示「没验」，
  而发布批次不能把没验当成通过。
*/
const releaseMode = withBuild;

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const binDir = join(ROOT, "node_modules", ".bin");

/*
  并发闸。

  单次运行内探针是串行的，但两次运行可以重叠 —— 而工作树与开发库是共享的。重叠时
  探针会读到被另一个进程改到一半的源码或库，症状是「一批本来正常的探针集体变红」，
  读数的人会去查一个不存在的回归。2026-10-13 撞到过：一边 12 条红，另一边 8 条红，
  安静之后都是 0。

  锁文件放仓内（不是 /tmp）：/tmp 的路径可能被别的用户占走。

  创建用「临时文件 + link」发布完整内容：link 原子且已存在时失败，读者也不会看到
  半截内容（直接「先读再写」会在读与写之间留下窗口，两个进程都能进入）。
  持锁进程已不在时视为陈旧锁并接管。
*/
const LOCK_PATH = join(ROOT, ".preflight.lock");
const TAKEOVER_PATH = `${LOCK_PATH}.takeover`;

/*
  只给锁判据用：拿到锁后停留的毫秒数，确保并发进程能看到持锁窗口。
  生产路径不设置该环境变量。
*/
const LOCK_HOLD_ENV = "PREFLIGHT_TEST_LOCK_HOLD_MS";

function readLock() {
  try {
    const [pid, startedAt, host] = readFileSync(LOCK_PATH, "utf8").trim().split(/\s+/);
    return { pid: Number(pid), startedAt: startedAt ?? "", host: host ?? "" };
  } catch {
    return null;
  }
}

function readTakeover() {
  try {
    const [pid, at] = readFileSync(TAKEOVER_PATH, "utf8").trim().split(/\s+/);
    return { pid: Number(pid), at: Number(at) };
  } catch {
    return null;
  }
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM 说明进程在，只是不归当前用户管。
    return error.code === "EPERM";
  }
}

/** 原子发布一份完整内容的独占文件。已存在时返回 false，不覆盖。 */
function createExclusiveFile(path, content) {
  const temp = `${path}.${process.pid}.creating`;

  writeFileSync(temp, content);

  try {
    // 硬链接到目标路径：目标已存在时失败，内容是完整的。
    linkSync(temp, path);
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  } finally {
    try {
      unlinkSync(temp);
    } catch {
      /* 已经不在了就算了。 */
    }
  }
}

function rejectConcurrent(reason) {
  console.error(`\n${reason} —— 本次退出，不并发执行。`);
  console.error("两次重叠会让探针读到改到一半的源码或库，产出一批假红。");
  console.error(`确认该次已不在执行：删掉 ${LOCK_PATH} 再试。\n`);
  process.exit(2);
}

function acquireLock() {
  const content = `${process.pid} ${new Date().toISOString()} ${hostname()}\n`;

  if (createExclusiveFile(LOCK_PATH, content)) return;

  const held = readLock();

  if (held !== null && held.pid !== process.pid && processAlive(held.pid)) {
    rejectConcurrent(`已有一次在执行（pid ${held.pid}，起于 ${held.startedAt}）`);
  }

  /*
    陈旧锁接管之前先原子占住接管权：两个进程同时读到同一份陈旧锁时，只有一个能删锁
    并重建，另一个在此被挡住。接管权文件本身是残留（持有者已不在）时清掉重试一次。
  */
  if (!createExclusiveFile(TAKEOVER_PATH, `${process.pid} ${Date.now()}\n`)) {
    const taking = readTakeover();

    if (taking !== null && taking.pid !== process.pid && processAlive(taking.pid)) {
      rejectConcurrent(`另一个进程（pid ${taking.pid}）正在接管陈旧锁`);
    }

    try {
      unlinkSync(TAKEOVER_PATH);
    } catch {
      /* 已经不在了就算了。 */
    }

    if (!createExclusiveFile(TAKEOVER_PATH, `${process.pid} ${Date.now()}\n`)) {
      rejectConcurrent("接管陈旧锁的竞争失败");
    }
  }

  try {
    // 接管权在本进程手上，重新确认锁确实仍是陈旧的。
    const again = readLock();

    if (again !== null && again.pid !== process.pid && processAlive(again.pid)) {
      rejectConcurrent(`接管前锁已被 pid ${again.pid} 重新占用`);
    }

    if (again !== null) {
      console.log(`接管陈旧锁：pid ${again.pid} 已不在（起于 ${again.startedAt}）。`);
      try {
        unlinkSync(LOCK_PATH);
      } catch {
        /* 已经不在了就算了。 */
      }
    }

    if (!createExclusiveFile(LOCK_PATH, content)) {
      rejectConcurrent("接管陈旧锁时另一个进程抢先进入");
    }
  } finally {
    try {
      unlinkSync(TAKEOVER_PATH);
    } catch {
      /* 已经不在了就算了。 */
    }
  }
}

function releaseLock() {
  const held = readLock();

  if (held !== null && held.pid === process.pid) {
    try {
      unlinkSync(LOCK_PATH);
    } catch {
      /* 已经不在了就算了。 */
    }
  }
}

/** 一条被执行项的结果。汇总与退出码都只看此种记录。 */
const results = [];

/** 失败项的输出，收尾时打印尾部 —— 否则「失败了」一句对读的人毫无用处。 */
const failures = [];

function record(name, status, elapsed, reason = "", required = false) {
  results.push({ name, status, seconds: elapsed, reason, required });

  const mark = status === "passed" ? "通过" : status === "failed" ? "失败" : "跳过";
  const note = reason === "" ? "" : `（${reason}）`;
  console.log(`  [${elapsed.toFixed(1).padStart(6)}s] ${name.padEnd(38)} ${mark}${note}`);
}

function seconds(startedAt) {
  return (Date.now() - startedAt) / 1000;
}

function run(command, commandArgs, extraEnv = {}, timeoutMs = probeTimeoutMs) {
  return new Promise((resolvePromise) => {
    const child = execFile(
      command,
      commandArgs,
      {
        cwd: ROOT,
        timeout: timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
          ...extraEnv,
        },
      },
      (error, stdout, stderr) => {
        resolvePromise({
          exitCode: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          timedOut: Boolean(error?.killed),
          output: `${stdout}\n${stderr}`,
        });
      },
    );
    child.on("error", () => resolvePromise({ exitCode: 1, timedOut: false, output: "" }));
  });
}

/*
  探针自身不声明运行条件，按名字无法可靠区分。先按默认条件执行，
  只在输出里出现 server-only 字样时才带条件重试一次 —— 猜错的表现是「一条本来正常
  的探针常年红着」。
*/
const SERVER_ONLY_MARKER = /server-only|This module cannot be imported from a Client Component/;

async function runTsxProbe(file, spec) {
  const declared = spec.env ?? {};
  const first = await run(join(binDir, "tsx"), [join(ROOT, "scripts", file)], declared);

  if (first.exitCode !== 0 && SERVER_ONLY_MARKER.test(first.output)) {
    const retried = await run(join(binDir, "tsx"), [join(ROOT, "scripts", file)], {
      ...declared,
      NODE_OPTIONS: "--conditions=react-server",
    });
    return { ...retried, retried: true };
  }

  return first;
}

/*
  SQL 探针由 pg 驱动执行整份脚本。脚本自带 BEGIN/ROLLBACK，断言以 NOTICE 的
  PASS/FAIL 呈现；退出码按 NOTICE 里是否出现 FAIL 决定。
*/
async function runSqlProbe(file) {
  const url = process.env.DATABASE_URL ?? "";

  if (url === "") {
    return { exitCode: 1, timedOut: false, output: `缺少 DATABASE_URL，无法执行 ${file}` };
  }

  const { default: postgres } = await import("postgres");
  const notices = [];
  const sql = postgres(url, {
    max: 1,
    prepare: false,
    onnotice: (notice) => notices.push(String(notice.message ?? notice)),
  });

  try {
    await sql.unsafe(readFileSync(join(ROOT, "scripts", file), "utf8"));

    const output = notices.join("\n");
    const failed = /(^|\n).*\bFAIL\b/.test(output);

    return { exitCode: failed ? 1 : 0, timedOut: false, output };
  } catch (error) {
    return {
      exitCode: 1,
      timedOut: false,
      output: `${notices.join("\n")}\nERROR: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
}

/*
  脚本连同生命周期钩子一起展开：pre<名>、<名>、post<名>。

  pnpm run build 会自动带上 postbuild，而此前此处只执行了 build 一条文本 ——
  于是 preflight:release 的绿色不覆盖 postbuild（本仓里是 strip-standalone-env.mjs）。
  两条路看着一样、实际不一样，正是最容易被当成「验过了」的缺口。
*/
function scriptSteps(name) {
  const steps = [];

  if (typeof pkg.scripts?.[`pre${name}`] === "string") {
    steps.push(`pre${name}`);
  }
  steps.push(name);
  if (typeof pkg.scripts?.[`post${name}`] === "string") {
    steps.push(`post${name}`);
  }

  return steps;
}

/** 闸：直接执行 package.json 里的命令。 */
async function runScript(name) {
  const text = pkg.scripts?.[name];

  if (typeof text !== "string") {
    return { exitCode: 1, timedOut: false, output: `package.json 里找不到 ${name}` };
  }

  return run("/bin/sh", ["-c", text], { NODE_OPTIONS: process.env.NODE_OPTIONS ?? "" }, gateTimeoutMs);
}

function canConnect(host, port, timeoutMs = 800) {
  return new Promise((resolvePromise) => {
    const socket = createConnection({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolvePromise(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => done(true));
    socket.on("timeout", () => done(false));
    socket.on("error", () => done(false));
  });
}

/** 本机环境：决定哪些探针是可执行的、哪些要跳过。 */
async function detectEnvironment() {
  const url = process.env.DATABASE_URL ?? "";
  let host = "127.0.0.1";
  let port = 5433;

  if (url !== "") {
    try {
      const parsed = new URL(url);
      host = parsed.hostname;
      port = Number(parsed.port || "5432");
    } catch {
      /* 解析不了就按本地默认端口试。 */
    }
  }

  return {
    database: await canConnect(host, port),
    databaseWhere: `${host}:${port}`,
    s3: Boolean(
      process.env.CF_S3_DOMAIN
        && process.env.CF_SECRET_ID
        && process.env.CF_SECRET_KEY
        && process.env.S3_BUCKET
    ),
  };
}

async function main() {
  const manifest = validateManifest(join(ROOT, "scripts"));

  if (manifest.errors.length > 0) {
    console.error("测试清单不完整，拒绝执行：");
    for (const error of manifest.errors) console.error(`  - ${error}`);
    process.exit(1);
  }

  const environment = await detectEnvironment();

  const plan = [];

  if (!probeOnly) {
    for (const name of GATE_NAMES) {
      if (onlyFilter !== "" && !name.includes(onlyFilter)) {
        continue;
      }
      for (const step of scriptSteps(name)) {
        plan.push({ kind: "gate", name: step });
      }
    }
  }
  for (const { file, spec } of manifest.files) {
    if (onlyFilter !== "" && !file.includes(onlyFilter)) {
      continue;
    }
    plan.push({ kind: "probe", name: file, spec, requirement: spec.environment });
  }
  if (withBuild) {
    for (const step of scriptSteps("build")) {
      if (onlyFilter !== "" && !step.includes(onlyFilter)) {
        continue;
      }
      plan.push({ kind: "build", name: step });
    }
  }

  if (listOnly) {
    // --list 不执行任何东西，因此不取锁。
    console.log(`共 ${plan.length} 项：`);
    for (const item of plan) {
      const fields = item.kind === "probe"
        ? `\t${item.spec.runner}\t${item.spec.environment}\t${item.spec.writes}\t${item.spec.level}`
        : "";
      console.log(`  ${item.kind}\t${item.name}${fields}`);
    }
    if (manifest.excluded.length > 0) {
      console.log("\n明确排除：");
      for (const excluded of manifest.excluded) {
        console.log(`  ${excluded.file}（${excluded.reason}）`);
      }
    }
    if (manifest.warnings.length > 0) {
      console.log("\n按默认登记（未单列）：");
      for (const warning of manifest.warnings) console.log(`  ${warning}`);
    }
    console.log(`\n环境：数据库 ${environment.database ? "可用" : "不可用"}（${environment.databaseWhere}）、`
      + `对象存储凭据 ${environment.s3 ? "已配置" : "未配置"}、`
      + `生产凭据探针 ${withProduction ? "纳入" : "不纳入"}、`
      + `发布批次 ${releaseMode ? "是（必需项未执行会阻断）" : "否"}`);
    return;
  }

  acquireLock();
  process.on("exit", releaseLock);
  process.on("SIGINT", () => {
    releaseLock();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    releaseLock();
    process.exit(143);
  });

  const holdMs = Number(process.env[LOCK_HOLD_ENV] ?? "0");

  if (Number.isFinite(holdMs) && holdMs > 0) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, holdMs));
  }

  let gatesBlocked = false;

  for (const item of plan) {
    if (item.kind === "probe" && gatesBlocked) {
      record("探针批次", "skipped", 0, "十道闸未全过，探针未执行", releaseMode);
      break;
    }

    if (item.kind === "probe") {
      const missing = skipReason({
        requirement: item.requirement,
        environment,
        withProduction,
      });

      if (missing !== "") {
        record(item.name, "skipped", 0, missing, requiredFor(item.spec, releaseMode));
        continue;
      }

      const startedAt = Date.now();
      const result = item.spec.runner === "sql"
        ? await runSqlProbe(item.name)
        : await runTsxProbe(item.name, item.spec);
      const classified = classifyProbeResult(result);

      if (classified.status === "failed") {
        failures.push({ name: item.name, output: result.output });
      }

      record(item.name, classified.status, seconds(startedAt), classified.reason);
      continue;
    }

    const startedAt = Date.now();
    const result = await runScript(item.name);
    const failed = result.exitCode !== 0 || /(^|\n)\s*(✗|FAIL)/.test(result.output);
    const status = failed ? "failed" : "passed";

    record(item.name, status, seconds(startedAt), result.timedOut ? "超时" : "");

    if (status === "failed") {
      failures.push({ name: item.name, output: result.output });
    }
    if (status === "failed" && item.kind === "gate") {
      gatesBlocked = true;
    }
  }

  for (const failure of failures) {
    console.log(`\n── ${failure.name} 的输出尾部 ──`);
    const lines = failure.output.trimEnd().split("\n");
    for (const line of lines.slice(-20)) {
      console.log(`  ${line}`);
    }
  }

  const counts = tally(results);

  console.log("");
  console.log(summaryLine(counts));

  if (counts.blocked > 0) {
    console.log(`发布必需项有 ${counts.blocked} 项未执行 —— 发布批次不能视为通过。`);
  }

  process.exit(exitCodeFor(counts));
}

main();
