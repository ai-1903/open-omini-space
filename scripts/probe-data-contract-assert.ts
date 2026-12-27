/**
 * 数据契约断言自身的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-data-contract-assert.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两件事，第二件比第一件要紧
 * ══════════════════════════════════════════════════════════════════════════
 * 1. 把 `assertDataContract` 跑在**每一个真实契约**上 —— 每一个都要守约。
 *    这是「表结构变更不冲垮外部接口」那句话的可执行形式。
 *
 *    ⚠️ 下面那个清单是**手写的**，所以第 ③ 节拿它与 `COLLECTIONS` 对账。
 *    **加契约时要记得往清单里加一条** —— 忘了的话对账会红，而那正是它红的意义。
 *
 * 2. 反过来验**断言本身有没有牙齿**：故意造几个坏实现，断言必须把它们拦下来。
 *    一个永远通过的断言比没有断言更坏，因为它看起来在工作。
 *
 * 第 2 节里那条「redact 往产物里注入契约外的键」是本探针存在的主要理由：它是
 * `project()` 里一条真实存在过的绕过路径（`Partial<T>` 只在编译期挡着，写的人
 * 用 `as` 绕一下，`Object.assign` 就照单全收），而修复它之前第 1 节对真实契约
 * 是全绿的 —— 因为现存契约里没有谁写错过。断言测的是**将来有人写错**。
 *
 * ⚠️ 主体包在 `main()` 里，不写顶层 await：这个仓库没有 `"type": "module"`，
 * `tsx` 按 CJS 转译，顶层 await 会报一句「不支持」的语法错，而那句话读起来
 * 完全不像「缺 type: module」（`co-work.md` 坑 10）。
 */

import * as C from "../src/lib/data/collections";

import { assertDataContract } from "../src/lib/data/assert";
import type { CollectionDescriptor } from "../src/lib/data/contract";
import { project } from "../src/lib/data/project";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/**
 * 探针里对契约的宽松视图。
 *
 * `CollectionDescriptor<T>` 上的 `fields` 是 `{ [K in keyof T]: FieldSpec }`，
 * 每个集合的 `T` 都不同，所以收进一个数组时没法保持各自的具体类型。断言本身
 * 仍是泛型的，这里只是把它们装进同一个列表。
 */
type AnyDescriptor = CollectionDescriptor<Record<string, unknown>>;

const ALL: Array<[string, AnyDescriptor]> = [
  ["ARTICLE_SUMMARY", C.ARTICLE_SUMMARY as unknown as AnyDescriptor],
  ["ARTICLE", C.ARTICLE as unknown as AnyDescriptor],
  ["ESSAY_SUMMARY", C.ESSAY_SUMMARY as unknown as AnyDescriptor],
  ["ESSAY", C.ESSAY as unknown as AnyDescriptor],
  ["ESSAY_TOPIC", C.ESSAY_TOPIC as unknown as AnyDescriptor],
  ["MOMENT_SUMMARY", C.MOMENT_SUMMARY as unknown as AnyDescriptor],
  ["MOMENT", C.MOMENT as unknown as AnyDescriptor],
  ["CATEGORY", C.CATEGORY as unknown as AnyDescriptor],
  ["TAG", C.TAG as unknown as AnyDescriptor],
  ["COMMENT", C.COMMENT as unknown as AnyDescriptor],
  ["LINKER_LINK", C.LINKER_LINK as unknown as AnyDescriptor],
  ["LINKER_CATEGORY", C.LINKER_CATEGORY as unknown as AnyDescriptor],
  ["LIVE_TEXT", C.LIVE_TEXT as unknown as AnyDescriptor],
  ["LIVE_TEXT_DETAIL", C.LIVE_TEXT_DETAIL as unknown as AnyDescriptor],
  ["GALLERY_PHOTO", C.GALLERY_PHOTO as unknown as AnyDescriptor],
  ["IDENTITY_PRODUCT", C.IDENTITY_PRODUCT as unknown as AnyDescriptor],
  ["IDENTITY_CLIENT", C.IDENTITY_CLIENT as unknown as AnyDescriptor],
  ["IDENTITY_CONSENT", C.IDENTITY_CONSENT as unknown as AnyDescriptor],
  ["IDENTITY_FEDERATION", C.IDENTITY_FEDERATION as unknown as AnyDescriptor],
  ["USER", C.USER as unknown as AnyDescriptor],
];

