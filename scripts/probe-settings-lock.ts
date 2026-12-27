/**
 * 被代码钉死的设置项，该通路的探针。
 *
 *   npx tsx scripts/probe-settings-lock.ts
 *
 * 纯逻辑加读源码，不连库、不写网。
 *
 * 钉的是什么
 *
 * 有一个设置项在内测版上恒为开启、关不掉（`admin.experienceProgram`）。让改动不成立
 * 的不是界面上的禁用（禁用只管住鼠标），而是三个地方同时用注册表里的值覆盖：
 *
 *   显示   表单渲染初值
 *   保存   写回时
 *   读取   交给调用方之前
 *
 * 三处分散在两个文件里，缺一处都不报错，只是行为分叉。所以逐处钉住。
 *
 * 探针读不到通道：`tsx` 直接跑的脚本没有 Next 构建，`process.env.APP_CHANNEL` 是
 * undefined，于是 `IS_INSIDER` 恒为 false、`locked` 恒为 false。所以下面第一条断言
 * 不检查取值，只检查机制；真实的取值由内测产物自己证明。
 */

import { existsSync, readFileSync } from "node:fs";

import { descriptorsForSection, getDescriptor } from "../src/lib/settings/registry";

const ROOT = new URL("..", import.meta.url).pathname;

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}`);
  }
}

function section(name: string): void {
  console.log(`\n${name}`);
}

/** 去注释，只留代码 —— 否则注释里出现过的写法会把断言骗过去。 */
function code(relativePath: string): string {
  const full = `${ROOT}${relativePath}`;

  if (!existsSync(full)) {
    fail += 1;
    console.log(`  ✗ 读不到 ${relativePath}`);
    return "";
  }

  return readFileSync(full, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

function main(): void {
  section("一、描述项本身");

  const descriptor = getDescriptor("admin.experienceProgram");

  ok("描述项存在", descriptor !== undefined);
  ok("落在「其他后台设置」里", descriptor?.section === "admin-misc");
  ok("是个开关", descriptor?.control === "boolean");
  ok("默认开启", descriptor?.default === true);
  ok(
    "声明在「其他后台设置」那一节里能被取到",
    descriptorsForSection("admin", "admin-misc").some(
      (item) => item.key === "admin.experienceProgram",
    ),
  );

  section("二、通道决定它锁不锁");

  const registry = code("src/lib/settings/registry.ts");

  /*
    只检查机制。取值在 tsx 下恒为 false，见文件头。
  */
  ok("locked 跟着通道走", /locked:\s*IS_INSIDER/.test(registry));
  ok(
    "文案也分两条通道",
    /label:\s*IS_INSIDER\s*\?/.test(registry),
  );

  section("三、三处钉死，缺一不可");

  const form = code("src/components/dashboard/settings-section-form.tsx");

  ok(
    "显示：初值用 default，不看库里",
    /descriptor\.locked\s*\?\s*descriptor\.default/.test(form),
  );
  ok("界面：开关渲染成禁用", /disabled=\{locked\}/.test(form));

  const action = code("src/lib/actions/settings.ts");

  /*
    本处必须排在「没提交就跳过」规则之前：禁用的开关不提交值，排在后面就永远轮不到。
  */
  ok("保存：先判 locked", /if\s*\(descriptor\.locked\)/.test(action));
  ok(
    "保存：写的是 default",
    /descriptor\.locked[\s\S]{0,400}?value:\s*descriptor\.default/.test(action),
  );

  const service = code("src/lib/services/settings.ts");

  ok(
    "读取：登记了钉死判定",
    /function lockedDescriptor/.test(service),
  );
  ok(
    "读取：三个读取函数各问一次",
    (service.match(/lockedDescriptor\(key\)/g) ?? []).length === 3,
  );

  console.log(`\n---\n通过 ${pass} 项，失败 ${fail} 项`);

  process.exitCode = fail === 0 ? 0 : 1;
}

main();
