/**
 * 蝴蝶锁密钥的二次输入确认：两处入口的界面结构，以及校验原语的读只性质。
 *
 * 用户要求：显示密钥之后要再输入一次，正确才允许继续；要能返回重看与复制；输错可重试。
 * 校验原语在服务端（密钥环的 `canOpenWithRecoveryKey` 与 action 侧的包装），前几节守
 * 界面一侧的结构与接线点，后两节守原语与 action 的读只性质。
 *
 * 运行：NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-butterfly-confirm.ts
 * （第四节要连库与密钥环，所以要走 react-server 条件；一至三节只读源码文本。）
 *
 * 判据
 *   一、两处都要二次输入才推进
 *     1. OOBE：显示屏的「继续」不再直接 `advance()`，改为进入确认子态
 *     2. 设置：显示屏的「完成」不再直接 `setIssuedKey(null)`，改为进入确认子态
 *     3. 两处确认子态都调用 `verifyRecoveryKeyAction`，并且只在 `matches` 为真之后推进
 *     4. 两处确认子态都有「返回查看密钥」，回到显示屏
 *   二、密钥不外泄
 *     5. 两个组件都不把输入值写进控制台、地址栏或错误消息
 *   三、未新增 OOBE 步骤
 *     6. 两屏都在 `ButterflyStep` 之内（确认子态不该另立一步）
 *   四、校验原语（隔离夹具，不碰 data 代）
 *     7. 探针专属的 keyring 名字上造一代 recovery 包裹：正确为真、差一字符为假、
 *        空串与过短为假，且五次调用都不抛
 *     8. 调用前后 lockState / 已解锁代集合 / recoveryKek 缓存 / 保护级别 /
 *        data 与 signing 的行逐字节相等
 *     9. 夹具删净，残留 0
 *   五、源码级只读（剥掉注释之后再判，否则注释里写一句同名的话就能让其变绿）
 *    10. action 带 `requireEditor()`，且不调 unlock / disableAdvancedProtection / forget
 *    11. 原语的形状判据排在 KEK 派生之前（空串不试解）
 *
 * 判红方式（照做一次即可）
 *   把设置侧「完成」改回 `setIssuedKey(null)`，2 必须红；
 *   把 OOBE 显示屏的「继续」改回 `advance()`，1 必须红；
 *   删掉 `if (!result.data.matches)` 一段，3 必须红；
 *   把原语改成「只要存在 recovery 行就为真」，7 必须红；
 *   把原语的形状判据挪到 KEK 派生之后，11 必须红；
 *   让原语成功后写 memory().recoveryKek，8 必须红；
 *   把 action 的 requireEditor() 只写进注释，10 必须红。
 *
 * 库内真实正例：开发库里 data 代只有 system 行、无 recovery 行，所以「拿站主的真密钥
 * 验真」在本地必然跳过；该正例只能由站主在后台按键操作验证，写未验。
 */
import "dotenv/config";

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import { closeDb } from "@/lib/db/client";
import {
  canOpenWithRecoveryKey,
  ensure,
  hasRecoveryKek,
  lockState,
  rewrapToRecovery,
  unlockedKeyIds,
} from "@/lib/keyring";
/* `listEntries` 与 `deleteEntry` 只在 store 里导出，桶文件未转发。 */
import { deleteEntry, listEntries } from "@/lib/keyring/store";
import { getProtectionState } from "@/lib/services/settings-encryption";

const OOBE_FILE = "src/components/setup/oobe-wizard.tsx";
const LOCK_FILE = "src/components/dashboard/butterfly-lock.tsx";
const ACTION_FILE = "src/lib/actions/butterfly-lock.ts";
const KEYRING_FILE = "src/lib/keyring/index.ts";

/** 探针专属的 keyring 名字。固定前缀，不与另一条探针的名字重叠。 */
const NAME = "probe-key-confirm";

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

/** 从一段起点切到下一个标记之前。切不出内容说明结构变了，要人看一眼。 */
function slice(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  if (start < 0) return "";

  const end = text.indexOf(to, start + from.length);

  return end < 0 ? text.slice(start) : text.slice(start, end);
}

/**
 * 去掉注释之后再判据。
 *
 * 断言「源码里是否含某个字符串」时，注释里写一句同名的话就能让其变绿 —— 独立验收在
 * 本项目抓到过此类缺陷。剥掉注释之后，能撑住判据的只剩真实代码。
 */
function withoutComments(value: string): string {
  return value.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** 把恢复密钥里的一个十六进制字符换掉，其余不动 —— 「差一个字符」用。 */
function flipOneChar(value: string): string {
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (/[0-9a-f]/i.test(char)) {
      const other = char.toLowerCase() === "0" ? "1" : "0";
      return value.slice(0, index) + other + value.slice(index + 1);
    }
  }

  return value;
}

