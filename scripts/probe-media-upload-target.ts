/**
 * 图片选择器上传落点的探针。
 *
 *   npx tsx scripts/probe-media-upload-target.ts
 *
 * 执行方式：不要加 NODE_OPTIONS=--conditions=react-server。加上之后 lucide-react 的
 * createContext 会因为拿到服务端分支而抛错，退 1，属执行方式错而非红灯。
 *
 * 纯读，不连库，因此无残留面。
 *
 * 钉两组事实：
 *
 *   1. 「该直接传还是该先问」的判定。用户报的「选不了上传路径」由两件事构成：
 *      多处可落时无法选择，以及一处可落时界面什么都不说。判定收在
 *      `resolveUploadTarget()` 纯函数里，因此可以逐条钉住。
 *   2. 落点层只有一份实现（target-picker.tsx），且图库选择器确实引用该组件；
 *      落点在界面上常驻显示。此前落点层长在图库选择器内部，只有一处可落时
 *      连问都不问，直接静默提交。
 *   3. 外链载入的结果怎么落到状态上。用户要求「失败不算载入成功，不能置为已选」，
 *      该判定收在 resolveExternalLoad() 里，因此可逐条钉住。
 *
 * 判红方式（逐条照做一次，均已实测）：
 *
 *   - 把 resolveUploadTarget 的第一支改成永远 direct：第 1 组转红。
 *   - 把图库选择器里的「上传位置：」字样删掉：第 2 组转红。
 *   - 把 resolveExternalLoad 的失败分支改成 select: true：第 3 组转红。
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { resolveExternalLoad } from "../src/components/media/external-media-state";
import {
  defaultTargetValue,
  resolveUploadTarget,
  targetIdForSubmit,
  targetLabel,
} from "../src/components/media/target-picker";
import type { Media } from "../src/lib/db/schema";
import type { StorageTargetOption } from "../src/lib/validation/media";
import { MEDIA_TARGET_LOCAL } from "../src/lib/validation/media";

let pass = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = "") {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

function sourceOf(relativePath: string): string {
  try {
    return readFileSync(resolve(process.cwd(), relativePath), "utf8");
  } catch {
    return "";
  }
}

const LOCAL_ONLY: readonly StorageTargetOption[] = [
  { id: null, label: "本机存储", access: "private", host: "" },
];

const ONE_REMOTE: readonly StorageTargetOption[] = [
  { id: "target-a", label: "AirData 华北", access: "public-read", host: "a.example" },
];

const TWO_TARGETS: readonly StorageTargetOption[] = [
  { id: "target-a", label: "AirData 华北", access: "public-read", host: "a.example" },
  { id: null, label: "本机存储", access: "private", host: "" },
];

section("一、落点判定");

const noOptions = resolveUploadTarget([], MEDIA_TARGET_LOCAL);
ok(
  "零候选时直接提交，落点为本机",
  noOptions.mode === "direct" &&
    noOptions.targetId === null &&
    noOptions.value === MEDIA_TARGET_LOCAL,
);

const localOnly = resolveUploadTarget(LOCAL_ONLY, MEDIA_TARGET_LOCAL);
ok(
  "只有本机一处时直接提交，落点为本机",
  localOnly.mode === "direct" &&
    localOnly.targetId === null &&
    localOnly.value === MEDIA_TARGET_LOCAL,
);

const remoteOnly = resolveUploadTarget(ONE_REMOTE, MEDIA_TARGET_LOCAL);
ok(
  "只有远端一处时直接提交，落点为该目标而不是本机",
  remoteOnly.mode === "direct" &&
    remoteOnly.targetId === "target-a" &&
    remoteOnly.value === "target-a",
  JSON.stringify(remoteOnly),
);

const pickWithLanding = resolveUploadTarget(TWO_TARGETS, "target-a");
ok(
  "多处可落时先问，预选当前默认落点",
  pickWithLanding.mode === "pick" && pickWithLanding.preselected === "target-a",
  JSON.stringify(pickWithLanding),
);

const pickStale = resolveUploadTarget(TWO_TARGETS, "target-removed");
ok(
  "默认落点已不在候选里时预选回落到默认规则",
  pickStale.mode === "pick" && pickStale.preselected === "target-a",
  JSON.stringify(pickStale),
);

const pickLocal = resolveUploadTarget(TWO_TARGETS, MEDIA_TARGET_LOCAL);
ok(
  "默认落点是本机时预选本机",
  pickLocal.mode === "pick" && pickLocal.preselected === MEDIA_TARGET_LOCAL,
  JSON.stringify(pickLocal),
);

section("二、取值与显示");

ok("本机在提交时写 null", targetIdForSubmit(MEDIA_TARGET_LOCAL) === null);
ok("目标 id 在提交时原样", targetIdForSubmit("target-a") === "target-a");
ok(
  "默认落点优先取远端",
  defaultTargetValue(TWO_TARGETS) === "target-a",
  defaultTargetValue(TWO_TARGETS),
);
ok(
  "无远端时默认落点是本机",
  defaultTargetValue(LOCAL_ONLY) === MEDIA_TARGET_LOCAL,
);
ok(
  "落点显示名取得到候选",
  targetLabel(TWO_TARGETS, "target-a") === "AirData 华北",
);
ok(
  "认不出的落点显示名回落为本机",
  targetLabel(TWO_TARGETS, "target-removed") === "本机存储",
);

section("三、落点层只有一份实现");

const pickerSource = sourceOf("src/components/media/target-picker.tsx");
const modalSource = sourceOf("src/components/media/media-gallery-modal.tsx");

ok("落点层源码读得到", pickerSource.length > 0);
ok("图库选择器源码读得到", modalSource.length > 0);

ok(
  "落点层的对话框只出现在 target-picker.tsx",
  pickerSource.includes('aria-label="选择存储位置"') &&
    !modalSource.includes('aria-label="选择存储位置"'),
);

ok(
  "图库选择器引用共享落点层",
  modalSource.includes("TargetPicker") &&
    modalSource.includes("@/components/media/target-picker"),
);

section("四、落点在界面上可见");

ok(
  "图库选择器常驻显示落点",
  modalSource.includes("上传位置：") && modalSource.includes("targetLabel("),
);

ok(
  "上传成功后回执写明落点",
  modalSource.includes("存放位置："),
);

ok(
  "只有该选的时候才弹落点层",
  modalSource.includes("decision.mode === \"direct\"") &&
    modalSource.includes("setTargetPicker({ file, options })"),
);

section("三、外链载入的结果落地");

const sampleMedia = {
  id: "media-1",
  url: "https://example.com/a.png",
} as unknown as Media;

const loaded = resolveExternalLoad(
  { ok: true, data: { media: sampleMedia } },
  { multiple: false },
);
ok(
  "载入成功且单选时置为已选",
  loaded.status === "ok" && loaded.select === true,
);

const loadedMany = resolveExternalLoad(
  { ok: true, data: { media: sampleMedia } },
  { multiple: true },
);
ok(
  "载入成功且多选时不替作者选",
  loadedMany.status === "ok" && loadedMany.select === false,
);

const failed = resolveExternalLoad(
  { ok: false, message: "图片地址需要是站内路径（以 / 开头）或 http(s) 开头的完整地址。" },
  { multiple: false },
);
ok(
  "载入失败时不置为已选",
  failed.status === "error" && failed.select === false,
);
ok(
  "载入失败时带出可显示的原因",
  failed.status === "error" && failed.message.includes("图片地址"),
);

const failedMany = resolveExternalLoad(
  { ok: false, message: "只能登记图片，该地址看起来不是图片。" },
  { multiple: true },
);
ok("多选时失败同样不置为已选", failedMany.select === false);

ok(
  "选择器用该判定且失败态可辨认",
  modalSource.includes("resolveExternalLoad(") &&
    modalSource.includes("externalStatus === \"error\""),
);
ok(
  "角标只按 external 渲染",
  sourceOf("src/components/media/media-source-badge.tsx").includes(
    'source !== "external"',
  ) && modalSource.includes('source="external"'),
);

console.log(`\n结果：${pass} 通过，${failures.length} 失败。`);

if (failures.length > 0) {
  console.log("\n失败项：");
  for (const failure of failures) {
    console.log(`  - ${failure}`);
  }
}

process.exit(failures.length === 0 ? 0 : 1);
