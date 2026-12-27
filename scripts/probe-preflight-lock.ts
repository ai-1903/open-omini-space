/**
 * preflight 并发锁的判据（E08）。
 *
 * 运行：
 *
 *   tsx scripts/probe-preflight-lock.ts
 *
 * 为什么不在 preflight 的测试清单里：本脚本会启动真实的 preflight 进程，在 preflight
 * 批次内嵌套执行时，子进程会把父进程的锁当成「已有一次在执行」而退出 2。
 *
 * 三段判据：
 *
 * 1. 确定性交错：从 `scripts/preflight.mjs` 提取真实的 `acquireLock`，用替身文件系统
 *    在「A 发布锁之前」插入 B 的完整申请，两者只能有一个进入。
 * 2. 真实多进程：两个 preflight 同时启动，只有一个进入，另一个退出 2。
 * 3. 陈旧锁接管：锁里写一个已不存在的 pid，下一次运行应当接管并正常结束。
 *
 * 不连库、不启动开发服务；使用只读、离线的 `probe-changelog-toc` 作为批次内容。
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.join(import.meta.dirname, "..");
const LOCK_PATH = path.join(ROOT, ".preflight.lock");
const PREFLIGHT = path.join(ROOT, "scripts/preflight.mjs");

const require = createRequire(path.join(ROOT, "package.json"));
const ts = require("typescript") as typeof import("typescript");

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok    ${label}`);
    return;
  }

  failures.push(`${label}${detail === "" ? "" : ` — ${detail}`}`);
  console.log(`  FAIL  ${label}${detail === "" ? "" : ` — ${detail}`}`);
}

function section(title: string) {
  console.log(`\n${title}`);
}

function exists(file: string): boolean {
  try {
    readFileSync(file);
    return true;
  } catch {
    return false;
  }
}

function readLockPid(): number | null {
  try {
    return Number(readFileSync(LOCK_PATH, "utf8").trim().split(/\s+/)[0]);
  } catch {
    return null;
  }
}

function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** 清理本脚本可能留下的锁文件与临时文件。 */
function cleanupLocks() {
  for (const name of readdirSync(ROOT)) {
    if (!name.startsWith(".preflight.lock")) continue;

    try {
      unlinkSync(path.join(ROOT, name));
    } catch {
      /* 已经不在了就算了。 */
    }
  }
}

class ExitError extends Error {}

/**
 * 提取 preflight 里的全部函数声明，放进一个替身文件系统上下文里。
 *
 * 只调用 `acquireLock`，其余函数声明只是让引用解析得到。
 */