/** 一枚形状合法、内容随机的恢复密钥 —— 拿去试解必然失败。 */
function randomRecoveryKey(): string {
  const hex = randomBytes(32).toString("hex");

  return hex.match(/.{1,4}/g)?.join("-") ?? hex;
}

const oobe = source(OOBE_FILE);
const lock = source(LOCK_FILE);

/* 一、两处都要二次输入才推进 */

console.log("一、两处都要二次输入才推进");

const oobeStep = slice(oobe, "function ButterflyStep", "第 12 步");
const lockScreen = slice(lock, "async function confirmIssuedKey", "if (issuedKey) {");

check("切得出 OOBE 一步", oobeStep.includes("recoveryKey"));
check("切得出设置侧的确认函数", lockScreen.includes("verifyRecoveryKeyAction"));

/*
  「显示屏」与「确认子态」的分界：两个分支都判同一个状态，所以只看显示屏的按钮点了
  什么。文本级：显示屏一段里不能出现推进调用。
*/
const oobeShow = slice(oobeStep, "if (recoveryKey) {", "async function enable()");
const lockShow = slice(lock, "恢复密钥如下", "/* ------");

check(
  "OOBE 显示屏的「继续」不再直接 advance",
  oobeShow !== "" && !oobeShow.includes("advance()"),
  oobeShow.replace(/\s+/g, " ").slice(0, 80),
);
check(
  "OOBE 显示屏的「继续」进入确认子态",
  oobeShow.includes('setPhase("confirm")'),
);

check(
  "设置侧显示屏的「完成」不再直接清掉密钥",
  lockShow !== "" && !lockShow.includes("setIssuedKey(null)"),
  lockShow.replace(/\s+/g, " ").slice(0, 80),
);
check("设置侧显示屏的「完成」进入确认子态", lockShow.includes('setKeyPhase("confirm")'));

check(
  "两处确认子态都调用 verifyRecoveryKeyAction",
  oobeStep.includes("verifyRecoveryKeyAction") &&
    lockScreen.includes("verifyRecoveryKeyAction"),
);

check(
  "OOBE 只在 matches 为真之后推进",
  oobeStep.includes("if (!result.data.matches)") &&
    oobeStep.indexOf("if (!result.data.matches)") <
      oobeStep.indexOf("await advance();", oobeStep.indexOf("if (!result.data.matches)")),
);

check(
  "设置侧只在 matches 为真之后清掉密钥",
  lockScreen.includes("if (!result.data.matches)") &&
    lockScreen.indexOf("if (!result.data.matches)") <
      lockScreen.indexOf("setIssuedKey(null)", lockScreen.indexOf("if (!result.data.matches)")),
);

check(
  "两处确认子态都有返回键",
  oobeStep.includes("返回查看密钥") && lockScreen.includes("返回查看密钥"),
);

check(
  "两处确认子态都允许重试（不一致时保留输入）",
  oobeStep.includes("与刚才显示的不一致，请重新输入。") &&
    lockScreen.includes("与刚才显示的不一致，请重新输入。"),
);

/* 二、密钥不外泄 */

console.log("\n二、密钥不外泄");

for (const [name, text, value] of [
  ["OOBE", oobe, "typed"],
  ["设置侧", lock, "typedKey"],
] as const) {
  check(
    `${name}不把输入写进控制台`,
    !new RegExp(`console\\.[a-z]+\\([^)]*${value}`).test(text),
  );
  check(
    `${name}不把输入写进地址栏`,
    !new RegExp(`(searchParams|URLSearchParams|location\\.(href|search))[^\\n]*${value}`).test(text),
  );
  check(
    `${name}的错误消息是固定文案（不含输入）`,
    new RegExp(`setKeyProblem\\([^)]*${value}`).test(text) === false,
  );
}

/* 三、未新增 OOBE 步骤 */

console.log("\n三、未新增 OOBE 步骤");

check(
  "确认子态在 ButterflyStep 之内",
  oobeStep.includes('if (recoveryKey && phase === "confirm")'),
);

/* 四、五：连库两节 */

let reported = false;

function report(): void {
  reported = true;
  console.log(`\n共 ${total} 项断言，${bad} 项不过。\n`);
  process.exitCode = bad > 0 ? 1 : 0;
}

