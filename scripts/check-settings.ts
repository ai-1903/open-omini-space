/**
 * 每一条设置的**默认值**都要能走完两个边界。
 *
 *   pnpm check:settings
 *
 * 纯逻辑，不碰数据库。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么值得长期留着
 * ══════════════════════════════════════════════════════════════════════════
 * 一条设置在代码里要穿过两个校验边界，而它们**分别**可能拒绝它：
 *
 *   `formSchemaFor`   浏览器提交上来的字符串（或多值控件的字符串数组）→ 声明的类型
 *   `valueSchemaFor`  准备写进 JSONB 的那个值
 *
 * 默认值本身是注册表写的，看起来一定合法 —— 但它与控件类型是两个地方声明的。把
 * 一个 `select` 的默认值写成不在 `options` 里的字符串、把一个 `number` 的默认值写成
 * 超出 `min`/`max` 的数、把多值控件的默认值写成不是数组 —— 这些**都不会编译报错**，
 * 症状是打开那一页就报校验错误，或者保存按钮永远失败。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它还钉住了一个真实修掉的 bug
 * ══════════════════════════════════════════════════════════════════════════
 * 保存设置的那段代码原来只看 `checkbox-list` 一种多值控件，于是 `media-list`
 * （「预设封面」）提交上来的数组被**折叠成最后一个字符串**，再喂给期望数组的 schema
 * —— 那一项永远保存失败。见 `MULTI_VALUE_CONTROLS` 上的注释。
 *
 * 所以下面那个 `submitted()` **照着 action 的逻辑复刻**：先按 `MULTI_VALUE_CONTROLS`
 * 决定是数组还是字符串，再交给 `formSchemaFor`。如果哪天有人把那个判断改回去，
 * 这里的 `media-list` 用例会立刻红。
 */

import {
  MULTI_VALUE_CONTROLS,
  SETTINGS,
  type SettingDescriptor,
} from "../src/lib/settings/registry";
import { formSchemaFor, valueSchemaFor } from "../src/lib/settings/schema";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/* -------------------------------------------------------------------------- */
/* 复刻提交形态                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 一个浏览器可能为这条设置提交的东西。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两个细节是刻意的
 * ══════════════════════════════════════════════════════════════════════════
 *   1. **多值控件带上空串哨兵。** 界面上那组输入永远多提交一个空串（见
 *      `SortableListField` 与 `checkbox-list` 的文件头）。schema 必须滤掉它，而
 *      「滤掉之后还剩什么」正是要验的。
 *   2. **单值控件走 `all[all.length - 1]`。** 与 `saveSettingsAction` 里那一行一字
 *      不差 —— 一个真实的表单可能提交出多个同名字段（比如一对 checkbox），它取最后
 *      一个。
 */
function submitted(descriptor: SettingDescriptor): string | string[] {
  const value = descriptor.default;

  if (MULTI_VALUE_CONTROLS.has(descriptor.control)) {
    const items = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
    return ["", ...items];
  }

  if (descriptor.control === "boolean") return value === true ? "true" : "false";
  if (descriptor.control === "json") return JSON.stringify(value);

  return String(value);
}

/* -------------------------------------------------------------------------- */
/* 用例                                                                        */
/* -------------------------------------------------------------------------- */

