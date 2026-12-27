/**
 * `.env` 那一组配置项的探针：**值真的没有过服务器边界吗**。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-env-masked.ts
 *
 * **不写库。** 它读两个东西：真实的 `.env` 文件，以及 `readEnvEntries()` 的输出。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里测的是一件事：泄漏
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-12 定的：`.env` 的值一律不读进前台，页面上只显示「已配置 /
 * 未正确配置 / 未配置」。`DATABASE_URL` 里有口令，`SYSTEM_KEY` 是全站根密钥 ——
 * 它们从前会进后台的 HTML，因此也进浏览器缓存与历史记录。
 *
 * 所以第一条断言不是「界面没渲染它」（那种断言靠 grep 一下页面，而页面会变），
 * 而是**那份数据里根本没有值**：把 `.env` 里每一个有实质内容的值拿去
 * `readEnvEntries()` 的序列化结果里找，一个都不该出现。
 *
 * ⚠️ 只拿长度 ≥ 8 的值去比。短值（`0`、`true`、`5433`）会在无关字段里偶然命中
 * （`valueType` 就可能是 `"number"`），那种假阳性会让人开始怀疑这条断言，
 * 而它怀疑掉的正是这一件最不能松的事。
 */

import "dotenv/config";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "dotenv";

import { envEntryStatus, readEnvEntries } from "@/lib/env-file";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

/** 值短于这个长度就不参与「有没有泄漏」的比对 —— 见文件头那条假阳性说明。 */
const MEANINGFUL_LENGTH = 8;

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

function main() {
  const envPath = join(process.cwd(), ".env");

  let raw: string;
  try {
    raw = readFileSync(envPath, "utf8");
  } catch {
    console.error(`✗ 读不到 ${envPath} —— 这个探针要在项目根下跑。`);
    process.exit(1);
  }

  const fileValues = Object.values(parse(raw));
  const entries = readEnvEntries();
  const serialized = JSON.stringify(entries);

  console.log(`--- ${envPath} · ${entries.length} 个配置项 ---`);

  /* ---- A. 值没有出去 -------------------------------------------------- */

  section("A. 值没有过服务器边界");

  check("读到了条目（否则下面的断言会空过）", entries.length > 0);

  /*
    这一条比「有没有泄漏」更根本：那些值**不在那份数据里**。
    字段名写死成几个候选，是因为真正的保证来自类型（`EnvEntry` 没有 `value`），
    而这里要连带挡住「将来有人加回一个别的名字的字段」。
  */
  const leakyKeys = entries.flatMap((entry) =>
    Object.keys(entry).filter((key) =>
      ["value", "secret", "token", "raw", "content"].includes(key),
    ),
  );
  check(
    "没有哪一条带着 value / secret / token 这类字段",
    leakyKeys.length === 0,
    leakyKeys.join("、"),
  );

  const leaked = fileValues.filter(
    (value) =>
      typeof value === "string" &&
      value.trim().length >= MEANINGFUL_LENGTH &&
      serialized.includes(value.trim()),
  );
  check(
    `\`.env\` 里 ${fileValues.filter((v) => String(v).trim().length >= MEANINGFUL_LENGTH).length} 个有实质内容的值，一个都没出现在输出里`,
    leaked.length === 0,
    // 只说「哪一个键泄漏了」，不把值本身打出来 —— 日志也是会被人看到的
    `泄漏了 ${leaked.length} 个值（此处不打印它们）`,
  );

  /* ---- B. 三态 -------------------------------------------------------- */

  section("B. 三态");

  check(
    "空值 → 未配置",
    envEntryStatus("SYSTEM_KEY", "") === "missing",
    envEntryStatus("SYSTEM_KEY", ""),
  );
  check(
    "只有空白 → 也算未配置（`SYSTEM_KEY=   ` 与 `SYSTEM_KEY=` 是一回事）",
    envEntryStatus("SYSTEM_KEY", "   ") === "missing",
  );

  check(
    "端口写成 70000 → 未正确配置（是个数，不是个端口）",
    envEntryStatus("APP_PORT", "70000") === "invalid",
  );
  check(
    "端口写成 0 → 未正确配置",
    envEntryStatus("APP_PORT", "0") === "invalid",
  );
  check(
    "端口写成汉字 → 未正确配置",
    envEntryStatus("APP_PORT", "六千六百") === "invalid",
  );
  check("端口正常 → 已配置", envEntryStatus("APP_PORT", "6600") === "configured");

  check(
    "连接串不是 URL → 未正确配置",
    envEntryStatus("DATABASE_URL", "localhost:5433") === "invalid",
  );
  check(
    "连接串是 mysql → 未正确配置（协议不对）",
    envEntryStatus("DATABASE_URL", "mysql://u:p@localhost:3306/db") === "invalid",
  );
  check(
    "连接串正常 → 已配置",
    envEntryStatus("DATABASE_URL", "postgresql://u:p@localhost:5433/db") ===
      "configured",
  );

  /*
    ⚠️ 这一条是「不编检查」的判据。`SYSTEM_KEY` 没有验证器 ——
    它自己的解析器刻意宽松（手动填一串随机字符是合理用法），所以这里**只能**
    是「已配置」：给一个没有判据的键编一条，会让「未正确配置」变成噪声。
  */
  check(
    "没有检查的键永远不会被判成未正确配置",
    envEntryStatus("SYSTEM_KEY", "随便一串字符") === "configured" &&
      envEntryStatus("NEXT_TELEMETRY_DISABLED", "也许吧") === "configured",
  );

  check(
    "每个条目的状态都是那三个之一",
    entries.every((entry) =>
      ["configured", "invalid", "missing"].includes(entry.status),
    ),
    entries.map((entry) => `${entry.name}=${entry.status}`).join(" "),
  );

  /* ---- C. 与真实文件对得上 -------------------------------------------- */

  section("C. 与真实的 `.env` 对得上");

  const fileKeys = Object.keys(parse(raw)).sort();
  const entryKeys = entries.map((entry) => entry.name).sort();

  check(
    "条目与文件里的键一一对应（不多、不少）",
    fileKeys.join(",") === entryKeys.join(","),
    `文件 ${fileKeys.length} 个 · 条目 ${entryKeys.length} 个`,
  );

  check(
    "键名都带 `system.env.` 前缀",
    entries.every((entry) => entry.key === `system.env.${entry.name}`),
  );

  /* ---- 摘要 ----------------------------------------------------------- */

  console.log(
    failures.length === 0
      ? `\n全部通过（${passed} 条）\n`
      : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
  );

  process.exit(failures.length === 0 ? 0 : 1);
}

main();
