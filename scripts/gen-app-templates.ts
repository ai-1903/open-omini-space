/**
 * 生成页面模板与 Rosetta 迁移声明的产物。
 *
 *   pnpm gen:templates           写入 src/lib/apps/templates.generated.ts
 *   pnpm gen:templates -- --check 只校验已提交的产物与 YAML 是否一致（不写文件）
 *
 * `pnpm build` 会先执行一次（不带 --check），所以随包分发的产物永远由本版 YAML 生成。
 *
 * 产物里为什么内嵌 YAML 原文：
 * 注册表在运行时既要判断「库里的记录是否由本版产物写下」，又要在解析模板时复核
 * 同一份内容。如果产物只存 id 与 hash，运行时就得回到文件系统读 YAML，而生产镜像
 * 是裁剪过的 standalone 产物，`src/` 不在里面。因此 YAML 原文随生成产物打进代码，
 * SHA-256 摘要由同一段原文算出，两者不可能对不上。
 *
 * 扫描规则：
 *   - 目录：`src/app-templates/<appId>/**\/*.yml`（`.yaml` 也收）
 *   - `appId` 取相对路径的第一段，`owner` 与 id 前缀必须与目录名一致
 *   - 文件里的 `schema` 决定条目进 `templates` 还是 `rosetta`
 *   - 任一份 YAML 不合法、或 id 重复：本次生成失败，不写产物（保留上一版）
 *
 * 最后一条规则是有意的：一份写坏的模板不应被跳过，因为跳过之后的产物看起来「生成
 * 成功」，而少掉的该条只会在页面上表现为「该功能已关闭」。
 */

import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { APP_IDS } from "../src/lib/apps";

import {
  hashTemplateText,
  OWNER_PATTERN,
  parseTemplateYaml,
  templateOwnershipError,
  type GeneratedPageTemplateEntry,
  type GeneratedRosettaEntry,
  type GeneratedTemplate,
} from "../src/lib/apps/template-schema";

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATE_ROOT = join(PROJECT_ROOT, "src", "app-templates");
const OUTPUT_PATH = join(PROJECT_ROOT, "src", "lib", "apps", "templates.generated.ts");

/** 一次生成的结果；`problems` 非空时调用方不许写产物。 */
export type BuiltTemplateBundle = {
  bundle: GeneratedTemplate[];
  appVersion: string;
  fileCount: number;
  problems: string[];
};

/** 递归列出模板 YAML，按绝对路径排序，保证每次生成的顺序一致。 */
export function listTemplateFiles(templateRoot = TEMPLATE_ROOT): string[] {
  const files: string[] = [];

  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (entry.isFile() && (entry.name.endsWith(".yml") || entry.name.endsWith(".yaml"))) {
        files.push(absolute);
      }
    }
  };

  walk(templateRoot);
  return files.sort();
}

function readPackageVersion(projectRoot: string): string {
  const parsed: unknown = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8"));
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("package.json 不是对象，无法读取 version。");
  }
  const version = (parsed as Record<string, unknown>).version;
  if (typeof version !== "string" || version === "") {
    throw new Error("package.json 缺少 version。");
  }
  return version;
}

/**
 * 扫描并校验全部 YAML，拼出生成产物。
 *
 * 纯函数式地返回问题列表而不是遇到第一处就抛：一次生成要让人看到全部需要修的文件，
 * 否则改完一处又冒出下一处，来回几轮才能收敛。
 */
