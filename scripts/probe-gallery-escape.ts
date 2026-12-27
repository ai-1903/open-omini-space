/**
 * 媒体图库收层判据的探针。
 *
 *   npx tsx scripts/probe-gallery-escape.ts
 *
 * 纯函数，不读库、不起服务、不需要环境变量。
 *
 * 判红方式：
 *   - 把 resolveGalleryLayer() 的两个返回值对调：第一组两条全红；
 *   - 把组件里的 Escape 分支改回内联判断（不再调用该函数）：第二组三条全红。
 */

import { readFileSync } from "node:fs";

import { resolveGalleryLayer } from "../src/components/media/gallery-escape";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail === "" ? "" : `  ${detail}`}`);
  }
}

console.log("\n一、Escape 关窗：浮层不在时关图库");

ok(
  "浮层不在，关图库",
  resolveGalleryLayer(false) === "gallery",
  resolveGalleryLayer(false),
);
ok(
  "浮层开着，只收浮层（图库留在原处，待上传的文件不丢）",
  resolveGalleryLayer(true) === "picker",
  resolveGalleryLayer(true),
);

console.log("\n二、组件真的走同一处判据");

const source = readFileSync(
  "src/components/media/media-gallery-modal.tsx",
  "utf8",
);

const callCount = (
  source.match(/resolveGalleryLayer\(targetPicker !== null\)/g) ?? []
).length;

/*
  只取 Escape 所在 effect 的正文。判据要落在该段上：整份文件里其余的调用点（遮罩
  按钮的 aria-label 与 onClick）不经过该段，拿全文判断会把「effect 改回内联」一类
  改错放过去。
*/
const escapeBlock = source.slice(
  source.indexOf('event.key !== "Escape"'),
  source.indexOf('window.addEventListener("keydown", onKey)'),
);

ok(
  "Escape 分支读收层判据",
  escapeBlock.includes("resolveGalleryLayer(targetPicker !== null)"),
);
ok(
  "遮罩点击与 Escape 共用同一判据",
  callCount >= 3,
  `实际调用 ${callCount} 处`,
);
ok(
  "Escape 分支不再内联判断收哪一层",
  !escapeBlock.includes("if (targetPicker !== null) {"),
);

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
