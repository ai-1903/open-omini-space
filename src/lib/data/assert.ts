/**
 * 契约的**可执行**断言 —— 检查「实现守不守约」，不是「注册齐不齐」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它补的是 `check:data` 不查的那一半
 * ══════════════════════════════════════════════════════════════════════════
 * `pnpm check:data` 查的是**结构**：契约与取数有没有同时注册、`fields` 的键与
 * kind 相比快照有没有变。那些都是「声明层」的事，读的是 `collections.ts` 与
 * `__snapshots__/`，**一行数据都不碰**。
 *
 * 这个文件查的是另一件事：**把一份真实的（而且多带了字段的）数据喂进去之后，
 * `project()` 交出来的东西对不对。** 那些性质写在 `project.ts` 的文件头，但
 * 写在那里只是文档 —— 这里让它们变成会红的断言。
 *
 * ── 为什么不用测试框架 ──────────────────────────────────────────────────
 * 这里不 `import` 任何 `expect` / `describe`。函数不符合约定就**抛 `Error`**，
 * 调用方把它 `await` 在自己的测试或探针里，抛出去就是失败。这样它既能在
 * `scripts/` 的探针里跑，也能被将来的测试框架用，而这一层不必先选边。
 *
 * ── 怎么用 ──────────────────────────────────────────────────────────────
 *
 *   await assertDataContract(descriptor, sampleRow)
 *
 * `sampleRow` 应当是一份**故意的脏数据**：既包含契约声明的键，也包含几个
 * 契约没声明的（模拟「表里加了一列」）。断言会检查那些多余的键一个都没出去。
 */

import type { CollectionDescriptor } from "./contract";
import { keysOf, project } from "./project";

/**
 * 往样本行里塞的那个多余字段名。
 *
 * ⚠️ **固定的、而且长得不像真字段**。用 `probe-${Date.now()}` 这类每次不同的名字
 * 会让「上一次跑剩下的」既清不掉也数不到（`co-work.md` 坑 19-b）—— 这里虽然不写库、
 * 没有清理问题，但同一条道理：名字必须由这个文件**自己控制**，否则断言可能在检查
 * 一个恰好叫那个名字的真实列。
 */
const EXTRA_KEY = "__contract_probe_extra__";

/** 一句统一的报错前缀，方便 grep 到是谁抛的。 */
function fail(message: string): never {
  throw new Error(`契约断言失败：${message}`);
}

/**
 * 检查一个集合的契约与 `project()` 是否守约。
 *
 * 三条，都是「声明上写了、但实现可能不守」的：
 *
 *   1. **裁剪真的发生** —— 契约没声明的键，一个都不许出现在结果里。
 *      这一条防的是「表里加了一列，它顺着 adapter 一路漏到客户端」。
 *   2. **键集恰好等于契约声明的** —— 多了是泄漏（第 1 条的另一种形状），
 *      少了是 adapter 漏填（`project()` 会补上 `undefined`，所以「少键」在这里
 *      表现为「值是 undefined」，而那是 bug 不是正常的空值）。
 *   3. **`redact` 只能覆盖，不能增删键** —— 即使它返回了契约外的键也拦下来。
 *
 * 第 3 条是**唯一需要动手伪造一个坏实现**才能测的，而它抓的是一个真实存在的
 * 绕过路径：`redact` 的返回类型是 `Partial<T>`，那只是编译期约束，写的人一旦
 * 用 `as` 断言（从原始行里搬字段时很自然会那么写），多余键就会经 `Object.assign`
 * 进结果。断言在这里把编译期的约束补成运行时的。
 *
 * @param descriptor 要检查的集合契约。
 * @param sampleRow 一份样本数据。**应当故意多带几个契约没声明的键** ——
 *   只带契约内的键的话，第 1 条永远为真，等于没测。
 */
export async function assertDataContract<T extends object>(
  descriptor: CollectionDescriptor<T>,
  sampleRow: object,
): Promise<void> {
  const expected = keysOf(descriptor);

  if (expected.length === 0) {
    fail(`集合「${descriptor.id}」的 fields 是空的 —— 那多半不是本意。`);
  }

  /* ── 声明本身自洽：内部字段不该同时是对外字段 ───────────────────────── */

  const overlap = descriptor.internal.filter((key) => expected.includes(key));

  if (overlap.length > 0) {
    fail(
      `集合「${descriptor.id}」把 ${overlap.join("、")} 同时写进了 fields 与 internal。` +
        `内部字段是「故意不给外面的」，两者不可能同时成立。`,
    );
  }

  /* ── 一、裁剪真的发生 ───────────────────────────────────────────────── */

  const noisy = { ...sampleRow, [EXTRA_KEY]: "这个值不该出去" };
  const projected = project(descriptor, noisy) as Record<string, unknown>;

  if (EXTRA_KEY in projected) {
    fail(
      `集合「${descriptor.id}」把契约没声明的键「${EXTRA_KEY}」交给了调用方。` +
        `project() 只该复制 fields 里列出的键 —— 表里新增一列泄漏到外面的症状就是这一条。`,
    );
  }

  const leaked = Object.keys(projected).filter((key) => !expected.includes(key));

  if (leaked.length > 0) {
    fail(
      `集合「${descriptor.id}」的产物里有契约没声明的键：${leaked.join("、")}。` +
        `产出这一份的那个 adapter 多半在行上做了展开，而多带的字段是出不去的。`,
    );
  }

  /* ── 二、键集恰好等于契约声明的 ─────────────────────────────────────── */

  const missing = expected.filter((key) => !(key in projected));

  if (missing.length > 0) {
    fail(
      `集合「${descriptor.id}」的产物少了 ${missing.join("、")}。` +
        `project() 会为契约里每个键都写上值（没有就是 undefined），所以「键不在」` +
        `说明 fields 与实现的键名对不上，而不是「这一行恰好没有那个值」。`,
    );
  }

  /* ── 三、redact 只能覆盖，不能增删键 ─────────────────────────────────── */

  if (descriptor.redact) {
    /*
      伪造一个「使坏」的 redact：它照常返回原值，但额外塞一个契约外的键。
      这不是假想的写法 —— 从原始行里搬字段时用 `as` 断言一下，就会写成这样。
    */
    const tampered = {
      ...descriptor,
      redact: (row: T) =>
        ({ ...row, [EXTRA_KEY]: "redact 想塞进来的" }) as Partial<T>,
    } as CollectionDescriptor<T>;

    const afterRedact = project(tampered, sampleRow) as Record<string, unknown>;

    if (EXTRA_KEY in afterRedact) {
      fail(
        `集合「${descriptor.id}」的 redact 能把契约外的键（${EXTRA_KEY}）注入进产物。` +
          `Partial<T> 只是编译期约束，用 as 绕过去之后 Object.assign 会照单全收 —— ` +
          `project() 在合并 redact 的返回值时应当只认 fields 里声明过的键。`,
      );
    }

    const redactLeaked = Object.keys(afterRedact).filter(
      (key) => !expected.includes(key),
    );

    if (redactLeaked.length > 0) {
      fail(
        `集合「${descriptor.id}」的 redact 让产物多出了 ${redactLeaked.join("、")}。`,
      );
    }
  }
}