export function buildTemplateBundle(projectRoot = PROJECT_ROOT): BuiltTemplateBundle {
  const templateRoot = join(projectRoot, "src", "app-templates");
  const appVersion = readPackageVersion(projectRoot);
  const problems: string[] = [];

  if (!existsSync(templateRoot)) {
    return {
      bundle: [],
      appVersion,
      fileCount: 0,
      problems: [`模板目录不存在：${relative(projectRoot, templateRoot)}`],
    };
  }

  const pluginRoot = join(projectRoot, "src", "site-plugins");
  const builtinFiles = listTemplateFiles(templateRoot);
  const sources = [
    { root: templateRoot, plugin: false, files: builtinFiles },
    { root: pluginRoot, plugin: true, files: existsSync(pluginRoot) ? listTemplateFiles(pluginRoot) : [] },
  ];
  const files = sources.flatMap(({ root, plugin, files }) =>
    files.map((absolute) => ({ root, plugin, absolute })),
  );
  const byApp = new Map<
    string,
    { templates: GeneratedPageTemplateEntry[]; rosetta: GeneratedRosettaEntry[] }
  >();
  const seenTemplateIds = new Map<string, string>();
  const seenRosettaIds = new Map<string, string>();

  const builtinAppIds = new Set([
    "system",
    ...APP_IDS,
    ...builtinFiles.map((file) => relative(templateRoot, file).split(sep)[0]),
  ]);
  const pluginIds = new Set<string>();
  for (const { root, plugin, absolute } of files) {
    const relativePath = relative(root, absolute).split(sep).join("/");
    const segments = relativePath.split("/");
    const appId = segments[0];

    if (segments.length < 2) {
      problems.push(
        `${relativePath}：模板 YAML 必须放在 App 目录下，例如 src/app-templates/system/default.yml。`,
      );
      continue;
    }

    if (!OWNER_PATTERN.test(appId)) {
      problems.push(`${relativePath}：目录名「${appId}」不是合法的 App id。`);
      continue;
    }

    if (plugin && builtinAppIds.has(appId)) {
      problems.push(`${relativePath}：插件不能使用内置模板的归属。`);
      continue;
    }

    const text = readFileSync(absolute, "utf8");
    const parsed = parseTemplateYaml(text);

    if (!parsed.ok) {
      problems.push(`${relativePath}：${parsed.message}`);
      continue;
    }

    if (plugin && parsed.kind !== "page-template") {
      problems.push(`${relativePath}：首版插件只接受页面模板。`);
      continue;
    }

    if (plugin && parsed.kind === "page-template" && (
      Object.keys(parsed.data.forms).length > 0 ||
      parsed.data.blocks.some(({ type }) => type !== "body")
    )) {
      problems.push(`${relativePath}：首版插件页面只支持正文与外壳选项。`);
      continue;
    }
    if (plugin) pluginIds.add(appId);

    const ownershipProblem = templateOwnershipError(parsed.data.id, parsed.data.owner, appId);
    if (ownershipProblem) {
      problems.push(`${relativePath}：${ownershipProblem}`);
      continue;
    }

    const bucket =
      byApp.get(appId) ??
      ({ templates: [], rosetta: [] } satisfies {
        templates: GeneratedPageTemplateEntry[];
        rosetta: GeneratedRosettaEntry[];
      });
    byApp.set(appId, bucket);

    if (parsed.kind === "page-template") {
      const duplicate = seenTemplateIds.get(parsed.data.id);
      if (duplicate) {
        problems.push(
          `模板 id「${parsed.data.id}」重复：${duplicate} 与 ${relativePath}。`,
        );
        continue;
      }
      seenTemplateIds.set(parsed.data.id, relativePath);

      bucket.templates.push({
        id: parsed.data.id,
        label: parsed.data.label,
        description: parsed.data.description,
        version: parsed.data.version,
        hash: hashTemplateText(text),
        yaml: text,
      });
      continue;
    }

    const duplicate = seenRosettaIds.get(parsed.data.id);
    if (duplicate) {
      problems.push(`迁移 id「${parsed.data.id}」重复：${duplicate} 与 ${relativePath}。`);
      continue;
    }
    seenRosettaIds.set(parsed.data.id, relativePath);

    bucket.rosetta.push({
      id: parsed.data.id,
      owner: parsed.data.owner,
      version: parsed.data.version,
      hash: hashTemplateText(text),
      yaml: text,
    });
  }

  const bundle: GeneratedTemplate[] = [...byApp.entries()]
    .map(([appId, entries]) => ({
      appId,
      ...(pluginIds.has(appId) ? { plugin: true as const } : {}),
      appVersion,
      templates: [...entries.templates].sort((left, right) => left.id.localeCompare(right.id)),
      rosetta: [...entries.rosetta].sort((left, right) => left.id.localeCompare(right.id)),
    }))
    /*
      system 排在最前：模板选择器里系统模板是默认项，其余 App 的模板跟在后面。
      其余按 appId 排序，保证两次生成的结果可比较。
    */
    .sort((left, right) => {
      if (left.appId === "system") return -1;
      if (right.appId === "system") return 1;
      return left.appId.localeCompare(right.appId);
    });

  return { bundle, appVersion, fileCount: files.length, problems };
}

