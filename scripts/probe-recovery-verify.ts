/**
 * 恢复密钥只读校验的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-recovery-verify.ts
 *
 * 必须带条件旗标：`lib/keyring` 下的模块都 import 了 server-only。
 *
 *
 *  夹具造在一个独立的名字上，不碰站点的真实数据钥匙
 *
 * 夹具名叫 `probe-recovery`（固定值，不用时间戳：上一次崩溃留下的行下一次也要能
 * 清掉）。造法与「转成高级保护」在同一把钥匙上做的两步相同：
 *
 *   ensure("probe-recovery")          建出第 1 代，SYSTEM_KEY 包
 *   rewrapToRecovery("probe-recovery")   改成由探针拿得到的一枚恢复密钥包，
 *                                         并把该密钥的明文返回给探针
 *
 * 于是「正确密钥 / 错一个字符 / 空串」三种输入都能真验，而 data 的钥匙
 * （站点的真实数据钥匙）一行都不动。收尾逐行删除夹具名下的行。
 *
 *
 *  核心断言是「调用前后状态不变」
 *
 * 校验函数与 unlock() 的差别只有一条：不写任何进程内存。该条守不住，
 * 「刚生成密钥」就会悄悄变成「站点已经解锁」，重启后需要人工解锁的真实边界
 * 随之消失 —— 所以探针要逐项比：进程缓存、保护级别、包裹行的密文。
 *
 * 判红方式（每条都要照做一次）：
 *   - 让 `canOpenWithRecoveryKey` 在成功后写 `memory()`（如 `cache.recoveryKek = kek`）
 *     令「恢复密钥 KEK 未进缓存」转红；
 *   - 把形状早退挪到 kekFromRecoveryKey 之后，位置判据转红；
 *   - 去掉 verifyRecoveryKeyAction 里的 requireEditor()，action 鉴权判据转红；
 *   - 让错误密钥也返回真，「改一个字符为假」转红。
 */

import "dotenv/config";

import { readFileSync } from "node:fs";

import {
  canOpenWithRecoveryKey,
  custodyOf,
  ensure,
  hasRecoveryKek,
  listGenerations,
  rewrapToRecovery,
  unlockedKeyIds,
} from "@/lib/keyring";
import {
  deleteEntry,
  listAllEntries,
  listEntries,
  type KeyringEntry,
} from "@/lib/keyring/store";

/* --- 断言 --- */

let passed = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ok    ${label}`);
  } else {
    failures.push(`${label}${detail ? ` - ${detail}` : ""}`);
    console.log(`  FAIL  ${label}${detail ? ` - ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n== ${name}`);
}

let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("\n警告：探针在打印结果之前就退出了，该情况算失败，不算通过。");
  process.exitCode = 1;
});

/* --- 夹具 --- */

const NAME = "probe-recovery";

/**
 * 调一次校验；抛错时返回 `"threw"`。
 *
 * 包一层是判据本身的要求：形状判据若被挪到 KEK 派生之后，「空串」调用会
 * 直接抛（`kekFromRecoveryKey` 对长度不对的输入抛错），探针会以异常退出 ——
 * 而「崩掉」与「断言转红」在报告里是两回事。包起来之后，顺序被改坏会落成一条
 * 明确的 FAIL。
 */
async function verify(
  recoveryKey: string,
  name: string = NAME,
): Promise<boolean | "threw"> {
  try {
    return await canOpenWithRecoveryKey(recoveryKey, name);
  } catch {
    return "threw";
  }
}

/** 把恢复密钥里的某一个十六进制字符换掉，保持形状合法。 */
function tweak(recoveryKey: string): string {
  const chars = [...recoveryKey];

  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (char === undefined || !/[0-9a-f]/.test(char)) continue;

    chars[index] = char === "a" ? "b" : "a";
    return chars.join("");
  }

  return recoveryKey;
}

/** 夹具钥匙的全部行。用于逐字节比对。 */
async function fixtureRows(): Promise<KeyringEntry[]> {
  return (await listAllEntries()).filter((row) => row.name === NAME);
}

/**
 * 清掉夹具名字下的全部行（上一次崩溃留下的也算）。
 *
 * 逐行走 store 的 `deleteEntry`，不走 `removeGeneration()` —— 后者刻意拒绝删
 * 「当前在用的代」（该闸给生产轮换用：删掉后本轮换到哪儿就无从回答）。
 * 夹具的当前代由探针自造，无该含义；而清理必须做干净。
 * 判据是行的 name 等于夹具名：站点的真实钥匙不叫该名，一行都不会碰到。
 */
async function cleanup(): Promise<void> {
  for (const row of await listEntries(NAME)) {
    await deleteEntry(row.id);
  }
}

/* --- 源码判据的小工具 --- */

/**
 * 从源码里切出一个函数的整段声明：从标记处到下一个顶层 export。
 *
 * 注意：不按花括号配平切。签名里的花括号不止一处（参数类型 `input: { … }`、
 * 返回类型 `Promise<ActionResult<{ matches: boolean }>>`），配平式实现会在返回
 * 类型该对花括号上提前收尾，片段里无函数体 —— 于是位置类判据假绿。
 */
function functionSlice(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start < 0) return "";

  const rest = source.slice(start + marker.length);
  const next = rest.indexOf("\nexport ");

  return next < 0
    ? source.slice(start)
    : source.slice(start, start + marker.length + next);
}

/**
 * 去掉注释之后再判据。
 *
 * 独立验收在本项目抓到过一类缺陷：断言「源码里是否含某个字符串」，而注释里写一句
 * 同名的话就能让其变绿。剥掉注释之后，能撑住判据的只剩真实代码。
 */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/* --- 主体 --- */

