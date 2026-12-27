#!/usr/bin/env node
/**
 * ---------------------------------------------------------------------------
 * 把一个已构建的产物打成发布包。
 * ---------------------------------------------------------------------------
 *
 * 用法：
 *
 *   pnpm build && pnpm obfuscate && node scripts/build-release.mjs
 *   node scripts/build-release.mjs --channel public_beta --summary "修了搜索"
 *
 * 产出两个文件，落在 `.release/` 下：
 *
 *   icerya-space-<版本>-<构建号>.tar.gz    包体，传到更新服务器
 *   icerya-space-<版本>-<构建号>.json      清单，把里面几项填进后台那张表
 *
 * ── 为什么是 tar.gz 而不是 zip ─────────────────────────────────────────────
 *
 * 解包发生在**容器里**（alpine），而 busybox 自带 `tar`、**不带 `unzip`**。
 * 用 tar.gz 则镜像与启动脚本都不必新增任何包 —— 为一次解包在运行镜像里装一个
 * unzip，是给一个每天都跑的东西背上一个只在升版本那天用得到的依赖。
 *
 * ── 包里的布局就是「一个槽」的样子 ─────────────────────────────────────────
 *
 *   server.js
 *   node_modules/
 *   .next/            含 static/
 *   public/
 *
 * 归档的**根就是应用根**，不套一层目录 —— 解包时直接解进槽目录（见 `docs/update.md`）。
 *
 * ⚠️ 这三份东西与 Dockerfile 的 `release` 段复制的是同样三份。两处要保持一致：
 * 一处改了另一处没改，症状是「用镜像跑起来的那一版」与「用包升级上去的那一版」
 * 内容不同，而两者版本号一样。
 *
 * ── 产物从镜像里来，不从本机 ──────────────────────────────────────────────
 *
 * `docker build --target release` 之后把 `/seed` 拷出来 —— 那是**镜像真正会跑的那棵树**。
 *
 * 两个理由，第二个是硬的：
 *
 *   本机构建会把构建机的绝对路径嵌进产物（`outputFileTracingRoot`），而镜像里那份是 /app
 *   本机构建的产物**平台跟的是构建机**。在 macOS 上打出来的包放进 linux 容器里，
 *   sharp 加载不了、图片优化 500，而站点其余部分看着一切正常
 *
 * ⚠️ 第二个理由意味着：**在 macOS 上 `node server.js` 跑得通，不能证明这个包能用。**
 * 那是错的平台。「解到空目录能跑起来」这条验收必须在 linux 容器里做 ——
 * recipes 见 `docs/update.md` 第五节。
 *
 * 两个通道，别混
 *
 *   --channel        更新通道。用户可以自助选的下载线：stable / developer / public_beta
 *   --build-channel  构建通道。产物是正式版还是内部测试版：stable / insider
 *
 * 构建通道编译期焊进产物，激活服务器据此判断「该包配不配本钥匙」：内测版只收内测
 * 档位的产品激活密钥，正式版只收正式的。方向打错的后果不是样式不同，而是站点装上去
 * 之后激活不了。
 *
 * 该值靠 `docker build --build-arg APP_CHANNEL=...` 递进去，`Dockerfile` 的 builder
 * 阶段接住。所以 `--from local` 一条路传不了：本机产物是上游自己构建的，本脚本既递
 * 不进去也看不出来，一对组合因此直接被拒。
 *
 * 档位与模块开关
 *
 *   --editions  该包面向哪些档位：release / beta / advanced / education / special
 *
 * 档位到模块开关的映射只有一处：scripts/build-profiles.mjs。本脚本按解析结果向
 * `docker build` 传 `--build-arg AI_MODULE=0|1`，不再按通道推算 —— 稳定通道打教育版时
 * 通道默认关闭 AI 模块，而教育版需要携带，两套判据并存必然分叉。
 *
 * 一个包只能带一份模块取值，故分属两份档案的档位不能写进同一个包：`--editions
 * release,advanced` 会被拒绝，并列出分两次打包的命令。不带 --editions 时，内测通道
 * （--build-channel insider）按通道推导为 beta，其余通道取注册表里全部可用档位；
 * 正式版与其余档位的档案不同，因此稳定通道不带 --editions 仍会被拒绝，打包时需显式写明档位。
 *
 * ── 构建号必须递增 ────────────────────────────────────────────────────────
 *
 * 脚本会看一眼 `.release/` 里已有的清单，**同一个构建号打过包就拒绝再打** ——
 * 那是「改了东西忘了递增 `build.json` 的 internalBuildId`」最常见的表现，而它的
 * 后果是两台机器上版本号相同、内容不同，排查起来极难。（要重打同一个号加
 * `--force`，那是明知故犯。）
 */

