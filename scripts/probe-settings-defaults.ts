/**
 * 设置注册表的**自洽性**探针：每一条出厂默认值都说得通吗。
 *
 *   npx tsx scripts/probe-settings-defaults.ts
 *
 * 纯逻辑，不连库、不写库 —— 它读的是注册表本身。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它：`default: Json` 是必填的，所以「有没有默认值」由 tsc 保证
 * ══════════════════════════════════════════════════════════════════════════
 * 类型只保证**存在**，保证不了**说得通**。下面这几条都是类型管不到的：
 *
 *   1. **默认值过不了自己的校验** —— 这一条最要命，因为它的症状是「设置页什么都不改、
 *      直接点保存，被拒了」。而那是站主在新站点上最可能做的第一件事。
 *   2. **两条描述符用了同一个 key** —— `SETTINGS_BY_KEY` 那个 Map 会让后一条静默覆盖
 *      前一条，而设置页会照着注册表渲染出**两个**同名输入框，存的时候互相打架。
 *   3. **`seedDefaults()` 漏了谁** —— 它按 `seed !== false` 筛。合法的排除（比如
 *      「这条由代码接管、不进库」）与**手滑写错**长得一模一样，所以这里把被排除的
 *      逐条打印出来，让排除是**显式**的。
 *   4. **`visibleWhen` 指着一个不存在的 key** —— 那会让那个字段**永远不显示**，
 *      而界面上看起来一切正常（只是少了一个输入框，没人会发现自己没看到什么）。
 *      同一个后果还有两种成因：集合判断（`{ key, in }`）给了空集合，或者给了
 *      被依赖项**根本没有**的取值。
 *   5. **默认值不能原样过一遍 JSON** —— 它要存进 `jsonb`。`undefined` 会在
 *      `JSON.stringify` 时被整个丢掉，于是存进去的东西与注册表里写的不一样。
 */

import {
  SETTINGS,
  SETTINGS_BY_KEY,
  seedDefaults,
} from "@/lib/settings/registry";
import { valueSchemaFor } from "@/lib/settings/schema";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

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

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

