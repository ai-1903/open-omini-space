/**
 * 修饰键点击的探针。
 *
 *   npx tsx scripts/probe-modifier-click.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是「四个键都算」，不是「Cmd 算」
 * ══════════════════════════════════════════════════════════════════════════
 * 这个判据的失效方式很具体：有人觉得「Cmd 点击」是主要场景，把 `shiftKey` 或
 * `altKey` 从那个 `||` 链里去掉。去掉之后**在 Mac 上点一遍还是好的** ——
 * 被弄坏的是 Windows 与 Linux 的 Ctrl、以及少数人的 Shift / Alt，
 * 而那三种情况不会有人来报。
 *
 * 所以下面逐个键单独钉一条，而不是只测一个「按住 Cmd」。
 *
 * 不需要数据库、不需要浏览器：判据是纯函数，喂字面量就够了。
 */

import { hasModifierKey } from "../src/lib/modifier-click";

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
  console.log(`\n── ${name}`);
}

/** 造一个只带四个修饰键的对象 —— 正是函数收窄之后的入参形状。 */
function click(
  modifiers: Partial<
    Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>
  > = {},
) {
  return {
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  };
}

/* -------------------------------------------------------------------------- */

section("① 四个修饰键各自都算");

ok("Cmd（macOS 的新标签页）", hasModifierKey(click({ metaKey: true })));
ok("Ctrl（Windows 与 Linux 的新标签页）", hasModifierKey(click({ ctrlKey: true })));
ok("Shift（新窗口）", hasModifierKey(click({ shiftKey: true })));
ok("Alt（下载）", hasModifierKey(click({ altKey: true })));

section("② 一个都不按时不算 —— 否则整个交互都不接管了");

ok("普通的左键点击", !hasModifierKey(click()));
ok(
  "四个键显式写成 false",
  !hasModifierKey(
    click({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }),
  ),
);

section("③ 组合键");

ok("Cmd+Shift", hasModifierKey(click({ metaKey: true, shiftKey: true })));
ok("Ctrl+Alt", hasModifierKey(click({ ctrlKey: true, altKey: true })));
ok("Ctrl+Shift+Alt", hasModifierKey(click({ ctrlKey: true, shiftKey: true, altKey: true })));

section("④ 多出来的属性不影响判据");

const noisy = {
  ...click({ metaKey: true }),
  button: 0,
  clientX: 120,
  clientY: 340,
  detail: 1,
} as unknown as Parameters<typeof hasModifierKey>[0];

ok("带 button / clientX 等字段的事件形状照样认得出", hasModifierKey(noisy));

/* -------------------------------------------------------------------------- */

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
