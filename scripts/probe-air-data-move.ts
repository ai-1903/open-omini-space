/**
 * Air Data 从控制台的「文件」分组搬进设置的「文件」之后的结构判据。
 *
 * 起因：用户 2026-10-15 要求把该项迁移走，位置在「媒体扩展」下方。搬迁有三处容易
 * 做一半，而三处都不会报错、构建也照过：
 *
 *   一、分节顺序 —— 写在注册表里的次序就是界面上的次序，放错位置没人会发现。
 *   二、旧入口 —— App 外壳还注册着的话，侧边栏会同时出现两个入口，点进去一个是
 *       旧列表页，而两处长得几乎一样。
 *   三、旧地址 —— 直接删掉页面会让书签与文档里的链接 404；保留就必须只做跳转，
 *       不能留着一个还能渲染的面板。
 *
 * 判据（只读结构体与源码文本，不改行为、不连库，任何环境都能执行）
 *   1. `SECTIONS.files` 的次序是 media / extensions / storage
 *   2. `APPS` 里不含 airData，侧边栏也不含 /dashboard/air-data 入口
 *   3. 设置页把 `files/storage` 接到存储目标面板，取数走服务层的两个函数
 *   4. 两个旧地址只做跳转，不再鉴权、不再渲染面板
 *
 * 读 `probe-app-shell` 的读数时注意：条数会从 55 降到 45。少的 10 条是遍历 `APPS`
 * 时为 AirData 出的断言（地址空间、主侧边栏入口、内部导航），随该 App 从注册表摘掉
 * 一起消失，是预期的，不是回归。
 *
 * 判红方式（照做一次即可）
 *   把 storage 一节挪到 extensions 之前，1 必须红；
 *   把 AIR_DATA 注册回 `APPS`，2 必须红；
 *   把旧地址改回渲染面板，4 必须红。
 */
import { readFileSync } from "node:fs";

import { APPS } from "@/lib/app-shell";
import { NAV, navLeaves } from "@/lib/nav";
import { SECTIONS } from "@/lib/settings/registry";

const SETTINGS_PAGE = "src/app/dashboard/settings/[group]/[section]/page.tsx";
const OLD_TARGETS = "src/app/dashboard/air-data/page.tsx";
const OLD_LOCAL = "src/app/dashboard/air-data/local/page.tsx";
const SETTINGS_HREF = "/dashboard/settings/files/storage";

let total = 0;
let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  total += 1;
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

/** 读一份源码。读不到是前置条件不满足，不是断言失败。 */
function source(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    console.error(`[前置条件不满足] 读不到 ${file}：${(error as Error).message}`);
    console.error("退出码 2（未执行）。");
    process.exit(2);
  }
}

/* 一、分节顺序 */

console.log("一、分节顺序");

const filesSections = SECTIONS.files.map((section) => section.id);

check(
  `文件分组的分节次序（${filesSections.join(" / ")}）`,
  filesSections.join(",") === "media,extensions,storage",
);

const storageSection = SECTIONS.files.find((section) => section.id === "storage");

check("存储目标一节有用户可见的名字", (storageSection?.label ?? "").length > 0);
check("存储目标一节带一句说明", (storageSection?.description ?? "").length > 0);

/* 二、旧入口不再出现 */

console.log("\n二、旧入口不再出现");

check(
  `APPS 里不含 airData（现有 ${APPS.map((app) => app.id).join(" / ")}）`,
  APPS.every((app) => app.id !== "airData" && app.basePath !== "/dashboard/air-data"),
);

const sidebarHrefs = navLeaves(NAV).map((leaf) => leaf.href);

check(
  "侧边栏不含 /dashboard/air-data 入口",
  !sidebarHrefs.some((href) => href === "/dashboard/air-data" || href.startsWith("/dashboard/air-data/")),
);

check(
  "侧边栏仍保留「文件」分组里的媒体与文件管理",
  sidebarHrefs.includes("/dashboard/photos") && sidebarHrefs.includes("/dashboard/files"),
);

/* 三、设置页接上了面板 */

console.log("\n三、设置页接上了面板");

const settingsPage = source(SETTINGS_PAGE);

check("设置页注册了 files/storage", settingsPage.includes('"files/storage"'));
check("渲染的是存储目标面板", settingsPage.includes("<StorageTargetsPanel"));
check(
  "取数走服务层的两个函数",
  settingsPage.includes("listStorageBackendsForAdmin()") &&
    settingsPage.includes("getStorageFallbackNotice()"),
);

/* 四、旧地址只做跳转 */

console.log("\n四、旧地址只做跳转");

for (const file of [OLD_TARGETS, OLD_LOCAL]) {
  const text = source(file);

  check(
    `${file} 跳到 ${SETTINGS_HREF}`,
    text.includes(`redirect("${SETTINGS_HREF}")`),
  );
  check(
    `${file} 不再渲染界面、不再鉴权`,
    !text.includes("StorageTargetsPanel") && !text.includes("requireEditor"),
  );
}

console.log(`\n共 ${total} 项断言，${bad} 项不过。\n`);

if (bad > 0) process.exitCode = 1;
