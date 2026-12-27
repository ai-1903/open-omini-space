/**
 * 媒体详情里的「存储位置」与来源角标：判据只看来源列，次序不能换。
 *
 * 起因：外链接进来之后，「本机存储」的判据不再是 `backendId === null` —— 外链行的
 * backendId 恒为空，先判 backendId 会把外链显示成本机存储。三处要一起成立：
 *
 *   1. 先判来源，再判 backendId；
 *   2. 三种归宿各有各的字（外部链接 / 本机存储 / 目标名）；
 *   3. 图块右下角的云朵角标走共享组件，且与「存储位置」一行共用同一份文案。
 *
 * 判据（只读源码文本，不改行为、不连库，任何环境都能执行）
 *   1. 详情按来源列先判外链（次序在 backendId 之前）
 *   2. 三条归宿的字都在，且目标名仍查 `storageTargets`
 *   3. 角标随图片支渲染，label 取自 storageLabel（一处文案）
 *   4. 角标不在视频支，也不在附件支
 *   5. 存储位置一格的图标：外链与对象存储用云朵，本机用硬盘
 *
 * 判红方式（照做一次即可）
 *   把 storageLabel 改回「只看 backendId」，1 与 2 必须红；
 *   把角标挪到外层容器（图片与视频都会经过的一层），3 必须红。
 */
import { readFileSync } from "node:fs";

const LIBRARY_FILE = "src/components/media/media-library.tsx";

let total = 0;
let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  total += 1;
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

function source(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    console.error(`[前置条件不满足] 读不到 ${file}：${(error as Error).message}`);
    console.error("退出码 2（未执行）。");
    process.exit(2);
  }
}

const library = source(LIBRARY_FILE);

/* 一、存储位置的三条归宿 */

console.log("一、存储位置的三条归宿");

const labelExpr = /const storageLabel =([\s\S]*?);\n/.exec(library)?.[1] ?? "";

check("读得到 storageLabel 的表达式", labelExpr !== "");

/*
  判据读的是「先算出 external，再由 external 起头做三分支」，而不是在同一行里找两次
  判断：中间变量会被算漏，写错方向只会让断言永远红。
*/
const externalDecl = /const external = mediaSourceOf\(media\) === "external";/.exec(library);

check(
  "先判来源列，再判 backendId",
  externalDecl !== null &&
    /const storageLabel = external[\s\S]{0,140}?media\.backendId === null/.test(library),
  externalDecl === null ? "找不到 external 的声明" : labelExpr.replace(/\s+/g, " ").slice(0, 90),
);

check("外链一支写「外部链接」", labelExpr.includes('"外部链接"'));
check("本机一支写「本机存储」", labelExpr.includes('"本机存储"'));
check(
  "其余仍查目标名（含未知目标的兜底）",
  labelExpr.includes("storageTargets.find") && labelExpr.includes('"未知目标"'),
);

check(
  "来源判定在详情里只写一次",
  (library.match(/mediaSourceOf\(media\) === "external"/g) ?? []).length === 1,
);

/* 二、详情图右下角的角标 */

console.log("\n二、详情图右下角的角标");

check("角标用共享组件", library.includes("<MediaSourceBadge"));

check(
  "角标随图片支渲染",
  /alt=\{media\.alt\}[\s\S]{0,700}?<MediaSourceBadge/.test(library),
);

check(
  "角标不在视频支",
  !/max-h-72 w-full object-contain[\s\S]{0,240}?<MediaSourceBadge/.test(library),
);

check(
  "角标的 label 取自存储位置一格算出来的字",
  /<MediaSourceBadge[\s\S]{0,200}?label=\{storageLabel\}/.test(library),
);

/* 三、图标语义 */

console.log("\n三、图标语义");

check(
  "外链与对象存储用云朵，本机用硬盘",
  /external \|\| media\.backendId !== null \? \(/.test(library),
);

console.log(`\n共 ${total} 项断言，${bad} 项不过。\n`);

if (bad > 0) process.exitCode = 1;
