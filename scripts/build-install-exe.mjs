/**
 * 把安装包打成一个 Windows 安装程序（.exe）。
 *
 * 与 build-install-bundle.mjs 是两条并行的路，共用同一批镜像：
 *
 *   build-install-bundle.mjs   linux    得到一个 .tar，解开来执行 install.sh
 *   build-install-exe.mjs      windows  得到一个 .exe，双击即装
 *
 * 产物名沿用统一格式：
 *   ICSPACE-IMG_<发布渠道>_<版本号>_<构建号>_<迁移号>_windows_x86-64.exe
 *
 * 本脚本不导出镜像。镜像由 build-install-bundle.mjs 导出到
 * `.dist-install/stage/images/`，此处只做链接（同卷硬链接，不占第二份空间）。
 * 所以先执行前者，再执行后者。
 *
 * 用法：
 *   node scripts/build-install-exe.mjs --release-channel stable-rel --migration 63
 *
 * 需要 makensis。macOS 上执行 `brew install nsis` 即得，不需要 Wine。
 */

import { execFileSync, spawnSync } from "node:child_process";
import { cp, mkdir, readdir, rm, stat, link, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const ROOT = path.resolve(import.meta.dirname, "..");

const RELEASE_CHANNELS = ["stable-rel", "stable-beta", "stable-dev", "preview"];
const PRODUCT = "ICSPACE-IMG";

// 参数

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = {
    "release-channel": "stable-rel",
    migration: 0,
    out: ".dist-install",
    "exe-out": ".dist-install",
    "bundle-stage": null,
    keep: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (!token.startsWith("--")) {
      fail(`无法识别该参数：${token}`);
    }

    const name = token.slice(2);

    if (name === "keep") {
      out.keep = true;
      continue;
    }

    const value = argv[++i];

    if (value === undefined) {
      fail(`--${name} 后面缺一个值。`);
    }

    if (!(name in out)) {
      fail(`不认识 --${name}。可用的是：${Object.keys(out).join(" / ")}`);
    }

    out[name] = name === "migration" ? Number(value) : value;
  }

  return out;
}

const args = parseArgs(process.argv.slice(2));

if (!RELEASE_CHANNELS.includes(args["release-channel"])) {
  fail(
    `--release-channel 只能是 ${RELEASE_CHANNELS.join(" / ")}，收到的是 ${args["release-channel"]}。`,
  );
}

// 前置

const nsis = spawnSync("makensis", ["-VERSION"], { encoding: "utf8" });

if (nsis.status !== 0) {
  fail(
    "找不到 makensis。\n" +
      "\n" +
      "  macOS： brew install nsis\n" +
      "  Linux： apt-get install nsis  或  dnf install mingw32-nsis",
  );
}

const buildFile = JSON.parse(await readFile(path.join(ROOT, "build.json"), "utf8"));
const pkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));

const version = pkg.version;
const build = String(buildFile.internalBuildId);
const channel = args["release-channel"];
const migration = args.migration;

/*
  版本号里的点写成连字符：包名中间不放点，下游拿点当扩展名分隔符的地方不少。
  与 build-release.mjs 和 build-install-bundle.mjs 同一条规矩，三处一致。
*/
const basename = [
  PRODUCT,
  channel,
  version.replaceAll(".", "-"),
  build,
  migration,
  "windows",
  "x86-64",
].join("_");

const exeName = `${basename}.exe`;

// 组装 stage

const bundleDir = path.isAbsolute(args.out) ? args.out : path.join(ROOT, args.out);

/*
  镜像从哪里来。两条路，按顺序试：

    一、`.dist-install/stage/images/`。build-install-bundle 执行完而没清 stage 时在此处。
    二、`.dist-install/` 里 linux 包的 images/。属于正常情况：build-install-bundle
        打完包就把 stage 删了，而镜像已经进了包内。

  两处都找不到就报错，不另行 docker save：导出要几分钟，而两个包用的是同一批镜像。
*/
const sourceStage = args["bundle-stage"]
  ? path.resolve(args["bundle-stage"])
  : path.join(bundleDir, "stage");

/*
  镜像从哪个 linux 包里取。

  应认准本次的版本号与构建号，不按文件名排序取最新的一份。文件名里发布渠道排在版本号
  之前，字典序下 preview 在 stable-rel 之前，于是「取最大」取到的是上一条 stable 线的
  包。实测踩过：打 0.20.12 构建 103 时取到了 0.20.11 构建 100 的包，Windows 包的名字
  是新的，包内镜像名与校验值却全是旧值，要装一次才发现。

  两个包的镜像必须是同一批：App 镜像的标签里带版本号与构建号，清单里的 sha256 也要对
  得上，否则安装程序在目标机器上解包时会校验失败。
*/
let linuxArchive = null;

const linuxCandidates = existsSync(bundleDir)
  ? (await readdir(bundleDir)).filter(
      (name) => name.startsWith("ICSPACE-IMG_") && name.endsWith("_linux_x86-64.tar"),
    )
  : [];

const stamp = `${version.replaceAll(".", "-")}_${build}_`;
const matched = linuxCandidates.filter((name) => name.includes(stamp));

