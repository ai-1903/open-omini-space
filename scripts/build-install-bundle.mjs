#!/usr/bin/env node
/**
 * 攒一个可以直接发给站主的安装包。
 *
 *   node scripts/build-install-bundle.mjs
 *   node scripts/build-install-bundle.mjs --os-platform linux --arch x86-64
 *   node scripts/build-install-bundle.mjs --os-platform osx --arch ARM64
 *   node scripts/build-install-bundle.mjs --edition education
 *   node scripts/build-install-bundle.mjs --dry-run   只打印包名与关键参数，不碰 docker
 *
 * 档位（--edition）默认 release。档位到模块开关的映射只有一处：
 * scripts/build-profiles.mjs。本脚本按解析结果向 docker 传 --build-arg AI_MODULE=0|1，
 * 不再让开关由通道默认值决定 —— 稳定通道打教育版时，通道默认关闭 AI 模块。
 * 包名不因档位而变（沿用既有形状）；同一构建号打两个档位会撞同名产物，脚本按
 * 「同一构建号重复出包」拒绝，需先递增构建号，或显式加 --force。
 *
 * 产物落在 .dist-install/ 下三个文件：
 *
 *   icerya-space-install-<版本>-<构建号>-<平台>.tar        包体
 *   icerya-space-install-<版本>-<构建号>-<平台>.tar.sha256 包体校验值
 *   icerya-space-install-<版本>-<构建号>-<平台>.json       记录，留档用
 *
 * 与 build-release.mjs 的分工：后者产出发给更新服务器的增量包，只有站点代码树，由
 * 应用内更新装上；本脚本产出首次安装用的完整包，含两个容器镜像与一个安装脚本，目标
 * 机器上无 Node、无源码。
 *
 * 为什么用普通 tar 而不是 tar.gz：实测站点镜像 docker save 出来 88.0 MB，再
 * gzip -6 是 87.5 MB，只省 0.6%。原因是本机 daemon 用 containerd 快照器，导出的
 * 是已压缩的 OCI 布局，外层再压一遍无可压的内容。完整性靠包内 manifest.env 的
 * 逐文件 sha256，不靠压缩。
 *
 * 为什么清单是 KEY=value 而不是 JSON：安装脚本要读取该文件，而目标机器上无 node、
 * 无 jq。用 sed 去抠 JSON 太脆，改成 KEY=value 之后 shell 直接读。JSON 版本仍然
 * 产出，是给人看的留档。
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

import { AVAILABLE_EDITIONS, resolveEditions } from "./build-profiles.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const BUILD_CHANNELS = ["stable", "insider"];

/*
  迁移号取自 drizzle/meta/_journal.json 的最后一个 idx。

  此前是纯 CLI 参数、默认 0：任何调用方忘了传，包名里就是 _0_，而 0 看起来像个
  正常值，运维按号取包就会取错。默认值必须能由脚本算出，覆盖权仍留给 --migration。
*/
function deriveMigration() {
  try {
    const journal = JSON.parse(
      readFileSync(join(ROOT, "drizzle/meta/_journal.json"), "utf8"),
    );
    const entries = Array.isArray(journal.entries) ? journal.entries : [];
    const last = entries.at(-1);
    return last && Number.isInteger(last.idx) ? last.idx : null;
  } catch {
    return null;
  }
}

/*
  从 journal 读出全部迁移号，供「传入值必须等于最新一号」的校验使用。

  判据取自真实的迁移集，而不是写死的上下限：迁移继续往上加时，此处不必修改。
*/
function journalMigrationIdxs() {
  try {
    const journal = JSON.parse(
      readFileSync(join(ROOT, "drizzle/meta/_journal.json"), "utf8"),
    );
    const entries = Array.isArray(journal.entries) ? journal.entries : [];

    return entries.map((item) => item?.idx).filter(Number.isInteger);
  } catch {
    return null;
  }
}

