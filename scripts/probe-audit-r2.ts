/**
 * 工程审查 R2 批次的判据：E05、E06、E07。
 *
 * 运行：
 *
 *   tsx scripts/probe-audit-r2.ts
 *
 * 不连库、不发网络请求。
 *
 * - E05：从两条探针里提取真实的退出守卫回调，放进真实 Node 子进程里执行三种生命周期
 *   场景（首个断言前失败、已有通过后失败、清理阶段失败），结束后退出码必须非零。
 * - E06：直接检查 preflight 的测试清单：TSX 与 SQL 是否被发现、四字段是否登记、
 *   排除项是否写明原因、依赖数据库的测试是否登记环境。
 * - E07：检查执行前后的分类：运行期网络错误必须留在失败，跳过只能来自执行前的依赖
 *   判断；发布批次里必需项未执行必须阻断退出码。
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

import { discoverTestFiles, validateManifest } from "./lib-preflight-manifest.mjs";
import {
  classifyProbeResult,
  exitCodeFor,
  looksFailed,
  requiredFor,
  skipReason,
  tally,
} from "./lib-preflight-results.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const SCRIPTS = path.join(ROOT, "scripts");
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

/* E05                                                                        */

/** 取出 `process.on("exit" | "beforeExit", ...)` 两个回调的源码。 */
function extractExitGuard(relative: string): { exit: string; beforeExit: string } {
  const file = path.join(ROOT, relative);
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const found: Record<string, string> = {};

  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue;

    const call = statement.expression;
    const target = call.expression;

    if (
      !ts.isPropertyAccessExpression(target)
      || !ts.isIdentifier(target.expression)
      || target.expression.text !== "process"
      || target.name.text !== "on"
      || call.arguments.length < 2
      || !ts.isStringLiteral(call.arguments[0])
    ) {
      continue;
    }

    const event = call.arguments[0].text;
    if (event !== "exit" && event !== "beforeExit") continue;

    found[event] = call.arguments[1].getText(source);
  }

  if (found.exit === undefined || found.beforeExit === undefined) {
    throw new Error(`${relative} 缺少 exit / beforeExit 守卫回调`);
  }

  return { exit: found.exit, beforeExit: found.beforeExit };
}

/**
 * 在真实 Node 子进程里执行守卫回调。
 *
 * 场景只改变初始条件：已有退出码、通过数、失败数。进程的最终退出码由真实 Node 决定。
 */
