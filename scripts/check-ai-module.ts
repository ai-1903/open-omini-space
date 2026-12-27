/**
 * 校验 AI 模块的构建期开关是否接线完整。
 *
 *   pnpm tsx scripts/check-ai-module.ts
 *
 * 五项判据，任一项不成立即退出码 1：
 *
 *   一、开关由构建期常量提供。next.config.ts 注入 AI_MODULE，channel.ts 逐字读取
 *       process.env.AI_MODULE，Dockerfile 在 builder 层接同名构建参数。
 *   二、APPS 的 DEAR_AI 由开关决定是否注册。
 *   三、四个服务端动作各有闸，关闭时返回 NOT_FOUND。
 *   四、界面入口各有闸：写作层、蝶儿导读按钮、内容审核区、IRIX 生图面板与入口按钮。
 *   五、路由后缀由开关决定：正式构建不认 `.ai` 后缀，AI 路由文件因此不参与构建。
 *
 * 源码形状是主要判据，因为开关属于构建期常量：未经 Next 构建的进程读不到注入值，
 * 运行时探针也验不到开启态。产物 grep 属于发布验收，本脚本不代替。
 *
 * 另有两项行为判据：导出的开关与 AI_MODULE 环境变量一致，APPS 里 DEAR_AI 的
 * 注册与否与开关一致。两项同时覆盖开启与关闭两侧，换一份环境变量再执行即可复核另一侧。
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { APPS } from "../src/lib/app-shell";
import { AI_MODULE, APP_CHANNEL } from "../src/lib/channel";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const source = (relative: string) => readFileSync(`${ROOT}${relative}`, "utf8");

const CHANNEL = source("src/lib/channel.ts");
const NEXT_CONFIG = source("next.config.ts");
const DOCKERFILE = source("Dockerfile");
const SHELL = source("src/lib/app-shell.ts");
const SEAM_SHELL = source("src/lib/ai-app-shell.ts");
const ACTIONS = source("src/lib/actions/dear-ai.ts");

/** 动作清单。函数改名时同步此处。 */
const ACTIONS_WITH_GATE = [
  "requestDearAiChat",
  "requestDearAiImage",
  "uploadDearAiImage",
  "startDearAiDevLogin",
] as const;

/** 入口清单。每一处都要能把开关换成「不渲染」。 */
const ENTRY_FILES = [
  ["src/components/editor/ai/ai-rewrite-layer.tsx", "写作层"],
  ["src/components/editor/ai/digest-button.tsx", "蝶儿导读按钮"],
  ["src/components/editor/ai/review-panel.tsx", "内容审核区"],
  ["src/components/media/image-studio.tsx", "IRIX 生图面板"],
  ["src/components/media/media-gallery-modal.tsx", "IRIX 入口按钮"],
] as const;

type Finding = { ok: boolean; name: string; detail: string };

const findings: Finding[] = [];

function expect(ok: boolean, name: string, detail: string): void {
  findings.push({ ok, name, detail });
}

