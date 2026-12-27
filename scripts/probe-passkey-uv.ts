/**
 * Passkey 的 UV 要求：两处校验都不得硬性要求 UV。
 *
 * 起因是 2026-10-14 线上事故：Safari 与 Apple 平台的认证器不保证回 UV 标志，
 * 硬要求会把用户挡在门外（库抛 User verification was required…）。
 *
 * 断言只读源码文本：不改行为、不连库，任何环境都能执行。
 * 判红即把其中一处改回 true，断言必须红。
 */
import { readFileSync } from "node:fs";

const path = "src/lib/identity/mfa/webauthn.ts";
let source: string;
try {
  source = readFileSync(path, "utf8");
} catch (error) {
  console.error(`[前置条件不满足] 读不到 ${path}：${(error as Error).message}`);
  console.error("退出码 2（未执行）。");
  process.exit(2);
}

let passed = 0;
let failed = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed++;
    console.log(`  ok    ${label}`);
    return;
  }
  failed++;
  console.log(`  FAIL  ${label}${detail === "" ? "" : `  —— ${detail}`}`);
}

const hits = [...source.matchAll(/requireUserVerification:\s*(true|false)/g)].map((m) => m[1]);
console.log("Passkey UV 判据");
ok("两处校验都显式给了 requireUserVerification", hits.length === 2, `实际 ${hits.length} 处`);
ok("未任何一处是 true", hits.every((v) => v === "false"), `实际 ${hits.join(", ")}`);
ok(
  "断言侧显式声明 preferred（三值档）",
  /advancedFIDOConfig:\s*\{\s*userVerification:\s*"preferred"\s*\}/.test(source),
);
ok("UV 未被降成 discouraged", !/userVerification:\s*"discouraged"/.test(source));

console.log(`\n汇总：通过 ${passed} / 失败 ${failed} / 跳过 0`);
process.exit(failed > 0 ? 1 : 0);