function main(): void {
  section("每一条设置：默认值能穿过两个边界");

  const broken: string[] = [];

  for (const descriptor of SETTINGS) {
    const stored = valueSchemaFor(descriptor).safeParse(descriptor.default);

    if (!stored.success) {
      broken.push(
        `${descriptor.key}（存储侧）：${stored.error.issues.map((i) => i.message).join("；")}`,
      );
      continue;
    }

    const form = formSchemaFor(descriptor);
    // `custom` 没有表单控件，它不参与提交。
    if (!form) continue;

    const parsed = form.safeParse(submitted(descriptor));

    if (!parsed.success) {
      broken.push(
        `${descriptor.key}（表单侧）：${parsed.error.issues.map((i) => i.message).join("；")}`,
      );
      continue;
    }

    /*
      表单解析出来的值还要**再**过一遍存储侧。

      两处各验各的，会漏掉「表单放行的东西存储侧不收」这类不一致 —— 而它在真实
      提交上的表现是：表单校验通过、保存时报一个看不懂的错。
    */
    const reStored = valueSchemaFor(descriptor).safeParse(parsed.data);
    if (!reStored.success) {
      broken.push(
        `${descriptor.key}（表单通过但存储侧拒绝）：${reStored.error.issues
          .map((i) => i.message)
          .join("；")}`,
      );
    }
  }

  ok(
    `${SETTINGS.length} 条设置的默认值都能往返`,
    broken.length === 0,
    broken.join("\n          "),
  );

  /* ---------------------------------------------------------------- */
  section("多值控件的集合");

  for (const control of ["checkbox-list", "media-list", "sortable-list"] as const) {
    ok(`${control} 被登记为多值控件`, MULTI_VALUE_CONTROLS.has(control));
  }
  ok(
    "单值控件没有被误登记",
    !MULTI_VALUE_CONTROLS.has("text") && !MULTI_VALUE_CONTROLS.has("number"),
  );

  /*
    这一条就是那个 bug 的护栏。

    `media-list` 一旦不在这个集合里，保存那段代码会把它折叠成字符串，而下面这个断言
    复刻的正是那个过程 —— 它会立刻变成红的。
  */
  const mediaList = SETTINGS.find((d) => d.control === "media-list");
  ok(
    "存在一个 media-list 设置项，且它不会被折叠成单值",
    mediaList !== undefined &&
      MULTI_VALUE_CONTROLS.has(mediaList.control) &&
      Array.isArray(submitted(mediaList)) &&
      formSchemaFor(mediaList)?.safeParse(submitted(mediaList)).success === true,
    mediaList ? mediaList.key : "注册表里没有 media-list 设置项",
  );

  /* ---------------------------------------------------------------- */
  section("有序列表：顺序、哨兵、认不出的项");

  const sortable = SETTINGS.find((d) => d.control === "sortable-list");

  if (!sortable) {
    ok("注册表里有一个 sortable-list 设置项", false);
  } else {
    const form = formSchemaFor(sortable);
    const options = (sortable.constraints?.options ?? []).map((o) => o.value);

    ok("它有可选项", options.length > 0);

    // 顺序必须原样保住 —— 对排序类控件那正是值的全部意义。
    const ordered = options.slice(0, 2);
    const parsed = form?.safeParse(["", ...ordered]);
    ok(
      "顺序原样保留",
      parsed?.success === true && JSON.stringify(parsed.data) === JSON.stringify(ordered),
      parsed?.success ? JSON.stringify(parsed.data) : "解析失败",
    );

    ok(
      "空值哨兵被滤掉（一个都没选时得到空数组）",
      JSON.stringify(form?.safeParse([""]).data) === "[]",
    );

    /*
      认不出的选项要被拒绝。

      这一条是这个控件与 `checkbox-list` 的关键差别：后者的选项在数据库里，校验层
      认不出哪个合法，所以只能放行；而这一个的选项在代码里，拒绝得了。
    */
    const bogus = form?.safeParse(["", "definitely-not-a-provider"]);
    ok(
      "认不出的选项被拒绝",
      bogus?.success === false,
      bogus?.success ? "竟然通过了" : "",
    );

    const tooMany = form?.safeParse([
      "",
      ...Array.from({ length: options.length + 1 }, (_, index) => `x${index}`),
    ]);
    ok("超过 maxItems 会被拒绝", tooMany?.success === false);
  }
}

main();

console.log(`\n结果：${pass} 通过，${fail} 失败`);

if (fail > 0) {
  process.exit(1);
}
