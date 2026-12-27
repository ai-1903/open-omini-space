/**
 * 登录入口判据的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-login-entry.ts
 *
 * 只读：不写设置行、不建会话。三件事：
 *
 * - 不经过站点主页的流程恒走独立登录页，与开关取值无关（该条把「跟着开关走」判红）
 * - 站内入口跟着开关走
 * - 判据里的键名、兜底值与设置注册表里的描述符不漂移，且独立登录页的目录真实存在
 */

import "dotenv/config";

import { existsSync } from "node:fs";

import {
  LOGIN_DIALOG_ENABLED_FALLBACK,
  LOGIN_DIALOG_ENABLED_KEY,
  loginDialogEnabled,
  resolveLoginEntry,
} from "../src/lib/auth/login-entry";
import { LOGIN_PAGE_PATH } from "../src/lib/auth/login-next";
import { SETTINGS_BY_KEY } from "../src/lib/settings/registry";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail === "" ? "" : `  ${detail}`}`);
  }
}

async function main(): Promise<void> {
  const dialogEnabled = await loginDialogEnabled();

  console.log("\n环境");
  console.log(`  登录窗开关（已发布值）：${dialogEnabled ? "打开" : "关闭"}`);

  console.log("\n一、不经过站点主页的流程恒走独立登录页");

  ok("flow 得到 page", (await resolveLoginEntry("flow")) === "page");
  ok(
    dialogEnabled ? "开关打开时 flow 仍走独立页" : "开关关闭时 flow 走独立页",
    (await resolveLoginEntry("flow")) === "page",
  );

  console.log("\n二、站内入口跟着开关走");

  const inline = await resolveLoginEntry("inline");
  ok(
    "inline 与开关一致",
    inline === (dialogEnabled ? "dialog" : "page"),
    `开关=${dialogEnabled} 结果=${inline}`,
  );
  ok("省略入参时按 inline 判", (await resolveLoginEntry()) === inline);

  console.log("\n三、判据与设置注册表不漂移");

  const descriptor = SETTINGS_BY_KEY.get(LOGIN_DIALOG_ENABLED_KEY);

  ok("注册表里有该键", descriptor !== undefined);
  ok("分组是 users", descriptor?.group === "users");
  ok("章节是 misc", descriptor?.section === "misc");
  ok(
    "兜底值与注册表默认值一致",
    descriptor?.default === LOGIN_DIALOG_ENABLED_FALLBACK,
    String(descriptor?.default),
  );
  ok(
    "独立登录页的目录真实存在",
    existsSync(`src/app${LOGIN_PAGE_PATH}/page.tsx`),
    LOGIN_PAGE_PATH,
  );

  console.log(`\n${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

void main();
