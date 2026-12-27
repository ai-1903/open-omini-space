#!/usr/bin/env node
/**
 * 生成开放源代码许可清单。
 *
 * 数据来源是 node_modules/.pnpm —— 本次构建真正装进来的全部包，不是 package.json
 * 里声明的几个。清单要回答的问题是「构建里有哪些第三方代码」，而传递依赖同样在
 * 产物里，同样要署名。
 *
 * 输出 src/lib/legal/oss-inventory.json，由「设置 -> 通用 -> 法律与监管 -> 开放源
 * 代码许可说明」一页直接读。
 *
 * 为什么是构建期生成而不是手工维护：清单与依赖必须逐版对上。手工维护的版本会在某
 * 一次升级之后落后于实际依赖，而落后的方向是「少列了几个」，也就是该署名而没署名。
 * 构建期生成让两者由同一份 lockfile 决定。
 *
 * 用法：node scripts/gen-licenses.mjs
 */

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 用 fileURLToPath 而不是 URL.pathname：路径里有空格或非 ASCII 时，后者是百分号编码的。
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PNPM_DIR = join(ROOT, "node_modules/.pnpm");
const OUTPUT = join(ROOT, "src/lib/legal/oss-inventory.json");

/** 单份协议原文的上限。再长也不是给人读的，留着只会把 JSON 撑大。 */
const MAX_TEXT = 20000;

/** 协议原文常见的文件名。按顺序找，第一个找到的算数。 */
const LICENSE_FILES = [
  "LICENSE",
  "LICENSE.md",
  "LICENSE.txt",
  "LICENCE",
  "LICENCE.md",
  "LICENCE.txt",
  "LICENSE-MIT",
  "COPYING",
  "COPYING.md",
];

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/**
 * 协议名。
 *
 * 先看 package.json 的 license 字段（字符串或 { type }），没有再看 licenses 数组。
 * 都拿不到时返回 null —— 不猜一个名字填上去：填错比空着更糟，空着至少看得出来要
 * 人工核一次。
 */
function licenseNameOf(meta) {
  if (typeof meta.license === "string" && meta.license !== "") {
    return meta.license;
  }

  if (meta.license && typeof meta.license.type === "string") {
    return meta.license.type;
  }

  if (Array.isArray(meta.licenses) && meta.licenses.length > 0) {
    const names = meta.licenses
      .map((item) => (typeof item === "string" ? item : item?.type))
      .filter((item) => typeof item === "string" && item !== "");

    if (names.length > 0) return names.join(" OR ");
  }

  if (typeof meta.private === "boolean" && meta.private) return "UNLICENSED";

  return null;
}

/** 一句话介绍。package.json 的 description，没有就是空串。 */
function descriptionOf(meta) {
  return typeof meta.description === "string" ? meta.description.trim() : "";
}

/**
 * 项目地址。
 *
 * 优先 homepage，退回 repository.url。repository 常写成 `git+https://...git`
 * 或者 `github:owner/repo` 一类的简写，两种都要还原成能点开的地址 —— 原样放进
 * href 会得到一个点了没反应的链接。
 */
function homepageOf(meta) {
  if (typeof meta.homepage === "string" && meta.homepage !== "") {
    return meta.homepage;
  }

  const raw =
    typeof meta.repository === "string"
      ? meta.repository
      : typeof meta.repository?.url === "string"
        ? meta.repository.url
        : "";

  if (raw === "") return "";

  const shorthand = raw.match(/^(?:github|gitlab|bitbucket):(.+)$/);
  if (shorthand) return `https://${shorthand[1].split(":")[0]}`;

  return raw.replace(/^git\+/, "").replace(/\.git$/, "");
}

/** 协议原文。找不到就返回空串，页面按「没有原文可读」处理。 */
function licenseTextOf(dir) {
  for (const name of LICENSE_FILES) {
    const path = join(dir, name);

    try {
      if (!statSync(path).isFile()) continue;
    } catch {
      continue;
    }

    const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n").trim();

    return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n…` : text;
  }

  return "";
}

/** 一个 .pnpm 条目里真实包的目录。作用域包多一层。 */
function packageDirsOf(entryDir) {
  const modules = join(entryDir, "node_modules");

  let names;
  try {
    names = readdirSync(modules);
  } catch {
    return [];
  }

  const dirs = [];

  for (const name of names) {
    if (name === ".bin" || name.startsWith(".")) continue;

    if (name.startsWith("@")) {
      let scoped;
      try {
        scoped = readdirSync(join(modules, name));
      } catch {
        continue;
      }

      for (const inner of scoped) {
        dirs.push(join(modules, name, inner));
      }

      continue;
    }

    dirs.push(join(modules, name));
  }

  return dirs;
}

function main() {
  let entries;
  try {
    entries = readdirSync(PNPM_DIR);
  } catch {
    console.error(`找不到 ${PNPM_DIR} —— 先装依赖再生成清单。`);
    process.exit(1);
  }

  const byKey = new Map();

  for (const entry of entries) {
    for (const dir of packageDirsOf(join(PNPM_DIR, entry))) {
      const meta = readJson(join(dir, "package.json"));
      if (!meta || typeof meta.name !== "string") continue;

      const version = typeof meta.version === "string" ? meta.version : "";
      const key = `${meta.name}@${version}`;

      // 同一对 name@version 在 .pnpm 下只会有一个目录，去重是为了幂等。
      if (byKey.has(key)) continue;

      byKey.set(key, {
        name: meta.name,
        version,
        description: descriptionOf(meta),
        license: licenseNameOf(meta),
        homepage: homepageOf(meta),
        text: licenseTextOf(dir),
      });
    }
  }

  const packages = [...byKey.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  const missingLicense = packages.filter((item) => item.license === null).length;
  const missingText = packages.filter((item) => item.text === "").length;

  writeFileSync(
    OUTPUT,
    `${JSON.stringify(
      {
        note: "由 scripts/gen-licenses.mjs 生成，不要手改。改了会在下一次构建被覆盖。",
        source: "pnpm-lock.yaml",
        count: packages.length,
        packages,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  console.log(
    `开放源代码许可清单：${packages.length} 个包，协议名缺失 ${missingLicense}，` +
      `原文缺失 ${missingText}。已写入 ${OUTPUT.replace(ROOT, "")}`,
  );
}

main();
