#!/usr/bin/env node
/**
 * 构建档案注册表与接线的自检。
 *
 *   node scripts/check-build-profiles.mjs
 *   pnpm check:profiles
 *
 * 判据分三类，任一类不成立即退出码 1：
 *
 *   一、数据：每档都有 label、aiModule、reserved，三者取值合法；可用档位与预留档位
 *       不重叠，合起来覆盖全部档位。
 *   二、行为：resolveEditions 的四种结果（成立、冲突、预留、认不出）各有正面判据，
 *       另验去重与空输入；模块开关到 docker 参数的映射两侧都验一次。
 *   三、接线：两个打包脚本从注册表取开关并向 docker 传参；Dockerfile 与
 *       next.config.ts 各留一处接住；脚本里不再出现写死的档位表。
 *
 * 第三类取源码形状，理由与 scripts/check-ai-module.ts 相同：开关是构建期常量，
 * 未经 Next 构建的进程读不到注入值，行为层验不到。产物 grep 属于发布验收，
 * 本脚本不代替。
 *
 * 本脚本只用注册表导出的纯函数与源码文本，不启动 docker、不写文件。
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  AVAILABLE_EDITIONS,
  BUILD_PROFILES,
  EDITION_NAMES,
  RESERVED_EDITIONS,
  aiModuleBuildArg,
  resolveEditions,
} from "./build-profiles.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const source = (relative) => readFileSync(`${ROOT}${relative}`, "utf8");

const RELEASE = source("scripts/build-release.mjs");
const BUNDLE = source("scripts/build-install-bundle.mjs");
const DOCKERFILE = source("Dockerfile");
const NEXT_CONFIG = source("next.config.ts");
const PKG = JSON.parse(source("package.json"));
const PREFLIGHT = source("scripts/preflight.mjs");

const findings = [];

function expect(ok, name, detail) {
  findings.push({ ok, name, detail });
}

/* 数据：注册表自身的形状。 */

expect(EDITION_NAMES.length > 0, "注册表非空", `共 ${EDITION_NAMES.length} 档`);

for (const name of EDITION_NAMES) {
  const profile = BUILD_PROFILES[name];

  expect(
    typeof profile.label === "string" && profile.label.trim() !== "",
    `档位 ${name} 有中文名`,
    profile.label ?? "缺失",
  );
  expect(
    typeof profile.aiModule === "boolean",
    `档位 ${name} 的 aiModule 是布尔值`,
    String(profile.aiModule),
  );
  expect(
    typeof profile.reserved === "boolean",
    `档位 ${name} 的 reserved 是布尔值`,
    String(profile.reserved),
  );
}

/*
  正式版不含 AI 模块。与 Dockerfile 的 builder 层注释、next.config.ts 的稳定通道默认值
  同一条判据；三条若不一致，稳定通道打出来的包就会与清单声称的档位对不上。
*/
expect(
  BUILD_PROFILES.release.aiModule === false,
  "正式版不含 AI 模块",
  `release.aiModule=${BUILD_PROFILES.release.aiModule}`,
);

/*
  预留档位在启用前必须仍标记为预留。启用是多规格产物的正常动作，改 reserved 即可；
  该判据只防「档位已加进表、却被当成已启用」的静默放行。
*/
for (const name of ["team", "studio"]) {
  expect(
    BUILD_PROFILES[name]?.reserved === true,
    `预留档位 ${name} 仍标记为预留`,
    `reserved=${BUILD_PROFILES[name]?.reserved}`,
  );
}

const overlap = AVAILABLE_EDITIONS.filter((name) => RESERVED_EDITIONS.includes(name));
expect(overlap.length === 0, "可用与预留不重叠", overlap.join("、") || "无重叠");
expect(
  AVAILABLE_EDITIONS.length + RESERVED_EDITIONS.length === EDITION_NAMES.length,
  "可用与预留覆盖全部档位",
  `${AVAILABLE_EDITIONS.length} + ${RESERVED_EDITIONS.length} = ${EDITION_NAMES.length}`,
);

/* 行为：解析结果与参数映射。 */

const single = resolveEditions(["release"]);
expect(
  single.ok === true && single.aiModule === false && single.buildArg === "AI_MODULE=0",
  "成立：正式版解析为不携带 AI",
  JSON.stringify(single),
);

const pair = resolveEditions(["advanced", "special"]);
expect(
  pair.ok === true && pair.aiModule === true && pair.buildArg === "AI_MODULE=1",
  "成立：同档案的两档合并为一包",
  JSON.stringify(pair),
);

const conflict = resolveEditions(["release", "advanced"]);
expect(
  conflict.ok === false &&
    conflict.reason === "conflict" &&
    conflict.message.includes("AI_MODULE=0") &&
    conflict.message.includes("AI_MODULE=1") &&
    conflict.message.includes("--editions release"),
  "冲突：跨档案的档位被拒绝，并给出分两次打包的命令",
  conflict.message ?? "无文案",
);