const DEFAULTS = {
  // 包名里的字段：产品代号_发布渠道_版本号_构建号_数据库迁移号_应用平台_架构。
  // 与 build-release.mjs 同一套，由 icerya-bundle 在打包前问出来。
  // 没给就按 icerya-package 的判据推导，位置见下。
  "release-channel": null,
  "os-platform": "linux",
  arch: "x86-64",
  // 迁移号默认从 drizzle 的 journal 推导，见 deriveMigration()；--migration 只用于覆盖。
  migration: null,
  "build-channel": "stable",
  /*
    档位。只决定模块开关，不改包名；见 scripts/build-profiles.mjs。
    默认由构建通道推导，见下方：内测取 beta，其余取 release。推导保证「不传 --edition
    时产物与改动之前一致」—— 内测通道原本按通道默认值携带 AI 模块。
  */
  edition: null,
  out: ".dist-install",
  build: null,
  version: null,
  "for-internal-testing": false,
  force: false,
  "no-clean": false,
  "skip-build": false,
  "classic-archive": false,
  // 只推导参数并打印，随后退出；不执行任何 docker 命令。见下方 --dry-run 一段。
  "dry-run": false,
};

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { ...DEFAULTS };
  const bools = new Set([
    "for-internal-testing",
    "force",
    "no-clean",
    "skip-build",
    "classic-archive",
    "dry-run",
  ]);
  const takesValue = new Set([
    "release-channel",
    "os-platform",
    "arch",
    "migration",
    "build-channel",
    "edition",
    "out",
    "build",
    "version",
  ]);

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (!token.startsWith("--")) {
      fail(`不认识的参数：${token}`);
    }

    const name = token.slice(2);

    if (bools.has(name)) {
      args[name] = true;
      continue;
    }

    if (takesValue.has(name)) {
      const value = argv[i + 1];

      if (value === undefined || value.startsWith("--")) {
        fail(`--${name} 需要一个值。`);
      }

      args[name] = value;
      i += 1;
      continue;
    }

    fail(`不认识的参数：${token}`);
  }

  return args;
}