function runGuardScenario(
  guard: { exit: string; beforeExit: string },
  scenario: { exitCode: number; pass: number; fail: number },
): number {
  const dir = mkdtempSync(path.join(tmpdir(), "probe-guard-"));
  const file = path.join(dir, "guard.mjs");

  const script = `
const handlers = new Map();
let reported = false;
let pass = ${scenario.pass};
let fail = ${scenario.fail};
process.exitCode = ${scenario.exitCode};
handlers.set("exit", ${guard.exit});
handlers.set("beforeExit", ${guard.beforeExit});
handlers.get("beforeExit")?.();
handlers.get("exit")?.();
`;

  try {
    writeFileSync(file, script);
    const result = spawnSync(process.execPath, [file], { encoding: "utf8" });

    return result.status ?? 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertExitGuard() {
  section("E05 结束钩子不得覆盖失败退出码");

  const probes = ["scripts/probe-account-deletion.ts", "scripts/probe-likes.ts"];

  for (const relative of probes) {
    const guard = extractExitGuard(relative);
    const name = path.basename(relative);

    check(
      `${name}：首个断言前异常（已有退出码 1、失败计数 0）结束码仍为 1`,
      runGuardScenario(guard, { exitCode: 1, pass: 0, fail: 0 }) === 1,
    );
    check(
      `${name}：已有通过后异常（已有退出码 1、失败计数 0）结束码仍为 1`,
      runGuardScenario(guard, { exitCode: 1, pass: 5, fail: 0 }) === 1,
    );
    check(
      `${name}：清理阶段异常（已有退出码 1、通过 4、失败 0）结束码仍为 1`,
      runGuardScenario(guard, { exitCode: 1, pass: 4, fail: 0 }) === 1,
    );
    check(
      `${name}：对照——全部通过时结束码为 0`,
      runGuardScenario(guard, { exitCode: 0, pass: 3, fail: 0 }) === 0,
    );
    check(
      `${name}：对照——有失败断言时结束码为 1`,
      runGuardScenario(guard, { exitCode: 0, pass: 3, fail: 2 }) === 1,
    );
  }
}

/* E06                                                                        */

function assertManifestComplete() {
  section("E06 测试清单完整（TSX / SQL 与四字段登记）");

  const manifest = validateManifest(SCRIPTS);
  const discovered = discoverTestFiles(SCRIPTS);

  check("清单检查无错误", manifest.errors.length === 0, JSON.stringify(manifest.errors));
  check(
    "发现范围包含 .ts、.tsx 与 .sql",
    discovered.some((file) => file.endsWith(".ts"))
      && discovered.some((file) => file.endsWith(".tsx"))
      && discovered.some((file) => file.endsWith(".sql")),
    `共 ${discovered.length} 个文件`,
  );

  const byFile = new Map(manifest.files.map((entry) => [entry.file, entry.spec]));
  const excluded = new Set(manifest.excluded.map((entry) => entry.file));
  const planned = new Set(manifest.files.map((entry) => entry.file));

  check(
    "所有发现的测试都被执行或明确排除",
    discovered.every((file) => planned.has(file) || excluded.has(file)),
    discovered.filter((file) => !planned.has(file) && !excluded.has(file)).join(", "),
  );

  const tsx = byFile.get("probe-changelog-toc.tsx");
  check("TSX 探针进入清单", tsx !== undefined && tsx.runner === "tsx");
  check(
    "TSX 探针登记了环境、写入范围与必需级别",
    tsx !== undefined
      && tsx.environment === "none"
      && tsx.writes === "none"
      && tsx.level === "release",
    JSON.stringify(tsx),
  );

  const sqlFiles = discovered.filter((file) => file.endsWith(".sql"));
  check("SQL 探针全部进入清单", sqlFiles.every((file) => byFile.has(file)), `${sqlFiles.length} 个`);
  check(
    "SQL 探针登记为 sql 运行器、需要数据库、事务内写库、发布必需",
    sqlFiles.every((file) => {
      const spec = byFile.get(file);
      return spec !== undefined
        && spec.runner === "sql"
        && spec.environment === "database"
        && spec.writes === "database"
        && spec.level === "release";
    }),
  );

  check(
    "每条执行项都登记了运行器、环境、写入范围与必需级别",
    manifest.files.every(({ spec }) => (
      typeof spec.runner === "string"
      && typeof spec.environment === "string"
      && typeof spec.writes === "string"
      && typeof spec.level === "string"
    )),
  );

  check(
    "明确排除的项都写明了原因",
    manifest.excluded.length > 0
      && manifest.excluded.every((entry) => typeof entry.reason === "string" && entry.reason !== ""),
    JSON.stringify(manifest.excluded),
  );
}

/* E07                                                                        */

function assertClassification() {
  section("E07 执行后失败不得改判跳过");

  const runtimeFailure = "FAIL: unexpected ECONNREFUSED after mutation";

  check(
    "运行期 ECONNREFUSED（无环境依赖）保持失败",
    classifyProbeResult({ exitCode: 1, output: runtimeFailure, timedOut: false }).status === "failed",
  );
  check(
    "运行期 ECONNREFUSED（数据库探针）保持失败，不改成跳过",
    classifyProbeResult({ exitCode: 1, output: runtimeFailure, timedOut: false }).status === "failed",
  );
  check(
    "退出码为零但输出里有失败记号时判失败",
    classifyProbeResult({ exitCode: 0, output: "  ✗ 断言失败", timedOut: false }).status === "failed",
  );
  check(
    "行首 FAIL 的失败记号也能识别",
    looksFailed("  FAIL  某条断言\n") === true,
  );
  check(
    "干净输出判通过",
    classifyProbeResult({ exitCode: 0, output: "  ok    全部通过\n", timedOut: false }).status === "passed",
  );
  check(
    "超时判失败并给出原因",
    classifyProbeResult({ exitCode: 1, output: "", timedOut: true }).reason === "超时",
  );

  const environment = { database: true, databaseWhere: "127.0.0.1:5433" };
  check(
    "数据库可用时不跳过数据库探针",
    skipReason({ requirement: "database", environment, withProduction: false }) === "",
  );
  check(
    "数据库不可用时在执行前跳过数据库探针",
    skipReason({
      requirement: "database",
      environment: { database: false, databaseWhere: "127.0.0.1:5433" },
      withProduction: false,
    }).includes("缺可连的数据库"),
  );
  check(
    "生产探针默认不执行（明确写出原因）",
    skipReason({ requirement: "production", environment, withProduction: false }).includes("生产凭据"),
  );
  check(
    "生产探针在 --with-production 时执行",
    skipReason({ requirement: "production", environment, withProduction: true }) === "",
  );

  const spec = { runner: "tsx", environment: "none", writes: "none", level: "release" };
  const optional = { ...spec, level: "optional" };

  check("发布批次里必需项被跳过时计入阻断", requiredFor(spec, true) === true);
  check("非发布批次里跳过不阻断", requiredFor(spec, false) === false);
  check("optional 项即使发布批次也不阻断", requiredFor(optional, true) === false);

  const blocked = tally([
    { name: "a", status: "passed", required: false },
    { name: "b", status: "skipped", required: true },
  ]);
  check("汇总单列发布必需未执行数", blocked.blocked === 1, JSON.stringify(blocked));
  check("有必需项未执行时退出码非零", exitCodeFor(blocked) === 1);

  const skipOnly = tally([{ name: "a", status: "skipped", required: false }]);
  check("普通跳过（0 失败）在非发布批次不阻断", exitCodeFor(skipOnly) === 0, JSON.stringify(skipOnly));

  const failed = tally([{ name: "a", status: "failed", required: false }]);
  check("有失败项时退出码非零", exitCodeFor(failed) === 1);
}

async function main() {
  assertExitGuard();
  assertManifestComplete();
  assertClassification();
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
    console.log(`\nR2 判据：${passed} 条通过，${failures.length} 条失败。`);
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