function main(): void {
  console.log(`注册表里共 ${SETTINGS.length} 条设置。`);

  /* ---------------------------------------------------------------- */
  section("① key 唯一，且能被查回来");

  const seen = new Map<string, number>();
  const duplicated: string[] = [];

  for (const descriptor of SETTINGS) {
    const count = (seen.get(descriptor.key) ?? 0) + 1;
    seen.set(descriptor.key, count);
    if (count === 2) duplicated.push(descriptor.key);
  }

  ok(
    "没有重复的 key",
    duplicated.length === 0,
    duplicated.length > 0 ? `重复：${duplicated.join("、")}` : "",
  );
  ok("SETTINGS_BY_KEY 与 SETTINGS 条数一致", SETTINGS_BY_KEY.size === seen.size);

  for (const descriptor of SETTINGS) {
    if (SETTINGS_BY_KEY.get(descriptor.key) !== descriptor) {
      ok(`${descriptor.key} 能在索引里查到同一条`, false, "索引与数组不一致");
      return;
    }
  }
  ok("每一条都能在索引里查到同一条", true);

  /* ---------------------------------------------------------------- */
  section("② 默认值通过它自己的校验（最重要的一条）");

  const rejected: string[] = [];

  for (const descriptor of SETTINGS) {
    const schema = valueSchemaFor(descriptor);
    const parsed = schema.safeParse(descriptor.default);

    if (!parsed.success) {
      rejected.push(descriptor.key);
      ok(
        `${descriptor.key} 的默认值合法`,
        false,
        parsed.error.issues[0]?.message ?? "校验失败",
      );
    }
  }

  if (rejected.length === 0) {
    ok(`全部 ${SETTINGS.length} 条的默认值都能通过自己的 schema`, true);
  }

  /* ---------------------------------------------------------------- */
  section("③ 默认值能原样存进 jsonb");

  const lossy: string[] = [];

  for (const descriptor of SETTINGS) {
    const survived = JSON.parse(JSON.stringify(descriptor.default)) as unknown;

    if (JSON.stringify(survived) !== JSON.stringify(descriptor.default)) {
      lossy.push(descriptor.key);
    }
  }

  ok(
    "没有默认值在 JSON 往返中被改变（`undefined` 会被 `JSON.stringify` 丢掉）",
    lossy.length === 0,
    lossy.length > 0 ? `受影响：${lossy.join("、")}` : "",
  );

  /* ---------------------------------------------------------------- */
  section("④ 种子覆盖：谁会被写进库，谁不会");

  const seeded = new Set(seedDefaults().map((row) => row.key));
  const skipped = SETTINGS.filter((descriptor) => descriptor.seed === false);

  console.log(`  会入种的：${seeded.size} 条`);
  console.log(
    `  明确排除的：${skipped.length} 条${skipped.length > 0 ? "" : "（没有）"}`,
  );
  for (const descriptor of skipped) {
    console.log(`      · ${descriptor.key}`);
  }

  ok(
    "每一条要么入种、要么被显式标了 `seed: false`",
    seeded.size + skipped.length === SETTINGS.length,
    `入种 ${seeded.size} + 排除 ${skipped.length} ≠ 总数 ${SETTINGS.length}`,
  );

  const unseededWithoutFlag = SETTINGS.filter(
    (descriptor) => descriptor.seed !== false && !seeded.has(descriptor.key),
  );
  ok(
    "没有被静默漏掉的（既没入种、也没标 `seed: false`）",
    unseededWithoutFlag.length === 0,
    unseededWithoutFlag.map((d) => d.key).join("、"),
  );

  const seededValues = new Map(
    seedDefaults().map((row) => [row.key, row.value] as const),
  );
  const mismatched = SETTINGS.filter(
    (descriptor) =>
      descriptor.seed !== false &&
      JSON.stringify(seededValues.get(descriptor.key)) !==
        JSON.stringify(descriptor.default),
  );
  ok(
    "入种的值就是注册表里那个 `default`（不是另一个数）",
    mismatched.length === 0,
    mismatched.map((d) => d.key).join("、"),
  );

  /* ---------------------------------------------------------------- */
  section("⑤ visibleWhen 的依赖说得通");

  const dangling: string[] = [];

  for (const descriptor of SETTINGS) {
    const condition = descriptor.visibleWhen;
    if (!condition) continue;

    if (!SETTINGS_BY_KEY.has(condition.key)) {
      dangling.push(`${descriptor.key} → ${condition.key}`);
    }
  }

  ok(
    "没有悬空的依赖",
    dangling.length === 0,
    dangling.length > 0 ? `指向了不存在的 key：${dangling.join("、")}` : "",
  );

  /*
    集合判断（`in`）特有的两种静默错误，与「指向不存在的 key」同一类：条件永远不成立，
    于是那一项**永远不显示**，而界面上看起来只是少了一个输入框。

    候选值只在被依赖项**声明了 `options`** 时才逐一核对 —— `boolean` 这类项的值
    本来就不在选项清单里，对它检查只会误报。
  */
  const deadCandidates: string[] = [];

  for (const descriptor of SETTINGS) {
    const condition = descriptor.visibleWhen;
    if (!condition || !("in" in condition)) continue;

    if (condition.in.length === 0) {
      deadCandidates.push(`${descriptor.key} → 空集合`);
      continue;
    }

    const target = SETTINGS_BY_KEY.get(condition.key);
    const options = target?.constraints?.options;
    if (!options) continue;

    const allowed = new Set(options.map((option) => option.value));
    const missing = condition.in.filter(
      (candidate) => typeof candidate === "string" && !allowed.has(candidate),
    );

    if (missing.length > 0) {
      deadCandidates.push(
        `${descriptor.key} → ${missing.join("、")} 不在 ${condition.key} 的选项里`,
      );
    }
  }

  ok(
    "集合判断的候选值都真的可能成立",
    deadCandidates.length === 0,
    deadCandidates.join("；"),
  );

  /* ---------------------------------------------------------------- */
  section("⑥ 数值滑动条的范围与定点说得通");

  /*
    这一节存在的理由与 ⑤ 相同：这些错误都**不会报错**，只会让控件看起来怪。
    范围写反了滑条拖不动，定点落在范围外则永远按不亮 —— 而两种症状都像是「这个控件
    本来就这样」，没人会去翻注册表。

    `default` 落不落在范围里由 ② 管（它会跑一遍自己的 schema），这里不重复。
  */
  const badSliders: string[] = [];

  for (const descriptor of SETTINGS) {
    if (descriptor.control !== "number-slider") continue;

    const min = descriptor.constraints?.min;
    const max = descriptor.constraints?.max;

    if (min === undefined || max === undefined) {
      badSliders.push(`${descriptor.key} → 没有声明 min / max`);
      continue;
    }

    if (min >= max) {
      badSliders.push(`${descriptor.key} → min (${min}) 不小于 max (${max})`);
      continue;
    }

    const stops = descriptor.constraints?.presets ?? [];
    const outside = stops.filter((stop) => stop < min || stop > max);

    if (outside.length > 0) {
      badSliders.push(
        `${descriptor.key} → 定点 ${outside.join("、")} 落在 ${min}..${max} 之外`,
      );
    }

    if (new Set(stops).size !== stops.length) {
      badSliders.push(`${descriptor.key} → 定点有重复`);
    }
  }

  ok(
    "范围与定点都落在自己声明的区间里",
    badSliders.length === 0,
    badSliders.join("；"),
  );

  /* ---------------------------------------------------------------- */

  const total = pass + fail;
  console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);

  process.exit(fail === 0 ? 0 : 1);
}

main();