import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";

import { AVAILABLE_EDITIONS, parseEditionList, resolveEditions } from "./build-profiles.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

/*
  迁移号取自 drizzle/meta/_journal.json 的最后一个 idx。

  与 build-install-bundle.mjs 同一条判据：默认值不能是写死的 0，否则调用方漏传时
  包名里出现一个看起来正常的 _0_，而运维会按号取包。
*/
async function deriveMigration() {
  try {
    const text = await readFile(path.join(ROOT, "drizzle/meta/_journal.json"), "utf8");
    const journal = JSON.parse(text);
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
async function journalMigrationIdxs() {
  try {
    const text = await readFile(path.join(ROOT, "drizzle/meta/_journal.json"), "utf8");
    const journal = JSON.parse(text);
    const entries = Array.isArray(journal.entries) ? journal.entries : [];

    return entries.map((item) => item?.idx).filter(Number.isInteger);
  } catch {
    return null;
  }
}

/**
 * 更新通道，即用户可以自助选的下载线。
 */
const CHANNELS = ["stable", "developer", "public_beta"];

/**
 * 构建通道，即软件信标：产物是正式版还是内部测试版。
 *
 * 与上面一组不是一回事：更新通道是用户可以改的下载线，构建通道编译期焊进产物，
 * 谁改都改不了。激活服务器据此判断「该包配不配本钥匙」，做成 `APP_CHANNEL`。
 */
const BUILD_CHANNELS = ["stable", "insider"];

/* ---------------------------------------------------------------------------
   参数
   --------------------------------------------------------------------------- */

function parseArgs(argv) {
  const out = {
    channel: "stable",
    "build-channel": "stable",
    out: ".release",
    build: null,
    version: null,
    "min-build": 0,
    mandatory: false,
    summary: "",
    editions: null,
    // 包名里的字段。与 `--channel` / `--build-channel` 不是一回事：
    // 只进文件名与构建平台，产物内容不受影响。
    // 没给就按 icerya-package 的判据推导，位置见下。
    "release-channel": null,
    "os-platform": "linux",
    arch: "x86-64",
    // 迁移号默认从 drizzle 的 journal 推导，见 deriveMigration()；--migration 只用于覆盖。
    migration: null,
    // `image` 是默认：从镜像那份种子打，与镜像跑的是同一棵树。
    from: "image",
    force: false,
    clean: true,
    // 只推导参数并打印，随后退出；不执行任何 docker 命令。
    "dry-run": false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (!arg.startsWith("--")) {
      throw new Error(`看不懂这个参数：${arg}`);
    }

    const name = arg.slice(2);

    if (name === "mandatory") {
      out.mandatory = true;
      continue;
    }

    if (name === "force") {
      out.force = true;
      continue;
    }

    if (name === "no-clean") {
      out.clean = false;
      continue;
    }

    if (name === "dry-run") {
      out["dry-run"] = true;
      continue;
    }

    const value = argv[++i];

    if (value === undefined) {
      throw new Error(`--${name} 后面缺一个值。`);
    }

    if (!(name in out)) {
      throw new Error(`不认识 --${name}。可用的是：${Object.keys(out).join(" / ")}`);
    }

    out[name] = name === "min-build" ? Number(value) : value;
  }

  return out;
}

const args = parseArgs(process.argv.slice(2));

if (!CHANNELS.includes(args.channel)) {
  console.error(`--channel 只能是 ${CHANNELS.join(" / ")}，收到的是 ${args.channel}。`);
  process.exit(1);
}

if (!BUILD_CHANNELS.includes(args["build-channel"])) {
  console.error(
    `--build-channel 只能是 ${BUILD_CHANNELS.join(" / ")}，收到的是 ${args["build-channel"]}。`,
  );
  process.exit(1);
}

/*
  发布渠道没显式给就推导 —— 判据逐字照 `~/bin/icerya-package` 的
  `default_release_channel()`（第 333-347 行）：内测是预览；三条 stable 渠道与更新通道
  一一对应（stable 得稳定版、developer 得开发者测试版、public_beta 得公开测试版），
  认不出就 stable-rel。

  显式传了就不动。此前默认写死 stable-rel，于是内测包与发行版包同名。
*/
if (args["release-channel"] === null) {
  args["release-channel"] =
    args["build-channel"] === "insider"
      ? "preview"
      : {
          stable: "stable-rel",
          developer: "stable-dev",
          public_beta: "stable-beta",
        }[args.channel] ?? "stable-rel";
}

/*
  包名里的应用平台与架构换成 docker 认的写法：linux 加 x86-64 得 linux/amd64。

  平台换算不能省。2026-09-25 全站 500 就是因为 `docker build` 没指定平台，docker 按
  构建机的架构建，Apple Silicon 上产出 arm64 的产物，而产物里的 native 模块
  （sharp 与 libvips）是构建期 pnpm 装的、跟着构建机走。装到 x64 服务器上时 sharp
  加载失败。
*/
const OS_TO_DOCKER = { linux: "linux", windows: "windows", osx: "darwin" };
const ARCH_TO_DOCKER = { "x86-64": "amd64", ARM64: "arm64" };

if (!(args["os-platform"] in OS_TO_DOCKER)) {
  console.error(
    `--os-platform 只能是 ${Object.keys(OS_TO_DOCKER).join(" / ")}，收到的是 ${args["os-platform"]}。`,
  );
  process.exit(1);
}

if (!(args.arch in ARCH_TO_DOCKER)) {
  console.error(
    `--arch 只能是 ${Object.keys(ARCH_TO_DOCKER).join(" / ")}，收到的是 ${args.arch}。`,
  );
  process.exit(1);
}

/*
  目前只有 linux 构建得出来：镜像的基础是 node:24-alpine。windows 与 osx 在交互层
  就被挡下了（见 icerya_release.py 的 ask_platform），此处再拦一道，免得有人
  绕过问话直接给参数。
*/
if (args["os-platform"] !== "linux") {
  console.error(
    `--os-platform 目前只支持 linux，收到的是 ${args["os-platform"]}。` +
      "换一个平台不是改个参数能成的，得先有对应的构建链路。",
  );
  process.exit(1);
}

const dockerPlatform = `${OS_TO_DOCKER[args["os-platform"]]}/${ARCH_TO_DOCKER[args.arch]}`;

/*
  --from local 一条路不经本脚本构建：本机产物是上游自己跑出来（pnpm build），构建
  通道在构建一步就定下了。本脚本既递不进去、也看不出来，硬答一声「内测版」只会打出
  一个实际是正式版的包。

  所以一对组合直接拒绝，而不是警告了事：包一旦发出去，事后只能靠比对校验值才分得清
  里面是哪一个通道。
*/
if (args.from === "local" && args["build-channel"] !== "stable") {
  console.error(
    "`--from local` 与 `--build-channel insider` 不能一起用：\n" +
      "  本机产物是上游 `pnpm build` 跑出来的，构建通道在构建一步就定下了，本脚本决定不了。\n" +
      "  要打内测包，请走默认的镜像那条路（不加 --from local）。",
  );
  process.exit(1);
}

/*
  未显式传 --editions 时：内测通道自身即 beta 档位，按通道推导（与 build-install-bundle.mjs
  一致）；其余通道仍取全部可用档位，因跨档案被拒绝，防止稳定通道在未指明档位时误打。
*/
const rawEditions =
  args.editions !== null
    ? parseEditionList(String(args.editions))
    : args["build-channel"] === "insider"
      ? ["beta"]
      : AVAILABLE_EDITIONS;

const editions = resolveEditions(rawEditions);

if (!editions.ok) {
  // 只有冲突需要补一句：其余两类（认不出、预留）在注册表给出的文案里已经说全了。
  console.error(
    editions.reason === "conflict"
      ? `${editions.message}\n` +
          "  --editions 只决定包面向哪些档位；模块开关由 scripts/build-profiles.mjs 的档案决定，" +
          "而一个包只能带一份取值。"
      : editions.message,
  );
  process.exit(1);
}

/*
  `--from local` 同理递不进模块开关：本机产物由上游 `pnpm build` 产出，AI 模块是否在
  产物里在构建一步就定下了。稳定通道的默认构建不含该模块，所以带 AI 模块的档位必须走
  镜像构建。否则包声称供给教育、高级、特别版，实际与正式版内容相同，而文件名与清单
  都看不出差别。
*/
if (args.from === "local" && editions.aiModule) {
  console.error(
    `--from local 与需要 AI 模块的档位（${editions.editions.join(", ")}）不能一起用：\n` +
      "  本机产物由上游 `pnpm build` 产出，模块开关在构建一步就定下了，本脚本递不进去。\n" +
      "  需要该档位时请走镜像构建（不加 --from local）。",
  );
  process.exit(1);
}

/* ---------------------------------------------------------------------------
   读版本
   --------------------------------------------------------------------------- */

async function readJson(relPath) {
  return JSON.parse(await readFile(path.join(ROOT, relPath), "utf8"));
}

const pkg = await readJson("package.json");
const buildManifest = await readJson("build.json").catch(() => ({}));

const version = String(args.version ?? pkg.version ?? "");
const build = Number(args.build ?? buildManifest.internalBuildId ?? 0);

if (version === "" || !Number.isFinite(build) || build <= 0) {
  console.error(
    "版本号或构建号读不出来。" +
      "版本号取 package.json 的 version，构建号取 build.json 的 internalBuildId；" +
      "两者都可以用 --version 与 --build 覆盖。",
  );
  process.exit(1);
}

/* ---------------------------------------------------------------------------
   产物从哪儿来
   --------------------------------------------------------------------------- */

/*
  ⚠️ **默认从镜像里那份种子打，不从本机 `.next/standalone` 打。**

  两者内容上等价，差别在一个字面上：**本机构建会把构建机的绝对路径嵌进产物**。

  `next.config.ts` 的 `outputFileTracingRoot` 取的是构建根目录，它被写进 `server.js`
  与 `.next/required-server-files.json`。在镜像里构建时那是 `/app`（一个正常的、
  与谁都无关的路径）；在本机构建时那是 `/Volumes/Samsung/Devuki/Project/icerya-space.wt-arch`
  这样的东西。

  它**不是密钥泄漏** —— 内容级查过，包里没有任何口令或私钥。但它会把构建机的目录结构
  带给每一台装了更新的机器，而且它说明了一个更根本的问题：**发布包与镜像不是同一棵
  树**，而它们本该是。这个仓库已经为「两处各写一份迟早分叉」吃过好几次亏。

  所以拿镜像那一份。`--from local` 留给不方便起 Docker 的场合（CI 之外的本机调试），
  代价写在提示里。
*/
const fromImage = args.from !== "local";

const SOURCES = [
  { from: ".next/standalone", to: "" },
  { from: ".next/static", to: ".next/static" },
  { from: "public", to: "public" },
];

/* ---------------------------------------------------------------------------
   同一个构建号不重复打
   --------------------------------------------------------------------------- */

const outDir = path.isAbsolute(args.out) ? args.out : path.join(ROOT, args.out);

/*
  迁移号：不传 --migration 时从 journal 推导；传了就以传入为准（仍可覆盖）。
*/
const derivedMigration = await deriveMigration();
const journalIdxs = await journalMigrationIdxs();
if (args.migration === null || args.migration === undefined) {
  if (derivedMigration === null) {
    console.error("没能从 drizzle/meta/_journal.json 读出迁移号；请显式传 --migration。");
    process.exit(1);
  }
  args.migration = derivedMigration;
} else {
  const parsedMigration = Number(args.migration);
  if (!Number.isInteger(parsedMigration)) {
    console.error(`--migration 只能是整数，收到的是 ${args.migration}。`);
    process.exit(1);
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
      console.error(
        `--migration 与仓库里的迁移集不符：收到 ${parsedMigration}，` +
          `而 drizzle/meta/_journal.json 里最新的一号是 ${latest}。` +
          "不传该参数时由脚本推导。",
      );
      process.exit(1);
    }
  }
  args.migration = parsedMigration;
}

/*
  包名的形状：产品代号_构建通道_版本号_构建号_数据库迁移号_应用平台_架构。
  产品代号统一 ICSPACE。各字段由 icerya-package 在打包前问出来，见 icerya-package 第 9 步。
*/
const basename = [
  "ICSPACE",
  args["release-channel"],
  // 版本号里的点换成连字符。包名中间不放点 —— 下游拿点当扩展名分隔符的地方不少，
  // 多一个点就多一种切错的可能。
  version.replaceAll(".", "-"),
  build,
  args.migration,
  args["os-platform"],
  args.arch,
].join("_");
const archivePath = path.join(outDir, `${basename}.tar.gz`);
const manifestPath = path.join(outDir, `${basename}.json`);

/*
  --dry-run：推导完参数就把结果打印出来并退出，不执行任何 docker 命令。

  与 build-install-bundle.mjs 同一个开关、同一条理由：包名在任何 docker 调用之前就
  拼好了，但早期日志不打印包名 —— 确认包名本该是秒级的事，此前要做一次完整打包。
*/
if (args["dry-run"]) {
  console.log("\n预演：只推导参数并打印，不执行任何 docker 命令。\n");
  console.log(`  包名      ${basename}.tar.gz`);
  console.log(`  清单      ${basename}.json`);
  console.log(`  版本      ${version}`);
  console.log(`  构建号    ${build}`);
  console.log(`  迁移号    ${args.migration}`);
  console.log(`  下载线    ${args.channel}`);
  console.log(`  构建通道  ${args["build-channel"]}`);
  console.log(`  发布渠道  ${args["release-channel"]}`);
  console.log(`  档位      ${editions.editions.join(", ")}`);
  console.log(`  模块开关  ${editions.aiModule ? "携带 AI 模块" : "不含 AI 模块"}（${editions.buildArg}）`);
  console.log(`  产物来源  ${fromImage ? "镜像的 release 阶段" : "本机工作区（--from local）"}`);
  console.log(`  输出目录  ${outDir}\n`);

  const existing = await readdir(outDir).catch(() => []);
  const clashes = [`${basename}.tar.gz`, `${basename}.json`].filter((name) => existing.includes(name));

  /*
    只说真实后果。此前两句写的是「会被重复出包拦下」，而拦截已经删掉 ——
    描述旧行为的文案必须跟着行为一起改，否则下一个人会按旧文案做决定。
  */
  console.log(clashes.length > 0
    ? `同名产物已存在（${clashes.join("、")}），真实执行会覆盖同名文件。`
    : "无同名产物，真实执行会新写一份。");

  process.exit(0);
}

await mkdir(outDir, { recursive: true });

/* ---------------------------------------------------------------------------
   攒一个暂存目录
   --------------------------------------------------------------------------- */

const stage = path.join(outDir, "stage");

// ⚠️ **`maxRetries` 在 POSIX 上默认是 0** —— 撞上一次 ENOTEMPTY 就直接抛出去。
//    而这个目录在 macOS 上会被 Finder 写进 `.DS_Store`：实测撞过一次，
//    `rmdir '.release/stage/.next'` 报 ENOTEMPTY，而 `stage/.DS_Store` 的时间戳
//    比 stage 目录本身还晚。带重试是唯一稳的做法。
await rm(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
await mkdir(stage, { recursive: true });

/**
 * 哪些东西不进包。
 *
 * `public/uploads` 是**运行时数据**的上传去处（见 `lib/services/storage.ts`），
 * 它属于站点不属于某一版 —— 打进包里，一次升级就会把开发机上的图片带到正式站，
 * 或者把两者混在一起。`.dockerignore` 里同一条理由也排除了它。
 */
function keep(name) {
  return name !== ".DS_Store" && !name.startsWith("._");
}

/**
 * 先把 Dockerfile 里引用的外部镜像拉到本地，失败按有限次数重试。
 *
 * `docker build` 在解析 FROM（以及 `# syntax=` 的前端镜像）时要向镜像源发一处
 * manifest HEAD；源站偶发 403/超时并不会被 buildx 重试，而是立即令本次构建失败：
 * `unexpected status from HEAD request to https://<mirror>/v2/...: 403 Forbidden`。
 * 本地已有该镜像时该请求不再阻塞构建，所以先在此带退避地拉一遍。
 */
function prepullExternalImages() {
  const dockerfile = readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
  const syntax = dockerfile.match(/^#\s*syntax\s*=\s*(\S+)/m)?.[1];
  const stageNames = new Set();
  const images = [];

  for (const line of dockerfile.split(/\r?\n/)) {
    const match = line.match(/^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i);

    if (match === null) {
      continue;
    }

    const image = match[1];

    if (!stageNames.has(image.toLowerCase()) && image !== "scratch" && !images.includes(image)) {
      images.push(image);
    }

    if (match[2] !== undefined) {
      stageNames.add(match[2].toLowerCase());
    }
  }

  // `# syntax=` 的前端镜像由 buildx 自行解析，不进本地镜像表，但同样会受镜像源抖动影响。
  if (syntax !== undefined && !images.includes(syntax)) {
    images.unshift(syntax);
  }

  const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const attempts = 4;

  for (const image of images) {
    let ok = false;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const pull = spawnSync("docker", ["pull", "--platform", dockerPlatform, image], {
        cwd: ROOT,
        stdio: ["ignore", "ignore", "pipe"],
        encoding: "utf8",
      });

      if (pull.status === 0) {
        ok = true;
        break;
      }

      const reason = (pull.stderr ?? "").trim().split("\n").slice(-1)[0] || "未知错误";

      if (attempt < attempts) {
        console.warn(`拉取基础镜像 ${image} 失败（第 ${attempt}/${attempts} 次）：${reason}；稍后重试`);
        wait(attempt * 2000);
      } else {
        console.error(`拉取基础镜像 ${image} 失败（第 ${attempts}/${attempts} 次）：${reason}`);
      }
    }

    if (!ok) {
      return `拉取基础镜像 ${image} 失败。`;
    }
  }

  return null;
}

/**
 * 从镜像的 `release` 阶段把种子导出来。
 *
 * `docker build --target release` 会复用 `builder` 那一层（有缓存的话是秒级的），
 * 然后从一个不启动的容器里把 `/seed` 拷出来 —— 比重新在本机跑一次 next build 还快，
 * 而且拿到的是**这个镜像真正会跑的那棵树**。
 */
function stageFromImage() {
  const prepullProblem = prepullExternalImages();

  if (prepullProblem !== null) {
    return prepullProblem;
  }

  /*
    标签带上构建通道：同一个构建号下正式版与内测版是两棵不同的产物，共用一个标签会
    让后一次构建顶掉前一次的镜像。
  */
  const tag = `icerya-space-release-seed:${build}-${args["build-channel"]}`;
  const container = `icerya-space-release-seed-${process.pid}`;

  const build_ = spawnSync(
    "docker",
    [
      "build",
      "--platform",
      dockerPlatform,
      "--target",
      "release",
      "--build-arg",
      `APP_CHANNEL=${args["build-channel"]}`,
      /*
        模块开关。取值来自档位档案（scripts/build-profiles.mjs），此处不按通道推算：
        稳定通道打教育版时，通道默认关闭 AI 模块，而教育版需要携带。
      */
      "--build-arg",
      editions.buildArg,
      "-t",
      tag,
      ".",
    ],
    { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] },
  );

  if (build_.status !== 0) {
    return "建镜像失败（`docker build --target release` 非零退出）。";
  }

  const create = spawnSync("docker", ["create", "--name", container, tag], {
    cwd: ROOT,
    encoding: "utf8",
  });

  if (create.status !== 0) {
    return "从镜像建临时容器失败。";
  }

  try {
    const cp = spawnSync("docker", ["cp", `${container}:/seed/.`, stage], {
      cwd: ROOT,
      stdio: ["ignore", "ignore", "inherit"],
    });

    if (cp.status !== 0) {
      return "从镜像里拷 /seed 失败。";
    }
  } finally {
    spawnSync("docker", ["rm", "-f", container], { stdio: "ignore" });
  }

  return null;
}

if (fromImage) {
  const problem = stageFromImage();

  if (problem !== null) {
    console.error(problem);
    console.error(
      "起不了 Docker 的话可以用 --from local，但先看清楚两件事：\n" +
        "  一、产物里会嵌进本机的绝对路径（镜像里那份是 /app），构建机的目录结构会跟着包走；\n" +
        "  二、更要紧的是平台：产物的二进制依赖跟的是构建机。在 macOS 上打出来的包，\n" +
        "      放进 linux 容器里 sharp 加载不了，图片优化那个端点会 500 —— 而站点其余部分\n" +
        "      看着完全正常，只有图片全挂。目标平台不是这台机器时，不要用 --from local。",
    );
    process.exit(1);
  }

  console.log("  产物取自镜像的 release 阶段（与镜像跑的是同一棵树）");
}

/* ---------------------------------------------------------------------------
   本机那份（--from local）
   --------------------------------------------------------------------------- */

for (const source of SOURCES) {
  if (fromImage) break;

  try {
    await stat(path.join(ROOT, source.from));
  } catch {
    console.error(
      `找不到 ${source.from}。先跑一次 pnpm build —— 这个脚本只负责打包，不负责构建。`,
    );
    process.exit(1);
  }
}

/*
  ⚠️ `storage` 这一条是**自检抓出来的**，不是想当然加的。

  Next 的文件追踪看得懂 `lib/services/storage.ts` 里那句
  `path.join(process.cwd(), "storage", "uploads")` —— 路径是字面量。于是本机构建时
  它会把开发机上那个目录整个收进 `.next/standalone/storage/`，实测 27 MB 的图片。
  直接打包的话，**一个人的相册就跟着发布包发到客户机器上了**。

  `next.config.ts` 里另加了 `outputFileTracingExcludes` 从根上堵住它。这里再排一次，
  是因为包不一定总从本机这份产物打 —— 拿一份别处来的产物打包时，这一道仍然管用。
*/
const RUNTIME_ONLY = new Set(["storage"]);

/*
  ⚠️ `.env` 这一条比 `storage` 更要紧。

  `lib/env-file.ts` 读的是 `process.cwd()/.env`，也是个字面量路径 —— Next 的文件
  追踪同样看得懂，于是本机构建会把它收进 `.next/standalone/.env`。那里面有库口令与
  SYSTEM_KEY（全站主密钥）。**带上它的发布包，等于把主密钥发给每一台装了更新的机器。**

  Docker 那条路上有 `.dockerignore` 挡着，所以镜像一直是干净的；只有本机构建会中招。
*/
function isSecretFile(name) {
  return name === ".env" || name.startsWith(".env.");
}

for (const source of SOURCES) {
  if (fromImage) break;

  const from = path.join(ROOT, source.from);
  const to = source.to === "" ? stage : path.join(stage, source.to);

  await cp(from, to, {
    recursive: true,
    filter: (src) => {
      const name = path.basename(src);

      if (!keep(name)) return false;

      // 密钥。带上它等于把主密钥发给每一台装了更新的机器。
      if (isSecretFile(name)) return false;

      // 运行时数据，不是某一版的一部分。
      if (RUNTIME_ONLY.has(name)) return false;

      // 历史上放上传文件的地方。仓库里已经没有了，留一条免得它哪天回来。
      if (source.from === "public" && name === "uploads") return false;

      return true;
    },
  });
}

/* ---------------------------------------------------------------------------
   打归档
   --------------------------------------------------------------------------- */

/*
  ⚠️ `--no-mac-metadata` 是为 macOS 加的（自带的 tar 是 bsdtar）：不加的话它会把
  `com.apple.provenance` 这类扩展属性写进归档，解包那边每读一个文件就打一行
  `Ignoring unknown extended header keyword` —— 几千行噪声，而包本身是好的。

  `-C stage .` 让归档的根就是应用根，不套一层目录。
*/
const tar = spawnSync(
  "tar",
  ["-czf", archivePath, "-C", stage, "--no-mac-metadata", "."],
  { stdio: ["ignore", "ignore", "inherit"] },
);

if (tar.status !== 0) {
  console.error("打包失败。");
  process.exit(1);
}

/* ---------------------------------------------------------------------------
   自检：解出来的东西真的能跑吗
   --------------------------------------------------------------------------- */

/*
  不是「文件存在」那种自检，而是**照着解包那一侧的判据**查一遍：启动脚本要看
  归档根有没有 `server.js`，Next 要看 `.next` 与 `public` 在不在。

  少了它，一个打漏了的包要等到「有人点了升级、站点起不来」才发现 —— 而那已经是
  一台机器停摆之后了。
*/
const listing = spawnSync("tar", ["-tzf", archivePath], { encoding: "utf8" });

if (listing.status !== 0) {
  console.error("打出来的包读不回来。");
  process.exit(1);
}

const entries = listing.stdout.split("\n").filter(Boolean);
const problems = [];

for (const required of ["server.js", ".next/", "public/"]) {
  if (!entries.some((entry) => entry === `./${required}` || entry.startsWith(`./${required}`))) {
    problems.push(`包里没有 ${required}`);
  }
}

if (entries.some((entry) => entry.startsWith("./storage/"))) {
  problems.push("包里带上了 storage/ —— 那是运行时数据，不该跟着版本走");
}

/*
  ⚠️ 这一条是**最要紧的一条**，也是这个自检第一次跑就抓出来的那件事的邻居。

  `.next/standalone/.env` 里是库口令与 SYSTEM_KEY。它跟着包发出去，等于把全站主密钥
  发给每一台装了更新的机器 —— 而那种事一旦发生就没法收回，只能轮换密钥。

  判据写成「除 `.env.example` 之外，任何 `.env` 开头的东西都不许有」：模板可以进包
  （它本来就进版本控制），真配置不行。
*/
const secrets = entries.filter((entry) => {
  const name = path.basename(entry);

  return name.startsWith(".env") && name !== ".env.example";
});

if (secrets.length > 0) {
  problems.push(
    `包里带上了配置文件（${secrets.slice(0, 3).join(", ")}）—— ` +
      "那是密钥，绝不能跟着发布包发出去",
  );
}

if (problems.length > 0) {
  console.error("包自检没通过：");
  for (const problem of problems) console.error("  " + problem);
  // 自检在**清理暂存目录之前**跑，就是为了这一刻：出问题时那棵树还摊在
  // `.release/stage/` 里，可以直接翻。上一次栽在这里的正是「包里多了个目录」。
  console.error(`（暂存目录留在 ${path.relative(ROOT, stage)}，可以翻）`);
  process.exit(1);
}

if (args.clean) {
  // ⚠️ **收尾失败不该把这一次打包判成失败。**
  //    走到这里时归档已经做完、清单即将写出 —— 该交付的东西齐了。暂存目录删不掉
  //    只是留了一堆垃圾，而那与「这个包能不能用」无关。
  //
  //    2026-09-18 撞过一次：docker 构建成功、打包成功、自检全过，
  //    最后却因为一句 rmdir ENOTEMPTY 让整个脚本非零退出 ——
  //    而这一步排在写清单**前面**，于是这一次的交付少了那份清单
  //    （归档已经躺在磁盘上了）。一次成功的发布被一个收拾房间的动作毁掉。
  try {
    await rm(stage, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  } catch (error) {
    console.warn(
      `暂存目录没删掉（${error.code ?? error.message}），不影响这一次的包：` +
        `${path.relative(ROOT, stage)} 可以自己删。`,
    );
  }
}

/* ---------------------------------------------------------------------------
   哈希与清单
   --------------------------------------------------------------------------- */

const hash = createHash("sha256");
for await (const chunk of createReadStream(archivePath)) hash.update(chunk);

const sha256 = hash.digest("hex");
const bytes = (await stat(archivePath)).size;

const manifest = {
  _comment: [
    "这份不是一个能直接喂给谁的格式，而是「照着往后台那张表里填」的对照单。",
    "package.sha256 是包体的哈希 —— 解包那一侧应当先核它，再解。",
  ],
  build,
  version,
  channel: args.channel,
  /*
    构建通道。与上面 channel 不是一回事，见文件头 BUILD_CHANNELS 的说明。
    记下来是为了事后分得清包里是哪一个：包发出之后，没有第二个来源能回答。
  */
  build_channel: args["build-channel"],
  editions: editions.editions,
  /*
    模块开关。构建期焊进产物，包发出之后仅清单可查，故记入清单。
  */
  ai_module: editions.aiModule,
  min_build: args["min-build"],
  mandatory: args.mandatory,
  summary: args.summary,
  package: {
    file: path.basename(archivePath),
    sha256,
    bytes,
    format: "tar.gz",
  },
};

await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

/* ---------------------------------------------------------------------------
   说一声
   --------------------------------------------------------------------------- */

const mb = (bytes / 1024 / 1024).toFixed(1);

console.log("");
console.log(`  版本      ${version}`);
console.log(`  构建号    ${build}`);
console.log(`  迁移号    ${args.migration}`);
console.log(`  通道      ${args.channel}`);
console.log(
  `  构建通道  ${args["build-channel"] === "insider" ? "insider（内部测试版）" : "stable（正式版）"}`,
);
console.log(`  档位      ${editions.editions.join(", ")}`);
console.log(`  模块开关  ${editions.aiModule ? "携带 AI 模块" : "不含 AI 模块"}（${editions.buildArg}）`);
console.log(`  包体      ${path.relative(ROOT, archivePath)}  (${mb} MB)`);
console.log(`  sha256    ${sha256}`);
console.log(`  清单      ${path.relative(ROOT, manifestPath)}`);
console.log("");
console.log("  下一步：把包体传到更新服务器（后台「更新包」那一页可以直接上传），");
console.log("  再把清单里那几项填进同一页的表单。");
console.log("");
