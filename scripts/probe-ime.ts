/**
 * 输入法按键判据的探针。
 *
 *   npx tsx scripts/probe-ime.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉的是「两条判据都在」，而不是「认得出组字」
 * ══════════════════════════════════════════════════════════════════════════
 * `isImeKeyEvent` 有两个来源：标准的 `isComposing` 与那个已经废弃、但输入法
 * 至今依赖的 `keyCode === 229`。它们覆盖的浏览器不完全重合 —— 删掉任何一条，
 * 都会在某一部分浏览器上静默失效，而那**不会报错**，只是那些用户觉得输入框
 * 怪怪的。所以下面逐个来源单独钉一条。
 *
 * ⚠️ 这个探针**测不了真正要紧的那件事**：Safari 上 compositionend 与 keydown
 * 的先后时序。那要真机 + 真输入法，见 hooks/use-ime-guard.ts 的说明。
 */

import { isImeKeyEvent } from "../src/lib/ime";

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

console.log("\n── ① 两个来源各自都认");

ok("isComposing 为真", isImeKeyEvent({ isComposing: true }));
ok("keyCode 是 229（输入法在消化这次按键）", isImeKeyEvent({ keyCode: 229 }));
ok(
  "两个同时为真",
  isImeKeyEvent({ isComposing: true, keyCode: 229 }),
);

console.log("\n── ② 普通按键不许被吞（吞错了就是「按 Enter 没反应」）");

ok("普通的 Enter", !isImeKeyEvent({ isComposing: false, keyCode: 13 }));
ok("普通的 Escape", !isImeKeyEvent({ isComposing: false, keyCode: 27 }));
ok("方向键", !isImeKeyEvent({ isComposing: false, keyCode: 40 }));
ok("一个标记都没有", !isImeKeyEvent({}));
ok("isComposing 显式为 false", !isImeKeyEvent({ isComposing: false }));
ok("只有别的 keyCode", !isImeKeyEvent({ keyCode: 65 }));

console.log("\n── ③ 边界：别把 falsy 当成真");

ok(
  "isComposing 是 undefined",
  !isImeKeyEvent({ isComposing: undefined, keyCode: undefined }),
);
ok("keyCode 是 0", !isImeKeyEvent({ keyCode: 0 }));

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