/*
  默认档位即全部可用档位。正式版与其余档位的档案不同，故默认组合必须被拒绝。
  钉住的是「不带 --editions 时不会静默产出与档位不符的包」。
*/
const defaulted = resolveEditions(AVAILABLE_EDITIONS);
expect(
  defaulted.ok === false && defaulted.reason === "conflict",
  "默认组合（全部可用档位）被拒绝",
  JSON.stringify(defaulted.reason ?? defaulted),
);

for (const name of RESERVED_EDITIONS) {
  const reserved = resolveEditions([name]);
  expect(
    reserved.ok === false && reserved.reason === "reserved",
    `预留：${name} 可识别但拒绝打包`,
    reserved.message ?? "无文案",
  );
}

const unknown = resolveEditions(["nope"]);
expect(
  unknown.ok === false && unknown.reason === "unknown" && unknown.message.includes("release"),
  "认不出：未知档位被拒绝，并列出可用档位",
  unknown.message ?? "无文案",
);

const empty = resolveEditions([]);
expect(empty.ok === false && empty.reason === "empty", "空输入被拒绝", empty.message ?? "无文案");

const duplicated = resolveEditions(["release", "release"]);
expect(
  duplicated.ok === true && duplicated.editions.length === 1,
  "去重：重复档位只算一次",
  JSON.stringify(duplicated.editions),
);

/*
  模块开关到 docker 参数的映射。两侧都验：只验一侧时，一个恒为 "AI_MODULE=1" 的实现
  也能过。
*/
expect(aiModuleBuildArg(false) === "AI_MODULE=0", "映射：关闭侧", aiModuleBuildArg(false));
expect(aiModuleBuildArg(true) === "AI_MODULE=1", "映射：携带侧", aiModuleBuildArg(true));

/* 接线：两个脚本与两处构建期入口。 */

for (const [file, text] of [
  ["scripts/build-release.mjs", RELEASE],
  ["scripts/build-install-bundle.mjs", BUNDLE],
]) {
  expect(
    text.includes('from "./build-profiles.mjs"'),
    `${file} 从注册表取判据`,
    "导入语句",
  );
  expect(
    !/\[\s*"release"\s*,\s*"beta"/.test(text),
    `${file} 不含写死的档位表`,
    "写死的档位表会让新增一档要改两处",
  );
}

expect(RELEASE.includes("resolveEditions("), "发布包按注册表解析档位", "resolveEditions 调用");
expect(
  RELEASE.includes('args["build-channel"] === "insider"') && RELEASE.includes('? ["beta"]'),
  "发布包内测通道未传 --editions 时默认取 beta",
  "rawEditions 推导",
);
expect(RELEASE.includes("editions.buildArg"), "发布包把模块开关递给 docker", "buildArg 引用");
expect(
  RELEASE.includes('"--build-arg",\n      editions.buildArg'),
  "发布包在 docker build 上追加该参数",
  "stageFromImage",
);

expect(BUNDLE.includes("resolveEditions("), "安装包按注册表解析档位", "resolveEditions 调用");
expect(BUNDLE.includes("profile.buildArg"), "安装包把模块开关递给 docker", "buildArg 引用");
/*
  安装包的默认档位由构建通道推导。内测通道原本按通道默认值携带 AI 模块，若默认一刀切
  为 release，内测安装包会静默丢掉该模块。
*/
expect(
  BUNDLE.includes('args["build-channel"] === "insider" ? "beta" : "release"'),
  "安装包默认档位随构建通道：内测取 beta，其余取 release",
  "文件头与 DEFAULTS 之上",
);
expect(
  BUNDLE.includes('"--build-arg",\n    profile.buildArg'),
  "安装包在 buildx build 上追加该参数",
  "buildSiteImage",
);

expect(
  DOCKERFILE.includes("ARG AI_MODULE") && DOCKERFILE.includes("ARG APP_CHANNEL"),
  "Dockerfile 接住两个构建参数",
  "builder 层",
);
expect(NEXT_CONFIG.includes("process.env.AI_MODULE"), "next.config.ts 注入 AI 模块开关", "env 段");

expect(
  typeof PKG.scripts?.["check:profiles"] === "string",
  "package.json 登记 check:profiles",
  PKG.scripts?.["check:profiles"] ?? "缺失",
);
expect(
  PREFLIGHT.includes('"check:profiles"'),
  "preflight 把本自检列为闸",
  "GATE_NAMES",
);

/* 读数。 */

const failed = findings.filter((finding) => !finding.ok);

for (const finding of findings) {
  console.log(`${finding.ok ? "✓" : "✗"} ${finding.name}  ${finding.detail}`);
}

console.log("");

if (failed.length > 0) {
  console.error(`构建档案自检未通过：${failed.length} 条`);
  process.exit(1);
}

console.log(`构建档案自检通过：${findings.length} 条`);