if (matched.length > 0) {
  // 同一个版本与构建号可能打过两个渠道，镜像相同，优先取本次要发的渠道。
  const sameChannel = matched.filter((name) => name.startsWith(`${PRODUCT}_${channel}_`));
  const chosen = (sameChannel.length > 0 ? sameChannel : matched).sort()[0];

  linuxArchive = path.join(bundleDir, chosen);
  console.log(`  从 ${chosen} 取镜像`);
} else if (existsSync(path.join(sourceStage, "images", "app.tar"))) {
  linuxArchive = null;
} else {
  fail(
    `找不到 ${version} 构建号 ${build} 的 linux 包，找不到可用的中间目录。\n` +
      `  ${bundleDir} 里有：${linuxCandidates.length > 0 ? linuxCandidates.join(" / ") : "（目录为空）"}\n` +
      `  ${path.join(sourceStage, "images", "app.tar")} 也不存在\n` +
      "\n" +
      "  先执行一次： node scripts/build-install-bundle.mjs --os-platform linux --arch x86-64\n" +
      "  本脚本只做链接与解包，不另行导出镜像 —— 导出要几分钟，而两个包用的是同一批。",
  );
}

const exeOutDir = path.isAbsolute(args["exe-out"]) ? args["exe-out"] : path.join(ROOT, args["exe-out"]);
const winStage = path.join(exeOutDir, `win-stage-${build}`);

await rm(winStage, { recursive: true, force: true });
await mkdir(path.join(winStage, "images"), { recursive: true });

/*
  镜像用硬链接而不是复制：同卷时硬链接瞬时完成，且不占第二份空间。
  跨卷时 link() 会抛 EXDEV，此时退回符号链接，再不行才复制。
*/
async function linkOrCopy(from, to) {
  try {
    await link(from, to);
    return "硬链接";
  } catch {
    try {
      await symlink(from, to);
      return "符号链接";
    } catch {
      await cp(from, to);
      return "复制";
    }
  }
}

if (linuxArchive) {
  // tar 里的路径带 ./ 前缀，与 build-install-bundle 打包时的写法一致。
  console.log("  取出其中的两个镜像");

  const extract = spawnSync(
    "tar",
    ["-xf", linuxArchive, "-C", winStage, "./images/app.tar", "./images/db.tar"],
    { stdio: "inherit" },
  );

  if (extract.status !== 0) {
    fail("从 linux 包里取镜像失败。");
  }
} else {
  for (const name of ["app.tar", "db.tar"]) {
    const how = await linkOrCopy(path.join(sourceStage, "images", name), path.join(winStage, "images", name));
    console.log(`  镜像 ${name}  ${how}`);
  }
}

// Windows 侧的文件

for (const name of ["docker-compose.install.yml", "install.ps1", "uninstall.ps1", "open-site.cmd"]) {
  const from = path.join(ROOT, name);

  if (!existsSync(from)) {
    fail(`仓库里找不到 ${name}，该文件要进安装包。`);
  }

  await cp(from, path.join(winStage, name));
}

// 站主看到的说明文件。仓库里叫 INSTALL.txt，进包之后即用户看到的 README.txt。
const readmeSource = path.join(ROOT, "INSTALL.txt");

if (existsSync(readmeSource)) {
  await cp(readmeSource, path.join(winStage, "README.txt"));
}

/*
  manifest.env 不另写一份，改为在 linux 清单的基础上改三行。

  两个包用的是同一批镜像，所以 APP_IMAGE、DB_IMAGE 与两个镜像的 sha256 完全一样，
  都在 linux 的清单里。从零另写一份，就得把上述值再抄一遍 —— 而少抄一个键的后果
  是安装程序在目标机器上直接停下（实测踩过：缺 APP_IMAGE，报「安装包不完整」），
  且只有真装一次才发现。

  改动只有三行：PLATFORM、RELEASE_CHANNEL、MIGRATION。
*/
const manifestSource = linuxArchive
  ? execFileSync("tar", ["-xzOf", linuxArchive, "./manifest.env"], { encoding: "utf8" })
  : await readFile(path.join(sourceStage, "manifest.env"), "utf8");

const overrides = new Map([
  ["PLATFORM", "windows/x86-64"],
  ["RELEASE_CHANNEL", channel],
  ["MIGRATION", String(migration)],
]);

const seen = new Set();
const manifestLines = manifestSource.split("\n").map((line) => {
  const split = line.indexOf("=");

  if (line.startsWith("#") || split < 1) {
    return line;
  }

  const key = line.slice(0, split);

  if (!overrides.has(key)) {
    return line;
  }

  seen.add(key);
  return `${key}=${overrides.get(key)}`;
});

// 原清单缺的键补在末尾，值缺失时安装程序会读不到。
for (const [key, value] of overrides) {
  if (!seen.has(key)) {
    manifestLines.push(`${key}=${value}`);
  }
}

const manifest = manifestLines.join("\n");

await writeFile(path.join(winStage, "manifest.env"), manifest, "utf8");

// 打 exe

console.log(`\n打包 ${exeName}`);

const result = spawnSync(
  "makensis",
  [
    `-DVERSION=${version}`,
    `-DBUILD=${build}`,
    `-DSTAGE_DIR=${winStage}`,
    // 此处要给绝对路径。makensis 的 OutFile 相对脚本所在目录解析，与进程的 cwd
    // 无关 —— 只给文件名的话，exe 会落到仓库根，而不是产物目录。
    `-DOUTFILE=${path.join(exeOutDir, exeName)}`,
    path.join(ROOT, "installer.nsi"),
  ],
  { cwd: exeOutDir, stdio: "inherit" },
);

if (result.status !== 0) {
  fail("makensis 失败了。上面的输出里有原因。\n" + `stage 目录留在 ${winStage} 供检查。`);
}

const produced = path.join(exeOutDir, exeName);
const info = await stat(produced);

console.log("");
console.log(`  包体      ${produced}`);
console.log(`  大小      ${(info.size / 1048576).toFixed(1)} MB`);
console.log(`  版本      ${version}（构建号 ${build}）`);
console.log(`  发布渠道  ${channel}`);
console.log(`  迁移号    ${migration}`);
console.log("");

if (!args.keep) {
  await rm(winStage, { recursive: true, force: true });
}
