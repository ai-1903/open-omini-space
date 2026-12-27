/**
 * 投影 —— **物理行 → 对外形状。全项目唯一的裁剪点。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么裁剪只在一处，而且在这里
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 取数的那一层（`adapters.ts`）**只返回一个「可能多带了字段」的普通对象**，
 * 它**没有交付权** —— 它交给调用方的每一步都要先过这里。
 *
 * 于是「某个 adapter 忘了裁剪，把 `passwordHash` 交出去了」这件事
 * **在结构上做不到**，而不是靠每个 adapter 的作者自觉。
 *
 * ⚠️ 这是这一层里最要紧的一条设计。任何「让 adapter 直接返回成品」的改动
 * 都会把这条保证退化成一句约定 —— 而约定这种东西，正是这个模块要取代的。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它裁的是**键**，不是值
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 值的形状（`Date` 要变成 ISO 字符串、`coverMediaId` 要换成解析好的地址）
 * 由 adapter 负责 —— 只有它知道那一行长什么样。
 *
 * 这里只问答一个问题：**「这一份数据里，哪些键允许出去？」**
 * 答案写在契约的 `fields` 里，一个字不多。
 *
 * 📌 所以「表里加了一列」这件事对这里的含义是**零**：契约没改，键集就不变，
 * 那一列永远出不去。这正是站主要的「数据结构的变更不能过度影响外部接口」。
 */

import type { CollectionDescriptor } from "./contract";

/**
 * 把一份（可能多带了字段的）数据削成契约形状。
 *
 * 四条性质：
 *   · **键恰好是 `descriptor.fields` 的键** —— 多的丢掉，少的不补（缺字段是 bug，
 *     应当由探针抓出来，而不是在这里悄悄给个 `undefined` 蒙混过去）；
 *   · **键的顺序按契约声明** —— 让序列化结果稳定，输出可以直接 diff；
 *   · **不修改入参** —— 返回新对象；
 *   · **契约声明了 `redact` 就一定跑**，跑在复制之后（见下）。
 */
export function project<T extends object>(
  descriptor: CollectionDescriptor<T>,
  row: object,
): T {
  const source = row as Record<string, unknown>;
  const projected: Record<string, unknown> = {};

  for (const key of Object.keys(descriptor.fields)) {
    projected[key] = source[key];
  }

  /*
    ── 行条件派生（`redact`）──────────────────────────────────────────────

    ⚠️ **顺序是「先复制、后派生」，两个理由都不能反**：

      1. `redact` 看到的是**契约形状**的对象，不是原始行。所以它只能用对外字段
         做判断 —— 让它看不见内部字段，就不会有人把「内部字段参与了对外值的计算」
         这件事藏进这里（`contract.ts` 的 `redact` 那段有详细说明）。
      2. 它**只能覆盖**（返回 `Partial<T>`），不能增删键。所以「少写了一个键」这件事
         在类型上就不成立 —— 复制那一遍已经把全部键铺好了。

    📌 它由这里**无条件**执行，与裁剪同一条道理：契约声明了就跑，调用方与 adapter
    都没有绕过的口子。第一个要用它的是评论那条「锁定时抹掉正文」的规则 ——
    在那之前它**没有家**，来龙去脉见 `docs/data-contract.md` §9。
  */
  if (descriptor.redact) {
    const patch = descriptor.redact(projected as T) as Record<string, unknown>;

    /*
      ⚠️ **逐键判断，不是 `Object.assign`。**

      `redact` 的返回类型是 `Partial<T>`，但那只是**编译期**约束：写的人用
      `as` 断言一下（从原始行里搬字段时很自然会那么写），一个契约外的键就会跟着
      回来，而 `Object.assign` 会照单全收。那一刻「契约没声明的键出不去」这条
      保证就失效了，而且没有任何征兆。

      改成只认 `fields` 里声明过的键之后，那条保证从「写 redact 的人记得别多返回」
      重新变成**结构上做不到** —— 与这个文件的其余部分同一个道理。

      判据：`scripts/probe-data-contract-assert.ts` 第 2 节。
    */
    for (const key of Object.keys(descriptor.fields)) {
      if (Object.hasOwn(patch, key)) {
        projected[key] = patch[key];
      }
    }
  }

  return projected as T;
}

/** 同一件事，对一页做。 */
export function projectAll<T extends object>(
  descriptor: CollectionDescriptor<T>,
  rows: readonly object[],
): T[] {
  return rows.map((row) => project(descriptor, row));
}

/**
 * 契约声明的键集（顺序与声明一致）。
 *
 * ⚠️ 守卫与探针用它和 `project()` 的产物对账 ——
 * **两者必须永远一致，而它们是同一个来源**（`descriptor.fields`），
 * 所以「不一致」这件事不需要靠人去记得同步。
 */
export function keysOf<T extends object>(
  descriptor: CollectionDescriptor<T>,
): string[] {
  return Object.keys(descriptor.fields);
}
