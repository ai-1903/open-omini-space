#!/usr/bin/env node
/**
 * 检查构建产物里是否存在 AI 模块的痕迹。
 *
 *   node scripts/check-ai-artifact.mjs               方向由 AI_MODULE 决定
 *   node scripts/check-ai-artifact.mjs --expect on   显式要求产物携带 AI 模块
 *   node scripts/check-ai-artifact.mjs --expect off  显式要求产物不含 AI 模块
 *   node scripts/check-ai-artifact.mjs --require      产物目录缺失时判为失败
 *
 * 两个方向都验：
 *
 *   关闭  路由清单里不得出现 AI 页面与 AI 端点；可执行产物里不得出现 AI 标志。
 *   携带  路由清单里必须有四条 AI 页面与 AI 端点；三个标志至少要出现一处。
 *
 * 判据落在「可执行产物」上：`.js`、`.html`、`.rsc`、`.json`。`source map` 不参与
 * 比对 —— 其内嵌原始源文件的全文，注释也在其中，把非 AI 文件里提到品牌名的注释算成
 * AI 痕迹只会逼着人改注释。二进制依赖同样不参与：四字母的品牌名在动态库里出现属于
 * 巧合，与本模块无关。
 *
 * 产物目录不存在时按「未执行」处理并退出 0（`--require` 改为失败）：`pnpm preflight`
 * 的闸在干净工作树上无产物可查，而发布批次应先构建再验。`postbuild` 会在每次构建
 * 之后自动执行本脚本，方向取自本次构建的环境变量。
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
};

const targetDir = option("--dir", ".next");
const requireArtifact = flag("--require");
const envModule = process.env.AI_MODULE === "1" ? "on" : "off";
const expect = option("--expect", envModule);

if (expect !== "on" && expect !== "off") {
  console.error(`--expect 只接受 on 或 off，收到：${expect}`);
  process.exit(1);
}

/** 参与比对的扩展名。 */
const SCANNED_SUFFIXES = [".js", ".html", ".rsc", ".json"];

/** 不参与比对的目录：构建缓存与追踪日志不是产物。 */
const SKIPPED_DIRS = new Set(["cache", "trace", "trace-build"]);

/**
 * AI 标志。
 *
 * `AI 页地址` 用后向断言收住尾巴：`/dashboard/air-data` 是另一个 App，前缀相同而
 * 与 AI 无关，按子串比对会误判为命中。
 */
const MARKERS = [
  { label: "/dashboard/ai", pattern: /\/dashboard\/ai(?![-a-z0-9])/ },
  { label: "DEAR AI", pattern: /DEAR AI/ },
  { label: "IRIX", pattern: /IRIX/ },
];

/** 携带 AI 模块时应当存在的路由。 */
const AI_ROUTES = [
  "/dashboard/ai",
  "/dashboard/ai/providers",
  "/dashboard/ai/features",
  "/dashboard/ai/data",
  "/api/dear-ai/image",
];

const findings = [];

function expectThat(ok, name, detail) {
  findings.push({ ok, name, detail });
}

/** 递归收集参与比对的产物文件。 */
function collectFiles(dir) {
  const found = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name)) continue;
      found.push(...collectFiles(join(dir, entry.name)));
      continue;
    }

    if (entry.isSymbolicLink()) continue;
    if (!SCANNED_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))) continue;

    found.push(join(dir, entry.name));
  }

  return found;
}

/** 路由清单里的地址。键是 `.../page` 或 `.../route`，值是 URL。 */
function readRouteManifest(dir) {
  const manifestPath = join(dir, "app-path-routes-manifest.json");
  const parsed = JSON.parse(readFileSync(manifestPath, "utf8"));

  return new Set(Object.values(parsed));
}

const artifactPath = join(ROOT, targetDir);

let artifactStat = null;

try {
  artifactStat = statSync(artifactPath);
} catch {
  artifactStat = null;
}

if (artifactStat === null || !artifactStat.isDirectory()) {
  console.log(
    `未执行：${targetDir} 不存在。先构建，再验产物（携带侧用 AI_MODULE=1 pnpm build）。`,
  );
  process.exit(requireArtifact ? 1 : 0);
}

const manifestPath = join(artifactPath, "app-path-routes-manifest.json");

if (!statSync(manifestPath, { throwIfNoEntry: false })) {
  console.error(`✗ ${targetDir} 里缺 app-path-routes-manifest.json，无法判定路由`);
  process.exit(1);
}

const routes = readRouteManifest(artifactPath);
const files = collectFiles(artifactPath);

/* 一、路由 */

if (expect === "off") {
  const leaked = [...routes].filter(
    (route) => route === "/dashboard/ai" || route.startsWith("/dashboard/ai/") || route.startsWith("/api/dear-ai"),
  );

  expectThat(
    leaked.length === 0,
    "路由清单不含 AI 页面与端点",
    `关闭态仍有 ${leaked.length} 条：${leaked.join("、")}`,
  );
} else {
  const missing = AI_ROUTES.filter((route) => !routes.has(route));

  expectThat(
    missing.length === 0,
    "路由清单含四条 AI 页面与 AI 端点",
    `缺少 ${missing.length} 条：${missing.join("、")}`,
  );
}

/* 二、标志 */

const hits = new Map(MARKERS.map((marker) => [marker.label, []]));

for (const file of files) {
  const text = readFileSync(file, "utf8");

  for (const marker of MARKERS) {
    if (marker.pattern.test(text)) hits.get(marker.label).push(relative(artifactPath, file));
  }
}

if (expect === "off") {
  for (const marker of MARKERS) {
    const found = hits.get(marker.label);
    const sample = found.slice(0, 5).join("、");

    expectThat(
      found.length === 0,
      `产物不含 ${marker.label}`,
      found.length === 0 ? "" : `${found.length} 个文件命中，例如 ${sample}`,
    );
  }
} else {
  for (const marker of MARKERS) {
    const found = hits.get(marker.label);

    expectThat(
      found.length > 0,
      `产物含 ${marker.label}`,
      found.length === 0 ? "携带 AI 模块的产物里应出现该标志，实际零命中" : "",
    );
  }
}

/* 三、汇总 */

const mode = expect === "on" ? "携带 AI 模块" : "不含 AI 模块";
const failed = findings.filter((item) => !item.ok);

console.log(`产物：${relative(ROOT, artifactPath) || targetDir}（${files.length} 个文件参与比对）`);
console.log(`方向：${mode}`);
console.log(`路由：${routes.size} 条`);

for (const item of findings) {
  if (item.ok) {
    console.log(`  ✓ ${item.name}`);
  } else {
    console.error(`  ✗ ${item.name}：${item.detail}`);
  }
}

console.log(
  failed.length === 0
    ? `\n${findings.length} 项全部通过\n`
    : `\n${failed.length}/${findings.length} 项不通过\n`,
);

process.exit(failed.length === 0 ? 0 : 1);