/**
 * 一份**故意的脏数据**：契约声明的键全给上，再额外塞两个绝不该出去的。
 *
 * 只给契约内的键的话，「裁掉了多余的」那一条永远为真，等于没测。
 */
function dirtySample(descriptor: AnyDescriptor): Record<string, unknown> {
  const row: Record<string, unknown> = {};

  for (const key of Object.keys(descriptor.fields)) {
    row[key] = "样本值（断言只看键，不看值）";
  }

  row["__table_only_column__"] = "表里才有的列";
  row["passwordHash"] = "更不该出去的东西";

  return row;
}

/** 断言「这一跑必须抛」。 */
async function rejects(run: () => Promise<void>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch {
    return true;
  }
}

async function main(): Promise<void> {
  section("① 全部真实契约都要守约");

  for (const [name, descriptor] of ALL) {
    try {
      await assertDataContract(descriptor, dirtySample(descriptor));
      ok(name, true);
    } catch (error) {
      ok(name, false, (error as Error).message.slice(0, 120));
    }
  }

  section("② 断言本身有牙齿：坏实现必须被拦下");

  const base = C.ARTICLE as unknown as AnyDescriptor;
  const baseSample = dirtySample(base);

  ok(
    "契约外多出来的键被拦下（把 fields 清空来模拟）",
    await rejects(async () => {
      await assertDataContract({ ...base, fields: {} }, baseSample);
    }),
  );

  ok(
    "fields 与 internal 重叠被拦下",
    await rejects(async () => {
      const firstKey = Object.keys(base.fields)[0] ?? "id";
      await assertDataContract(
        { ...base, internal: [...base.internal, firstKey] },
        baseSample,
      );
    }),
  );

  /*
    ⚠️ 这一条的语义在修 `project()` 前后**是不同的**，值得写下来。

    修之前，`assertDataContract` 能抓到它：坏 redact 注入的键真的进了产物，断言
    看见契约外的键就抛。

    修之后，`project()` 在合并 redact 的返回值时只认契约里声明过的键，多余的在
    那一层就被丢掉了 —— 于是断言看不到问题、也**不应该**抛。所以这条改成直接测
    `project` 的行为，因为那才是修复真正带来的保证：**它不依赖有没有人跑断言**。
  */
  const smuggler = {
    ...base,
    redact: (row: Record<string, unknown>) => ({
      ...row,
      __redact_smuggled__: "偷偷加进来的",
    }),
  } as unknown as AnyDescriptor;

  ok(
    "redact 想注入契约外的键，project 那一层就挡住了",
    !(
      "__redact_smuggled__" in
      (project(smuggler, baseSample) as Record<string, unknown>)
    ),
  );

  ok(
    "合规的 redact（只覆盖已有键的值）放行",
    !(await rejects(async () => {
      const fine = {
        ...base,
        redact: () => {
          const firstKey = Object.keys(base.fields)[0] ?? "id";
          return { [firstKey]: "被覆盖了" };
        },
      } as unknown as AnyDescriptor;

      await assertDataContract(fine, baseSample);
    })),
  );

  section("③ 样本本身够脏（不然第 1 节是假绿）");

  ok(
    "脏样本确实带了契约外的键",
    Object.keys(baseSample).some(
      (key) => !Object.keys(base.fields).includes(key),
    ),
  );

  /*
    ⚠️ **比的是 `COLLECTIONS`，不是写死的数字。**

    这一条原先写成 `ALL.length === 16`，而 16 就是它自己那个列表的长度 ——
    断言永远为真。后果是这条探针**悄悄停止覆盖**：契约从 16 涨到 20（友链两个、
    一言两个）的过程中，它一次都没红过，看起来一直在守着全部契约。

    📌 一个比没有断言更坏的东西，正是它自己文件头里写着的那句。
  */
  ok(
    "清单收全了（与 COLLECTIONS 对账）",
    ALL.length === C.COLLECTIONS.length,
    `探针收了 ${ALL.length} 个，契约共 ${C.COLLECTIONS.length} 个`,
  );

  console.log(`\n${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error("探针自身抛了异常：", error);
  process.exit(1);
});