async function main(): Promise<void> {
  console.log("\n四、校验原语（隔离夹具）");

  for (const row of await listEntries(NAME)) await deleteEntry(row.id);

  await ensure(NAME);
  const recoveryKey = await rewrapToRecovery(NAME);
  const wrongKey = flipOneChar(recoveryKey);

  /*
    快照拍在此处，不是拍在造夹具之前：造夹具会解一次材料（`rewrapToRecovery` 要读回
    明文再包一遍），属夹具的代价；而「校验不写缓存」判的是校验调用一段。拍早了会把夹具
    的解锁算到校验头上，该条永远红；拍晚了则永远绿（先前的探针第一版就是后者）。
  */
  const lockBefore = JSON.stringify(await lockState());
  const unlockedBefore = JSON.stringify(unlockedKeyIds());
  /*
    recoveryKek 必须单独比：该缓存不在 `unlocked` 的 Map 里，只看已解锁代集合的话，
    「试解成功顺带把 KEK 记进进程缓存」此类污染是瞎的（独立验收实测过）。
  */
  const kekBefore = hasRecoveryKek();
  const levelBefore = (await getProtectionState()).level;
  const dataBefore = JSON.stringify(await listEntries("data"));
  const signingBefore = JSON.stringify(await listEntries("signing"));

  let thrown: string | null = null;

  async function attempt(run: () => Promise<boolean>): Promise<boolean> {
    try {
      return await run();
    } catch (error) {
      thrown = (error as Error).message;
      return false;
    }
  }

  const good = await attempt(() => canOpenWithRecoveryKey(recoveryKey, NAME));
  const off = await attempt(() => canOpenWithRecoveryKey(wrongKey, NAME));
  const empty = await attempt(() => canOpenWithRecoveryKey("", NAME));
  const short = await attempt(() => canOpenWithRecoveryKey("abcd", NAME));
  const stranger = await attempt(() => canOpenWithRecoveryKey(randomRecoveryKey(), "data"));

  check("改一个字之后的串确实不同", wrongKey !== recoveryKey);
  check("正确密钥为真", good === true);
  check("差一个字符为假", off === false);
  check("空串为假（形状早退）", empty === false);
  check("过短为假（形状早退）", short === false);
  check("库内 data 代上随机串为假（该代无 recovery 行）", stranger === false);
  check("五次调用都未抛", thrown === null, thrown ?? "");

  check("lockState 未变", JSON.stringify(await lockState()) === lockBefore);
  check("已解锁代集合未变", JSON.stringify(unlockedKeyIds()) === unlockedBefore);
  check("恢复密钥 KEK 未进进程缓存", hasRecoveryKek() === kekBefore);
  check("保护级别未变", (await getProtectionState()).level === levelBefore);
  check("data 的行逐字节未变", JSON.stringify(await listEntries("data")) === dataBefore);
  check("signing 的行逐字节未变", JSON.stringify(await listEntries("signing")) === signingBefore);

  for (const row of await listEntries(NAME)) await deleteEntry(row.id);
  const left = (await listEntries(NAME)).length;
  check("夹具删净（残留 0）", left === 0, `${left} 行`);

  const realHasRecovery = (await listEntries("data")).some(
    (row) => row.wrapKind === "recovery",
  );
  console.log(
    `  · 库内 data 代${realHasRecovery ? "有" : "无"} recovery 行；真实正例只能由站主在后台按键验证（未验）。`,
  );

  console.log("\n五、源码级只读");

  const actionBody = withoutComments(
    slice(source(ACTION_FILE), "export async function verifyRecoveryKeyAction", "\n}\n"),
  );
  const primitiveBody = withoutComments(
    slice(source(KEYRING_FILE), "export async function canOpenWithRecoveryKey", "\n}\n"),
  );

  check("切得出 action 的函数体", actionBody !== "");
  check("切得出原语的函数体", primitiveBody !== "");
  check("action 带 requireEditor", actionBody.includes("requireEditor()"));
  check(
    "action 不调 unlock / disableAdvancedProtection / forget",
    !/(unlock\(|disableAdvancedProtection|forgetEverything|forgetUnlockedKeys)/.test(actionBody),
  );
  check(
    "原语不写解锁缓存",
    !/(memory\(\)\.unlocked|unlock\(|forgetEverything|forgetUnlockedKeys)/.test(primitiveBody),
  );
  check(
    "原语的形状判据排在 KEK 派生之前",
    primitiveBody.indexOf("isWellFormedRecoveryKey") >= 0 &&
      primitiveBody.indexOf("isWellFormedRecoveryKey") <
        primitiveBody.indexOf("kekFromRecoveryKey"),
  );

  report();
}

void main()
  .catch((error) => {
    console.error("探针执行出错：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });

process.on("beforeExit", () => {
  if (reported) return;

  console.error("探针在打印结果之前退出 —— 判为失败，不是通过。");
  process.exitCode = 1;
});