/** 把一次生成的结果渲染成 TypeScript 源码。 */
export function renderGeneratedModule(input: {
  bundle: GeneratedTemplate[];
  appVersion: string;
  generatedAt: string;
}): string {
  const data = JSON.stringify(input.bundle, null, 2);

  return `/**
 * 页面模板与 Rosetta 迁移声明的生成产物。
 *
 * 由 \`scripts/gen-app-templates.ts\` 生成，不要手改。
 * 重新生成：\`pnpm gen:templates\`（\`pnpm build\` 会先执行一次）。
 * 只校验不写文件：\`pnpm gen:templates -- --check\`。
 *
 * \`yaml\` 是文件原文，\`hash\` 是同一段原文的 SHA-256 摘要；运行时按该原文复核摘要，
 * 因此两者不会分叉。
 */

import type { GeneratedTemplate } from "./template-schema";

export type { GeneratedTemplate };

/** 生成时 package.json 的 version。未随包分发模板的 App 也用同一份版本号。 */
export const TEMPLATE_BUNDLE_APP_VERSION = ${JSON.stringify(input.appVersion)};

/** 生成时间（ISO 8601）。 */
export const TEMPLATE_BUNDLE_GENERATED_AT = ${JSON.stringify(input.generatedAt)};

export const PAGE_TEMPLATE_BUNDLE: GeneratedTemplate[] = ${data};
`;
}

function generatedAtOf(source: string): string | null {
  const match = source.match(/export const TEMPLATE_BUNDLE_GENERATED_AT = "([^"]+)";/);
  return match?.[1] ?? null;
}

function main(): void {
  const checkOnly = process.argv.includes("--check");
  const result = buildTemplateBundle(PROJECT_ROOT);

  if (result.problems.length > 0) {
    console.error(`页面模板生成失败（${result.problems.length} 处）：`);
    for (const problem of result.problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
    return;
  }

  const templateCount = result.bundle.reduce((total, app) => total + app.templates.length, 0);
  const rosettaCount = result.bundle.reduce((total, app) => total + app.rosetta.length, 0);
  const summary = `${result.fileCount} 份 YAML、${result.bundle.length} 个 App、${templateCount} 条页面模板、${rosettaCount} 条迁移声明`;

  if (checkOnly) {
    if (!existsSync(OUTPUT_PATH)) {
      console.error(`产物不存在：${relative(PROJECT_ROOT, OUTPUT_PATH)}（先执行一次 pnpm gen:templates）`);
      process.exitCode = 1;
      return;
    }

    const existing = readFileSync(OUTPUT_PATH, "utf8");
    const generatedAt = generatedAtOf(existing);
    if (generatedAt === null) {
      console.error("产物缺少 TEMPLATE_BUNDLE_GENERATED_AT，无法比对。");
      process.exitCode = 1;
      return;
    }

    const expected = renderGeneratedModule({
      bundle: result.bundle,
      appVersion: result.appVersion,
      generatedAt,
    });

    if (expected !== existing) {
      console.error(
        `产物与 YAML 不一致：${relative(PROJECT_ROOT, OUTPUT_PATH)} 需要重新生成（pnpm gen:templates）。`,
      );
      process.exitCode = 1;
      return;
    }

    console.log(`产物与 YAML 一致：${summary}。`);
    return;
  }

  /*
    内容未变时保留原生成时间并跳过写入：`pnpm build` 每次都会先执行本脚本，
    无谓改写会让构建后的工作区变脏，也让发布流水线误判有未提交改动。
  */
  const existing = existsSync(OUTPUT_PATH) ? readFileSync(OUTPUT_PATH, "utf8") : null;
  const previousGeneratedAt = existing === null ? null : generatedAtOf(existing);
  const now = new Date().toISOString();
  const sameContent = renderGeneratedModule({
    bundle: result.bundle,
    appVersion: result.appVersion,
    generatedAt: previousGeneratedAt ?? now,
  });

  if (existing !== null && sameContent === existing) {
    console.log(`产物无变化：${summary}。`);
    return;
  }

  const source = renderGeneratedModule({
    bundle: result.bundle,
    appVersion: result.appVersion,
    generatedAt: now,
  });
  writeFileSync(OUTPUT_PATH, source, "utf8");
  console.log(`已生成 ${relative(PROJECT_ROOT, OUTPUT_PATH)}：${summary}。`);
}

const entry = process.argv[1];
const isMain =
  entry !== undefined &&
  (() => {
    try {
      return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
    } catch {
      return false;
    }
  })();

if (isMain) main();