function run(command, commandArgs, options = {}) {
  return execFileSync(command, commandArgs, {
    cwd: ROOT,
    stdio: options.stdio ?? (options.quiet ? ["ignore", "pipe", "inherit"] : "inherit"),
    encoding: "utf8",
    env: options.env ?? process.env,
  });
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** 上游 digest 里出现空格或井号会破坏 KEY=value 的解析。 */
function oneToken(value) {
  return String(value).replace(/[\s#]/g, "") || "unknown";
}

const args = parseArgs(process.argv.slice(2));

if (!BUILD_CHANNELS.includes(args["build-channel"])) {
  fail(
    `--build-channel 只能是 ${BUILD_CHANNELS.join(" / ")}，收到的是 ${args["build-channel"]}。`,
  );
}

/*
  `release-channel` 是包名里的一段，与 `--build-channel`（决定产物内容）不是一回事。
  判据取自 `~/bin/icerya-package` 的 `default_release_channel()`：内测为预览（preview），
  其余为发行版（stable-rel）。下载包只有 stable 与 insider 两个通道，因此只有两支。

  此前默认写死 stable-rel，导致内测包与发行版包同名：两份内容不同的包落在同一目录、
  互相覆盖，而只比较文件名无法分辨。同一缺陷在 build-release.mjs 中已先修正，此处遗漏。
  显式传入 --release-channel 时保持原值。
*/
if (args["release-channel"] === null) {
  args["release-channel"] = args["build-channel"] === "insider" ? "preview" : "stable-rel";
}

/*
  内测产物在未激活时全站 403。把此类包发给站主，症状是装上之后什么都打不开，而
  安装过程一路正常。所以要求显式再确认一次。
*/
if (args["build-channel"] === "insider" && !args["for-internal-testing"]) {
  fail(
    "内测通道的产物在激活之前全站返回 403。\n" +
      "发给站主的是内测包时，装上之后站点无法访问。\n" +
      "确实要打内测包请再加 --for-internal-testing。",
  );
}

if (args["skip-build"] && args["classic-archive"]) {
  fail("--skip-build 与 --classic-archive 不能一起用：后者改变的是构建的产出形式。");
}

/*
  档位。未显式给出时按构建通道推导：内测取 beta，其余取 release。

  推导的理由是行为不变。正式通道的产物原本按通道默认值剔除 AI 模块，内测通道原本
  携带；若默认一刀切为 release，内测安装包会静默丢掉 AI 模块，而安装过程一路正常。
*/
if (args.edition === null) {
  args.edition = args["build-channel"] === "insider" ? "beta" : "release";
}

/*
  档位解析。映射只有一处：scripts/build-profiles.mjs。认不出、预留未启用、以及解析
  结果不成立的档位在此拒绝，并原样转述注册表给出的文案。
*/
const editionName = args.edition.trim();
const profile = resolveEditions(editionName === "" ? [] : [editionName]);

if (!profile.ok) {
  fail(`${profile.message}\n可用档位：${AVAILABLE_EDITIONS.join(" / ")}。`);
}

/*
  `--skip-build` 复用已有镜像，而镜像里的模块开关无法从外部确认：镜像 tag 只带版本、
  构建号与通道，不带档位。需要携带 AI 模块的档位因此拒绝复用，避免打出一个声称供给
  教育版、实际与正式版内容相同的包。重建时 buildx 会命中缓存，代价很小。
*/
if (args["skip-build"] && profile.aiModule) {
  fail(
    `--skip-build 复用的镜像 tag 不含档位，无法确认镜像里是否携带 AI 模块。\n` +
      `${editionName} 需要携带 AI 模块，请去掉 --skip-build 重新构建（缓存命中，耗时很短）。`,
  );
}

/*
  迁移号：不传 --migration 时从 journal 推导；传了就以传入为准（仍可覆盖）。
*/
const derivedMigration = deriveMigration();
const journalIdxs = journalMigrationIdxs();
if (args.migration === null || args.migration === undefined) {
  if (derivedMigration === null) {
    fail("没能从 drizzle/meta/_journal.json 读出迁移号；请显式传 --migration。");
  }
  args.migration = derivedMigration;
} else {
  const parsedMigration = Number(args.migration);
  if (!Number.isInteger(parsedMigration)) {
    fail(`--migration 只能是整数，收到的是 ${args.migration}。`);
  }
  /*
    判据：传入的号必须等于 journal 里最新的一号。

    只判「非负整数」会放行 0，而 0 是 journal 最早的一号，作为「本次携带的
    迁移号」已经陈旧。放行 0 会产出 `_0_` 形式的包名，运维按号取包时取错，
    而文件名上看不出异常（此前出过一次）。

    判「落在 min 与 max 之间」同样无效：min 本身即 0。

    覆盖权仍然保留，但只能覆盖为当前最新的一号。
  */
  if (journalIdxs !== null && journalIdxs.length > 0) {
    const latest = Math.max(...journalIdxs);
    if (parsedMigration !== latest) {
      fail(
        `--migration 与仓库里的迁移集不符：收到 ${parsedMigration}，` +
          `而 drizzle/meta/_journal.json 里最新的一号是 ${latest}。` +
          "不传该参数时由脚本推导。",
      );
    }
  }
  args.migration = parsedMigration;
}

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const buildFile = JSON.parse(readFileSync(join(ROOT, "build.json"), "utf8"));

const version = args.version ?? pkg.version;
const build = args.build ?? String(buildFile.internalBuildId);
/*
  目标系统与镜像平台是两个概念，必须分开算。

  包要装到哪一种机器上（目标系统），与包里的镜像能在哪个平台上运行，
  回答的并非同一个问题：

    目标系统   装完之后用户在哪种机器上使用站点。macOS 上是 darwin。
    镜像平台   容器运行时。macOS 上的 Docker 运行于自身的 Linux 虚拟机内，
               所以面向 macOS 的包，里面装的仍然是 linux/arm64 的镜像。

  合并成一个「系统/架构」来算的话，osx 会得出 darwin/arm64，而 docker 不存在
  该平台，docker pull --platform 与 buildx --platform 都会当场失败。报出来的
  是一句 docker 的平台错误，指向镜像仓库，而不是真正出问题的代码。

  两个值各自的去处：
    imagePlatform   交给 docker（buildx --platform / pull --platform）
    targetPlatform  写进 manifest.env 的 PLATFORM，安装时与宿主探测值比对
*/
const TARGET_OS = { linux: "linux", windows: "windows", osx: "darwin" };
const IMAGE_OS = { linux: "linux", windows: "linux", osx: "linux" };

const ARCH_TO_DOCKER = { "x86-64": "amd64", ARM64: "arm64" };

if (!(args["os-platform"] in TARGET_OS)) {
  fail(
    `--os-platform 只能是 ${Object.keys(TARGET_OS).join(" / ")}，收到的是 ${args["os-platform"]}。`,
  );
}

if (!(args.arch in ARCH_TO_DOCKER)) {
  fail(`--arch 只能是 ${Object.keys(ARCH_TO_DOCKER).join(" / ")}，收到的是 ${args.arch}。`);
}

const imagePlatform = `${IMAGE_OS[args["os-platform"]]}/${ARCH_TO_DOCKER[args.arch]}`;
const targetPlatform = `${TARGET_OS[args["os-platform"]]}/${ARCH_TO_DOCKER[args.arch]}`;
const platform = imagePlatform;
const channel = args["build-channel"];

/*
  通道写进包文件名与镜像 tag。

  两个通道的产物内容不同（APP_CHANNEL 在构建期焊进产物），而版本号与构建号相同。
  不加以区分的话，先打的会被后打的静默覆盖：两份文件同名，包里的 manifest 各说各话，
  而从文件名上看不出发生过什么。
*/
const basename = [
  "ICSPACE-IMG",
  args["release-channel"],
  // 版本号里的点换成连字符，与更新包同一条规矩：包名中间不放点。
  version.replaceAll(".", "-"),
  build,
  args.migration,
  args["os-platform"],
  args.arch,
].join("_");

const outDir = resolve(ROOT, args.out);

/*
  --dry-run：推导完参数就把结果打印出来并退出，不执行任何 docker 命令。

  包名在任何 docker 调用之前就拼好了，但早期日志不打印包名 —— 于是「确认包名对不对」
  此前必须做一次完整打包（分钟级，还要占磁盘）。此开关让外部判据走同一条真实代码
  路径：迁移号推导、通道、平台、架构都照常计算，只是不落地。
*/
if (args["dry-run"]) {
  console.log("\n预演：只推导参数并打印，不执行任何 docker 命令。\n");
  console.log(`  包名      ${basename}.tar`);
  console.log(`  校验文件  ${basename}.tar.sha256`);
  console.log(`  记录文件  ${basename}.json`);
  console.log(`  版本      ${version}`);
  console.log(`  构建号    ${build}`);
  console.log(`  迁移号    ${args.migration}`);
  console.log(`  构建通道  ${channel}`);
  console.log(`  发布渠道  ${args["release-channel"]}`);
  console.log(`  档位      ${editionName}`);
  console.log(`  模块开关  ${profile.aiModule ? "携带 AI 模块" : "不含 AI 模块"}（${profile.buildArg}）`);
  console.log(`  目标系统  ${targetPlatform}`);
  console.log(`  镜像平台  ${imagePlatform}`);
  console.log(`  输出目录  ${outDir}\n`);

  const clashes = [".tar", ".tar.sha256", ".json"]
    .map((sidecar) => join(outDir, `${basename}${sidecar}`))
    .filter((file) => existsSync(file));

  if (clashes.length > 0 && args.force) {
    console.log("以下同名产物已存在；--force 已开启，真实执行会覆盖：");
    for (const file of clashes) {
      console.log(`  ${file}`);
    }
  } else if (clashes.length > 0) {
    console.log("以下文件已存在，真实执行会以「同一个构建号重复出包」为由拒绝（加 --force 才覆盖）：");
    for (const file of clashes) {
      console.log(`  ${file}`);
    }
  } else {
    console.log("无同名产物，真实执行不会被「重复出包」拦下。");
  }

  process.exit(0);
}

/*
  暂存目录一次运行用一个新名字。

  此前是一个固定的 <out>/stage。固定的名字意味着两次并发打包互相拆台：
  后一次开头的 `rmSync(stageDir)` 会删掉前一次正在写的目录，连同其中已经导出
  的镜像；前一次几分钟后倒在 `docker save` 上，报的是
  `stage/images: no such file or directory` —— 一句指向刚刚还在的路径的话，
  读的人无从知道是另一个进程删了该目录。

  一次完整打包需要几分钟（建镜像、拉数据库镜像、导两个镜像），
  两个终端各打一个平台是常事。名字带上进程号之后，此类互拆不再发生。
*/
const stageDir = join(outDir, `stage-${process.pid}`);

const appImage = `icerya-space:${version}-${build}${channel === "insider" ? "-insider" : ""}`;
const dbImage = "icerya-space-db:18";
const upstreamDbImage = "postgres:18-alpine";

// 打归档用的容器。只要一个带 tar 的 Linux 基础镜像，busybox 提供的 tar 够用。
const TAR_IMAGE = "alpine:3";

console.log(`\n安装包 ${version} 构建号 ${build}`);
console.log(`  目标系统  ${targetPlatform}`);
console.log(`  镜像平台  ${imagePlatform}`);
console.log(`  通道      ${channel}`);
console.log(`  档位      ${editionName}`);
console.log(`  模块开关  ${profile.aiModule ? "携带 AI 模块" : "不含 AI 模块"}`);
console.log(`  迁移号    ${args.migration}`);
console.log(`  输出      ${outDir}\n`);

for (const sidecar of [".tar", ".tar.sha256", ".json"]) {
  const existing = join(outDir, `${basename}${sidecar}`);

  if (existsSync(existing) && !args.force) {
    fail(
      `${existing} 已经存在。同一个版本与构建号重复出包，内容很可能不同，` +
        "而只比号是看不出来的。确实要重打请加 --force。",
    );
  }
}

/** 暂存目录里放两个镜像的一层。导出之前还会再确认一次，见后面一段。 */
const imageDir = join(stageDir, "images");

rmSync(stageDir, { recursive: true, force: true });
mkdirSync(imageDir, { recursive: true });

/* 一、站点镜像 */

if (args["skip-build"]) {
  console.log("跳过构建，复用已有镜像。\n");

  try {
    run("docker", ["image", "inspect", appImage], { quiet: true });
  } catch {
    fail(`--skip-build 指定了，但找不到镜像 ${appImage}。`);
  }
} else {
  console.log(`构建站点镜像 ${appImage}`);

  const buildArgs = [
    "buildx",
    "build",
    "--platform",
    platform,
    "--target",
    "runner",
    "--build-arg",
    `APP_CHANNEL=${channel === "insider" ? "insider" : ""}`,
    // 模块开关。取值来自档位档案，不按通道推算：见文件头与 scripts/build-profiles.mjs。
    "--build-arg",
    profile.buildArg,
    "-t",
    appImage,
  ];

  if (args["classic-archive"]) {
    buildArgs.push("--output", `type=docker,dest=${join(imageDir, "app.tar")}`);
  } else {
    buildArgs.push("--load");
  }

  buildArgs.push(".");

  try {
    run("docker", buildArgs);
  } catch {
    fail("站点镜像构建失败。");
  }

  console.log("");
}

/* 二、数据库镜像 */

/*
  重新打成本地 tag 随包走，而不是让安装包去拉上游 tag。两个理由：目标机器可能连
  不上镜像仓库；即使能连上，docker load 会覆盖用户已有的同名镜像，而卸载时也无法
  确认哪个镜像属于本站。
*/

console.log(`准备数据库镜像 ${dbImage}`);

try {
  run("docker", ["pull", "--platform", platform, upstreamDbImage]);
  run("docker", ["tag", upstreamDbImage, dbImage]);
} catch {
  fail("数据库镜像准备失败。");
}

const upstreamDigest = run(
  "docker",
  ["image", "inspect", "--format", "{{index .RepoDigests 0}}", upstreamDbImage],
  { quiet: true },
).trim();

/* 三、导出镜像与装配 */

console.log("\n导出镜像");

/*
  导出之前重建一次镜像目录。

  上面一次 mkdir 距离此处隔着一次镜像构建与一次镜像拉取 —— 几分钟。
  几分钟里任何取走该目录的东西（另一个进程、一次清理、一次 `git clean -xdf`），
  都会让下面两句倒在一句 `docker save` 上，而报出来的是一句无处下手的
  「invalid output path」。再确认一次的成本是一次 mkdir，值。

  `docker save` 自身并不创建目录，所以该步不能省。
*/
mkdirSync(imageDir, { recursive: true });

/*
  两句导出各自兜住。

  `run()` 抛出的是 execFileSync 的原始异常，不接的话脚本以一段 Node 堆栈收场
  （构建一步接了，导出两步未接）。接住之后给一句能照着做的：路径列出来、
  并说明最可能是什么把目录拿走了。
*/
try {
  if (!args["classic-archive"]) {
    run("docker", ["save", "-o", join(imageDir, "app.tar"), appImage]);
  }

  run("docker", ["save", "-o", join(imageDir, "db.tar"), dbImage]);
} catch {
  fail(
    `导出镜像失败，找不到 ${imageDir} 或者写不进去。\n` +
      "该目录在本次运行的开头建过，导出之前又确认过一次 —— 多半是被别的进程拿走了：\n" +
      "另一个终端正在执行同一个脚本（同一个 --out），或者有人清了输出目录。\n" +
      "等对方结束再试，或者换一个 --out。",
  );
}

// 仓库里叫 INSTALL.txt，免得与项目自身的 README.md 混淆；进包之后即站主看到的文件。
for (const [source, target] of [
  ["install.sh", "install.sh"],
  ["uninstall.sh", "uninstall.sh"],
  ["docker-compose.install.yml", "docker-compose.install.yml"],
  ["INSTALL.txt", "README.txt"],
]) {
  run("cp", [join(ROOT, source), join(stageDir, target)]);
}

run("chmod", ["+x", join(stageDir, "install.sh"), join(stageDir, "uninstall.sh")]);

if (existsSync(join(ROOT, ".env.example"))) {
  run("cp", [join(ROOT, ".env.example"), join(stageDir, ".env.example")]);
}

const appTarPath = join(imageDir, "app.tar");
const dbTarPath = join(imageDir, "db.tar");

if (!existsSync(appTarPath)) fail("站点镜像未导出成功。");
if (!existsSync(dbTarPath)) fail("数据库镜像未导出成功。");

const appSha = sha256(appTarPath);
const dbSha = sha256(dbTarPath);

const manifestEnv = `# icerya-space 安装包清单。由 scripts/build-install-bundle.mjs 生成。
#
# 安装脚本读取本文件。格式是 KEY=value 而不是 JSON，因为目标机器上无 node 与 jq。
BUNDLE_FORMAT=1
PRODUCT=icerya-space
VERSION=${version}
BUILD=${build}
PLATFORM=${targetPlatform}
BUILD_CHANNEL=${channel}
EDITION=${editionName}
UPSTREAM_DB_IMAGE=${oneToken(upstreamDigest)}
APP_IMAGE=${appImage}
DB_IMAGE=${dbImage}
APP_TAR=images/app.tar
DB_TAR=images/db.tar
APP_TAR_SHA256=${appSha}
DB_TAR_SHA256=${dbSha}
`;

writeFileSync(join(stageDir, "manifest.env"), manifestEnv, "utf8");

/* 四、自检 */

/*
  在打包之前检查，失败时把现场留在 stage 目录里供人查看。理由与 build-release.mjs
  相同：清掉之后再报错，被问到「到底哪个文件不对」时无从回答。
*/

console.log("\n自检");

const problems = [];

for (const required of [
  "install.sh",
  "uninstall.sh",
  "docker-compose.install.yml",
  "manifest.env",
  "README.txt",
  "images/app.tar",
  "images/db.tar",
]) {
  if (!existsSync(join(stageDir, required))) {
    problems.push(`缺少 ${required}`);
  }
}

// .env 绝不能进包：其中带着数据库口令与主密钥，而包是要发出去的。
for (const name of [".env", ".env.local", ".env.production"]) {
  if (existsSync(join(stageDir, name))) {
    problems.push(`包里出现了 ${name}。凭据会随包分发出去。`);
  }
}

for (const forbidden of ["node_modules", "src", ".next", "storage", "drizzle"]) {
  if (existsSync(join(stageDir, forbidden))) {
    problems.push(`包里出现了 ${forbidden}，安装包只该含镜像与脚本。`);
  }
}

if (existsSync(appTarPath) && sha256(appTarPath) !== appSha) {
  problems.push("站点镜像的校验值与清单不一致。");
}

if (existsSync(dbTarPath) && sha256(dbTarPath) !== dbSha) {
  problems.push("数据库镜像的校验值与清单不一致。");
}

if (problems.length > 0) {
  console.error("\n自检未通过：\n");

  for (const problem of problems) {
    console.error(`  ${problem}`);
  }

  console.error(`\n现场保留在 ${stageDir}，可以进去查看。\n`);
  process.exit(1);
}

console.log("自检通过。");

/* 五、打包 */

const tarPath = join(outDir, `${basename}.tar`);

console.log(`\n打包 ${tarPath}`);

/*
  归档在 Linux 容器里打，不在宿主机上打。

  绕行的理由：

  macOS 会给每个文件附加一个受保护的扩展属性 com.apple.provenance。宿主机上的 tar
  是 bsdtar，会将该属性写成扩展头关键字 LIBARCHIVE.xattr.com.apple.provenance 存进
  归档；而 GNU tar 在 Linux 上解包时，会把扩展头转换成 AppleDouble 文件
  （._install.sh、._manifest.env 之类）落到站主的目录里。

  试过两条宿主机上的路，都不成立：

    COPYFILE_DISABLE=1 与 --no-mac-metadata 一起上   实测归档里仍有 10 处扩展头
    xattr -c 先把属性剥掉                            该属性受保护，报成功而属性仍在

  容器里不存在 macOS 扩展属性，该路径是确定的，而且不依赖 tar 是哪个实现。本脚本
  本来就需要 Docker（要 buildx 与 save），所以不算新增依赖。

  两个细节：--user 传宿主 uid，写出来的包才不会属主变成 root。下面的打包后自检
  检查归档字节里是否有扩展头关键字，人眼看包内清单挡不住此类问题：bsdtar 列清单时
  看不见扩展头，上述 ._ 名字在归档里根本不存在，是解包端生成的。
*/
const tarStage = `${stageDir}:/w:ro`;
const tarOut = `${outDir}:/out`;

run("docker", [
  "run",
  "--rm",
  "--user",
  `${process.getuid()}:${process.getgid()}`,
  "-v",
  tarStage,
  "-v",
  tarOut,
  TAR_IMAGE,
  "tar",
  "--exclude=./.DS_Store",
  "--exclude=./._*",
  "-cf",
  `/out/${basename}.tar`,
  "-C",
  "/w",
  ".",
]);

/*
  打包之后再验一次归档本身。

  检查的是扩展头，不是归档里的文件名。该点是踩过才知道的。

  macOS 的 bsdtar 会把文件的 com.apple.provenance 之类写成扩展头关键字
  LIBARCHIVE.xattr.com.apple.provenance。而 GNU tar 解包时会把扩展头转换成
  AppleDouble 文件（._install.sh、._manifest.env 之类），落到站主的目录里。

  所以「列一遍归档清单，看是否出现 ._ 文件」的做法原理上拦不住：上述名字在归档里
  根本不存在，是解包端生成的，而 bsdtar 列清单时也看不见扩展头。第一版的自检即
  如此写，实测放过了五个 ._ 文件。

  判据因此直接落在字节上：归档里不该出现 xattr 扩展头关键字。
*/
function archiveHasXattrs(file) {
  const MARKERS = ["LIBARCHIVE.xattr", "SCHILY.xattr"];
  const CHUNK = 1 << 20;
  const fd = openSync(file, "r");
  const buffer = Buffer.allocUnsafe(CHUNK);
  let carry = "";
  let offset = 0;

  try {
    for (;;) {
      const read = readSync(fd, buffer, 0, CHUNK, offset);
      if (read <= 0) break;

      offset += read;
      // latin1 是逐字节映射，二进制里找 ASCII 关键字足够，且不会因多字节解码而错位。
      const text = carry + buffer.subarray(0, read).toString("latin1");

      if (MARKERS.some((marker) => text.includes(marker))) return true;

      // 关键字可能跨块。留一小段尾巴接下一次。
      carry = text.slice(-32);
    }
  } finally {
    closeSync(fd);
  }

  return false;
}

if (archiveHasXattrs(tarPath)) {
  console.error("\n归档里带着 macOS 的扩展属性头。");
  console.error("站主在 Linux 上解包会得到一批 ._ 开头的多余文件。");
  console.error("检查 tar 的调用参数（--no-mac-metadata 与 COPYFILE_DISABLE）后再重打。\n");
  process.exit(1);
}

const listed = run("tar", ["-tf", tarPath], { quiet: true });
const junk = listed
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.includes("/._") || line.endsWith("/.DS_Store"));

if (junk.length > 0) {
  console.error("\n归档里出现了 macOS 的元数据文件：\n");
  for (const name of junk) {
    console.error(`  ${name}`);
  }
  console.error("\n站主解包之后会看到上述文件。修 tar 的调用参数再重打。\n");
  process.exit(1);
}

const tarSha = sha256(tarPath);
writeFileSync(join(outDir, `${basename}.tar.sha256`), `${tarSha}  ${basename}.tar\n`, "utf8");

const record = {
  product: "icerya-space",
  format: "install-bundle",
  version,
  build,
  // 目标系统侧。镜像平台另记一个字段，面向 macOS 的包两个值不一样。
  platform: targetPlatform,
  imagePlatform,
  buildChannel: channel,
  // 档位与模块开关。同名包不因档位而变，事后据此分清两个包的内容差别。
  edition: editionName,
  aiModule: profile.aiModule,
  createdAt: new Date().toISOString(),
  appImage,
  dbImage,
  upstreamDbImage: upstreamDigest,
  archive: {
    file: `${basename}.tar`,
    sha256: tarSha,
    bytes: statSync(tarPath).size,
  },
  images: {
    app: { file: "images/app.tar", sha256: appSha, bytes: statSync(appTarPath).size },
    db: { file: "images/db.tar", sha256: dbSha, bytes: statSync(dbTarPath).size },
  },
};

writeFileSync(join(outDir, `${basename}.json`), `${JSON.stringify(record, null, 2)}\n`, "utf8");

if (!args["no-clean"]) {
  rmSync(stageDir, { recursive: true, force: true });
}

const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

console.log(`\n安装包已生成。`);
console.log(`  包体      ${tarPath}  ${mb(record.archive.bytes)}`);
console.log(`  校验值    ${tarSha}`);
console.log(`  站点镜像  ${appImage}  ${mb(record.images.app.bytes)}`);
console.log(`  数据库    ${dbImage}  ${mb(record.images.db.bytes)}`);
console.log(`\n发给站主之前先在干净机器上验一次：`);
console.log(`  mkdir -p /tmp/icerya-check && tar -xf ${basename}.tar -C /tmp/icerya-check`);
console.log(`  cd /tmp/icerya-check && ./install.sh`);