/** 动作体首句的闸。存在即可，位置由人工复核。 */
const ACTION_GATE = /if \(!AI_MODULE\b/;

expect(
  /export const AI_MODULE = process\.env\.AI_MODULE === "1";/.test(CHANNEL),
  "channel.ts 导出 AI_MODULE",
  '应写成 export const AI_MODULE = process.env.AI_MODULE === "1";，逐字读取才可能被构建期替换',
);

expect(
  /const aiModuleValue =\s*process\.env\.AI_MODULE \|\|/.test(NEXT_CONFIG) &&
    NEXT_CONFIG.includes("AI_MODULE: aiModuleValue") &&
    NEXT_CONFIG.includes('process.env.NODE_ENV !== "production"') &&
    NEXT_CONFIG.includes('process.env.APP_CHANNEL === "insider"'),
  "next.config.ts 注入 AI_MODULE",
  "env 段应以 AI_MODULE 环境变量优先（空串按未指定），缺省在开发与 insider 下为 1，正式构建为空串",
);

expect(
  NEXT_CONFIG.includes("pageExtensions: aiModuleOn") &&
    NEXT_CONFIG.includes('const AI_PAGE_EXTENSIONS = ["ai.tsx", "ai.ts"]'),
  "next.config.ts 按开关决定路由后缀",
  "pageExtensions 应由 aiModuleOn 派生，AI 后缀写作 ai.tsx / ai.ts；关闭时不列入，AI 路由文件因此不参与构建",
);

expect(
  /^ARG AI_MODULE$/m.test(DOCKERFILE) &&
    /^ENV AI_MODULE=\$AI_MODULE$/m.test(DOCKERFILE),
  "Dockerfile 接构建参数",
  "builder 层应有 ARG AI_MODULE 与 ENV AI_MODULE=$AI_MODULE",
);

expect(
  SHELL.includes('import { AI_APP_SHELLS, AI_ENTRY_ANCHOR } from "@/lib/ai-app-shell";') &&
    SHELL.includes("...AI_APP_SHELLS,") &&
    SEAM_SHELL.includes("AI_MODULE ? [DEAR_AI] : []"),
  "APPS 按开关注册 DEAR_AI",
  "APPS 应展开 ...AI_APP_SHELLS，且 lib/ai-app-shell.ts 以 AI_MODULE 决定 DEAR_AI 是否入册",
);

for (const name of ACTIONS_WITH_GATE) {
  const start = ACTIONS.indexOf(`export async function ${name}(`);
  const end = start < 0 ? -1 : ACTIONS.indexOf("\nexport async function", start + 1);
  const body = start < 0 ? "" : ACTIONS.slice(start, end < 0 ? undefined : end);

  expect(
    ACTION_GATE.test(body) && body.includes("NOT_FOUND"),
    `动作 ${name} 有闸`,
    '动作体首句应为 if (!AI_MODULE) return fail("NOT_FOUND", AI_MODULE_OFF);',
  );
}

for (const [file, label] of ENTRY_FILES) {
  const text = source(file);

  expect(
    ACTION_GATE.test(text) || /AI_MODULE \?/.test(text),
    `${label}受开关控制`,
    `${file} 里找不到 AI_MODULE 判定，正式构建仍会渲染入口`,
  );
}

/** 接缝模块与桩：两侧导出的符号名必须一致，否则关闭态会缺符号。 */
const SEAM_PAIRS = [
  ["src/lib/ai-routes.ts", "src/lib/ai-routes.stub.ts", "路由登记"],
  ["src/lib/ai-app-shell.ts", "src/lib/ai-app-shell.stub.ts", "外壳注册"],
  ["src/lib/activation/ai-login.ts", "src/lib/activation/ai-login.stub.ts", "激活登录"],
  ["src/components/editor/ai/entry.tsx", "src/components/editor/ai/entry.stub.tsx", "编辑器 AI"],
  ["src/components/media/image-entry.tsx", "src/components/media/image-entry.stub.tsx", "图库生图"],
] as const;

/** 源码里的导出名。不解析正文，只认 export 语句的形状。 */
function exportedNames(file: string): Set<string> {
  const text = source(file);
  const names = new Set<string>();

  for (const match of text.matchAll(
    /export\s+(?:type\s+)?(?:async\s+)?(?:const|function)\s+([A-Za-z0-9_]+)/g,
  )) {
    names.add(match[1]);
  }

  for (const match of text.matchAll(/export\s+(?:type\s+)?\{([^}]+)\}/g)) {
    for (const part of match[1].split(",")) {
      const name = part.replace(/^\s*type\s+/, "").split("\s+as\s+").pop()?.trim();

      if (name !== undefined && name !== "") names.add(name);
    }
  }

  return names;
}

for (const [real, stub, label] of SEAM_PAIRS) {
  const realNames = exportedNames(real);
  const stubNames = exportedNames(stub);
  const missing = [...realNames].filter((name) => !stubNames.has(name)).sort();
  const extra = [...stubNames].filter((name) => !realNames.has(name)).sort();

  expect(
    missing.length === 0 && extra.length === 0 && realNames.size > 0,
    `接缝与桩同名导出：${label}`,
    `缺少 ${missing.join("、") || "无"}；多出 ${extra.join("、") || "无"}；真实现 ${realNames.size} 个导出`,
  );
}

const expected = process.env.AI_MODULE === "1";

expect(
  AI_MODULE === expected,
  "开关读数与环境变量一致",
  `AI_MODULE 环境变量为 ${JSON.stringify(process.env.AI_MODULE)}，导出值为 ${String(AI_MODULE)}`,
);

expect(
  APPS.some((app) => app.id === "dearAi") === expected,
  "DEAR_AI 注册与开关一致",
  `APPS 读数为 ${APPS.map((app) => app.id).join("、")}`,
);

const failed = findings.filter((item) => !item.ok);

for (const item of findings) {
  if (item.ok) {
    console.log(`  ✓ ${item.name}`);
  } else {
    console.error(`  ✗ ${item.name}：${item.detail}`);
  }
}

console.log(
  failed.length === 0
    ? `\n${findings.length} 项全部通过，AI_MODULE=${String(AI_MODULE)}，APP_CHANNEL=${APP_CHANNEL}\n`
    : `\n${failed.length}/${findings.length} 项不通过\n`,
);

process.exit(failed.length === 0 ? 0 : 1);