function lockContext(options: {
  pid: number;
  files: Map<string, string>;
  onWrite: () => void;
}): { acquireLock: () => void; releaseLock: () => void } {
  const sourceText = readFileSync(PREFLIGHT, "utf8");
  const source = ts.createSourceFile(PREFLIGHT, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const declarations = source.statements.filter((node) => ts.isFunctionDeclaration(node));
  const code = ts.transpileModule(declarations.map((node) => node.getText(source)).join("\n"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const files = options.files;
  const fsError = (code: string) => Object.assign(new Error(code), { code });

  const context = vm.createContext({
    exports: {},
    console: { log() {}, warn() {}, error() {} },
    LOCK_PATH: "/isolated/.preflight.lock",
    TAKEOVER_PATH: "/isolated/.preflight.lock.takeover",
    hostname: () => "isolated-host",
    processAlive: () => true,
    process: {
      pid: options.pid,
      env: {},
      /* 两个替身进程都算活着：判据要验的是「看得到活锁时必须拒绝」。 */
      kill: () => true,
      exit(exitCode: number): never {
        throw new ExitError(`exit ${exitCode}`);
      },
    },
    writeFileSync(file: string, content: string) {
      options.onWrite();
      files.set(file, String(content));
    },
    linkSync(from: string, to: string) {
      options.onWrite();

      if (files.has(to)) throw fsError("EEXIST");
      files.set(to, files.get(from) ?? "");
    },
    readFileSync(file: string) {
      if (!files.has(file)) throw fsError("ENOENT");
      return files.get(file);
    },
    unlinkSync(file: string) {
      if (!files.has(file)) throw fsError("ENOENT");
      files.delete(file);
    },
  });

  vm.runInContext(code, context, { filename: PREFLIGHT });

  return context as unknown as { acquireLock: () => void; releaseLock: () => void };
}

/** 第一段：确定性交错，两者只能进入一个。 */
function assertDeterministicInterleaving() {
  section("一、确定性交错：两个进程同时申请时只有一个进入");

  const files = new Map<string, string>();
  const accepted: number[] = [];
  const rejected: number[] = [];
  let interleaved = false;
  let second: { acquireLock: () => void } | null = null;

  const first = lockContext({
    pid: 1001,
    files,
    onWrite: () => {
      if (interleaved || second === null) return;
      interleaved = true;
      // 在第一个进程发布锁之前，插入第二个进程的完整申请。
      try {
        second.acquireLock();
        accepted.push(1002);
      } catch (error) {
        if (!(error instanceof ExitError)) throw error;
        rejected.push(1002);
      }
    },
  });

  second = lockContext({
    pid: 1002,
    files,
    onWrite: () => {},
  });

  try {
    first.acquireLock();
    accepted.push(1001);
  } catch (error) {
    if (!(error instanceof ExitError)) throw error;
    rejected.push(1001);
  }

  check("交错发生后只有 1 个进程进入", accepted.length === 1, `进入=${JSON.stringify(accepted)} 退出=${JSON.stringify(rejected)}`);
  check("另一个进程以退出码 2 拒绝", rejected.length === 1, `退出=${JSON.stringify(rejected)}`);
}

/** 第二段：真实多进程同时启动。 */
function runPreflight(): Promise<{ code: number; output: string }> {
  return new Promise((resolvePromise) => {
    /*
      子进程不继承 NODE_OPTIONS：本判据可能带 react-server 条件运行，该条件会
      让子 preflight 里走客户端渲染的探针（react-dom/server）加载失败。判据验的是锁，
      不是运行条件；两种调用方式都应得到同一结果。
    */
    const env = { ...process.env };
    delete env.NODE_OPTIONS;

    const child = spawn(process.execPath, [PREFLIGHT, "--probe-only", "--only", "probe-changelog-toc"], {
      cwd: ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on("close", (code) => resolvePromise({ code: code ?? 1, output }));
    child.on("error", () => resolvePromise({ code: 1, output: "" }));
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForLock(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (exists(LOCK_PATH)) return true;
    await sleep(10);
  }

  return false;
}

/** 第二段：真实多进程同时启动只能一个进入。 */
async function assertRealConcurrency() {
  section("二、真实多进程：同时启动的两个 preflight 只有一个进入");

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    cleanupLocks();

    const firstPromise = runPreflight();
    const seen = await waitForLock(15_000);

    if (!seen) {
      check("第一个进程拿到了锁", false, "等待锁文件超时");
      await firstPromise;
      return;
    }

    const secondPromise = runPreflight();
    const [first, second] = await Promise.all([firstPromise, secondPromise]);

    if (first.code === 0 && second.code === 2) {
      check("同时启动时只有一个进入（另一个退出 2）", true);
      check("被拒绝的一次给出不并发执行的说明", second.output.includes("不并发执行"), second.output.slice(-200));
      return;
    }

    if (attempt === 2) {
      check(
        "同时启动时只有一个进入（另一个退出 2）",
        false,
        `first=${first.code} second=${second.code}`,
      );
    }
  }
}

/** 第三段：陈旧锁接管。 */
async function assertStaleTakeover() {
  section("三、陈旧锁接管");

  cleanupLocks();

  const deadPid = 999_999;
  check("选用的 pid 确实不活着", processAlive(deadPid) === false, `pid=${deadPid}`);

  writeFileSync(LOCK_PATH, `${deadPid} 2026-01-01T00:00:00.000Z isolated-host\n`);

  const result = await runPreflight();

  check("持有者已不在时能接管并正常结束", result.code === 0, `code=${result.code}`);
  check("接管时打印了接管说明", result.output.includes("接管陈旧锁"), result.output.slice(-300));
  check("结束后锁被释放", !exists(LOCK_PATH));
}

async function main() {
  const heldPid = readLockPid();

  if (heldPid !== null && processAlive(heldPid)) {
    console.log(`[未执行] 已有 preflight 在执行（pid ${heldPid}），锁判据不能在并发状态下运行。`);
    process.exit(2);
  }

  cleanupLocks();

  try {
    assertDeterministicInterleaving();
    await assertRealConcurrency();
    await assertStaleTakeover();
  } finally {
    cleanupLocks();
  }
}

let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("探针在打印结果之前就退出了，按失败处理。");
  process.exitCode = 1;
});

main()
  .then(() => {
    reported = true;
    console.log(`\n锁判据：${passed} 条通过，${failures.length} 条失败。`);
    if (failures.length > 0) {
      for (const failure of failures) console.log(`  FAIL  ${failure}`);
      process.exitCode = 1;
    }
  })
  .catch((error) => {
    reported = true;
    console.error("判据脚本内部出错：", error);
    process.exitCode = 1;
  });