async function main(): Promise<void> {
  await cleanup();

  /* --- A. 夹具 --- */
  section("A. 夹具");

  let recoveryKey: string;

  try {
    await ensure(NAME);
    recoveryKey = await rewrapToRecovery(NAME);
  } catch (error) {
    console.error(
      `[前置条件不满足] 造不出夹具（多半是 SYSTEM_KEY 不可用）：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    console.error("退出码 2（未执行）。");
    process.exit(2);
  }

  ok("夹具的当前代已建出", (await listGenerations(NAME)).length === 1);
  ok("夹具已改由恢复密钥包", (await custodyOf(NAME)) === "recovery");

  /*
    状态快照必须在任何一次校验调用之前拍。

    起初快照拍在 B 段之后，于是 B 段几次调用已经把缓存改了 —— 拍到的就是「已经
    变了」的状态，D 段前后自然相等，断言恒绿。独立验收在本项目抓到过同形状的缺陷
    （判据的作用域要等于问题的作用域），此处记一笔。
  */
  const cacheBefore = {
    recoveryKek: hasRecoveryKek(),
    unlocked: [...unlockedKeyIds()].sort(),
  };
  const fixtureBefore = JSON.stringify(await fixtureRows());
  const custodyFixtureBefore = await custodyOf(NAME);
  const custodyDataBefore = await custodyOf("data");

  /* --- B. 三种输入 --- */
  section("B. 输入判据");

  ok("正确密钥为真", (await verify(recoveryKey)) === true);
  ok("改一个字符为假", (await verify(tweak(recoveryKey))) === false);
  ok("空串为假", (await verify("")) === false);
  ok("短串为假", (await verify("a1b2")) === false);
  ok(
    "不含该名字时为假",
    (await verify(recoveryKey, "probe-recovery-missing")) === false,
  );

  /* --- C. 形状不对时早退（源码位置判据） --- */
  section("C. 形状早退");

  const keyringSource = readFileSync("src/lib/keyring/index.ts", "utf8");
  const verifyBody = withoutComments(
    functionSlice(keyringSource, "export async function canOpenWithRecoveryKey"),
  );

  const shapeAt = verifyBody.indexOf("isWellFormedRecoveryKey");
  const kekAt = verifyBody.indexOf("kekFromRecoveryKey");
  const entryAt = verifyBody.indexOf("findActiveEntry");

  ok("函数体切得出来", verifyBody.length > 0);
  ok("形状判据在派生 KEK 之前", shapeAt >= 0 && shapeAt < kekAt, `${shapeAt} / ${kekAt}`);
  ok("形状判据在读钥匙行之前", shapeAt >= 0 && shapeAt < entryAt, `${shapeAt} / ${entryAt}`);

  /* --- D. 调用前后状态不变（核心） --- */
  section("D. 状态不变");

  // 再补一次三种输入，然后与 A 段末尾拍的快照比。
  await verify(recoveryKey);
  await verify(tweak(recoveryKey));
  await verify("");

  const cacheAfter = {
    recoveryKek: hasRecoveryKek(),
    unlocked: [...unlockedKeyIds()].sort(),
  };

  ok(
    "恢复密钥 KEK 未进缓存",
    cacheAfter.recoveryKek === cacheBefore.recoveryKek,
    `${cacheBefore.recoveryKek} / ${cacheAfter.recoveryKek}`,
  );
  ok(
    "解锁缓存未多出条目",
    JSON.stringify(cacheAfter.unlocked) === JSON.stringify(cacheBefore.unlocked),
    `${cacheBefore.unlocked.length} / ${cacheAfter.unlocked.length}`,
  );
  ok(
    "包裹行的密文逐字节不变",
    JSON.stringify(await fixtureRows()) === fixtureBefore,
  );
  ok(
    "夹具当前代的保护级别不变",
    (await custodyOf(NAME)) === custodyFixtureBefore,
  );
  ok(
    "站点真实数据钥匙的保护级别不变",
    (await custodyOf("data")) === custodyDataBefore,
  );

  /* --- E. Server Action 鉴权 --- */
  section("E. Server Action");

  const actionSource = readFileSync(
    "src/lib/actions/butterfly-lock.ts",
    "utf8",
  );
  const actionBody = withoutComments(
    functionSlice(actionSource, "export async function verifyRecoveryKeyAction"),
  );

  ok("action 函数切得出来", actionBody.length > 0);
  ok("action 带 requireEditor", actionBody.includes("await requireEditor()"));
  ok(
    "鉴权发生在调用校验之前",
    actionBody.indexOf("await requireEditor()") >= 0 &&
      actionBody.indexOf("await requireEditor()") <
        actionBody.indexOf("await canOpenWithRecoveryKey("),
  );
  ok(
    "返回值只有 matches，不回显输入",
    actionBody.includes("ok({ matches })") && !actionBody.includes("message:"),
  );

  /* --- F. 清理与残留 --- */
  section("F. 清理与残留");

  await cleanup();

  ok("夹具行已清空", (await fixtureRows()).length === 0);
}

main()
  .then(() => {
    console.log(`\n汇总：通过 ${passed} / 失败 ${failures.length}`);

    if (failures.length > 0) {
      console.log("\n失败清单：");
      for (const failure of failures) console.log(`  FAIL  ${failure}`);
    }

    reported = true;
    process.exit(failures.length === 0 ? 0 : 1);
  })
  .catch(async (error) => {
    console.error("\n警告：探针抛错，尽力清理后退出：", error);

    try {
      await cleanup();
    } catch (cleanupError) {
      console.error("警告：清理也失败了：", cleanupError);
    }

    reported = true;
    process.exitCode = 1;
  });
