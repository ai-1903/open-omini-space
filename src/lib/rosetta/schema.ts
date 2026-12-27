/**
 * Rosetta 迁移声明的形状与解析。
 *
 * 声明随 App 包以 YAML 分发，与页面模板共用注册链：构建时算 SHA-256 摘要写进 App 注册表，
 * 运行时从注册表取回文本，由本模块解析。本模块不读库、不写库、不碰注册表。
 *
 * 拒绝未知键的理由：声明是受信任的构建产物，但决定启动时向站点写入什么。一个拼错的
 * subtitleSettng 在宽松解析下会被忽略：迁移照常建页面、照常写台账、照常显示完成，
 * 而副标题永远为空。严格模式把此类错误挡在解析阶段，让失败停在启动日志里。
 *
 * 删除设置限制在最后一步的理由：旧设置行是「站点尚未迁移」的唯一线索。删除排在页面
 * 创建之前时，中途失败后下次启动已经读不到旧地址，页面会建到默认路径上。该顺序由
 * schema 保证，runner 因此可顺序执行、失败即停。
 */

import { z } from "zod";
import { parseDocument } from "yaml";

import { settingKeySchema } from "@/lib/validation/settings";

/** 声明文件的 schema 标识。改版本号等于宣布旧声明一律不再执行。 */
export const ROSETTA_SCHEMA_ID = "icerya.rosetta/v1";

/** 单个声明文件的大小上限。声明是短清单，超出该量级只可能是写错了。 */
export const MAX_ROSETTA_DECLARATION_BYTES = 32 * 1024;

/**
 * 迁移标识与页面模板标识共用同一条形状（见页面模板规格 3.1）。
 *
 * 该规则在 pt/registry 的 template-schema.ts 里也有同一份。合并不是现在能做的事：
 * 两个模块由不同分支负责，而规则只有一个短正则。待两边合入主分支后可以收成
 * 一处，届时迁移声明可复用模板 schema 导出的版本。
 */
const MIGRATION_ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/;

/**
 * 页面路径：一个前导斜杠加上最多三段小写 slug。
 *
 * 与页面模型里 pages.slug 的规则一致（a、a/b、a/b/c），对外展示与旧设置里带前导
 * 斜杠。迁移写入 pages.slug 时去掉斜杠。
 */
const PAGE_PATH_PATTERN = /^\/[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*){0,2}$/;

/** App 标识的形状。liveText 一类驼峰标识也合法。 */
const APP_ID_PATTERN = /^[a-z][a-zA-Z0-9]*$/;

/** 判断字符串能否作为迁移声明的页面路径（含前导斜杠）。 */
export function isRosettaPagePath(value: string): boolean {
  return PAGE_PATH_PATTERN.test(value);
}

/**
 * 按旧设置里的地址建一个页面。
 *
 * setting 是旧版本存地址的设置键。运行时读该键：有值且非空就用，否则用 defaultPath。
 * subtitle 与 subtitleSetting 最多给一个 —— 同时给会让人读不出哪一个生效，因此
 * 解析阶段直接拒绝。
 *
 * 数值上限与 App 包生成管线的校验（pt/registry 的 template-schema.ts）保持一致，
 * 避免出现「注册表接受、执行器拒绝」的声明。
 */
const createPageStepSchema = z.strictObject({
  action: z.literal("create-page-from-setting"),
  setting: settingKeySchema,
  defaultPath: z
    .string()
    .max(240, "页面路径最多 240 个字符。")
    .regex(PAGE_PATH_PATTERN, "页面路径需要以斜杠开头，由小写字母、数字与连字符组成，最多三段。"),
  template: z
    .string()
    .max(120, "模板标识最多 120 个字符。")
    .regex(MIGRATION_ID_PATTERN, "模板标识需要形如 linker.index。"),
  title: z.string().trim().min(1, "页面标题不能为空。").max(120, "页面标题最多 120 个字符。"),
  subtitle: z.string().trim().max(200, "副标题最多 200 个字符。").nullable().optional(),
  subtitleSetting: settingKeySchema.optional(),
  status: z.literal("published"),
});

/** 删除旧设置项。只删键，不关心值原来是什么。 */
const deleteSettingsStepSchema = z.strictObject({
  action: z.literal("delete-settings"),
  settings: z.array(settingKeySchema).min(1).max(20),
});

const stepSchema = z.discriminatedUnion("action", [
  createPageStepSchema,
  deleteSettingsStepSchema,
]);

const declarationShape = z.strictObject({
  schema: z.literal(ROSETTA_SCHEMA_ID),
  id: z
    .string()
    .regex(MIGRATION_ID_PATTERN, "迁移标识需要形如 linker.pages-v1。"),
  owner: z
    .string()
    .regex(APP_ID_PATTERN, "owner 需要是 App 标识，例如 linker。"),
  version: z.number().int().positive(),
  steps: z.array(stepSchema).min(1, "迁移至少需要一步。").max(50, "迁移步骤最多 50 步。"),
});

/**
 * 一条迁移声明。
 *
 * 交叉规则放在对象之外：superRefine 让 schema 成为带副作用的类型，而 discriminatedUnion
 * 的分支只接受普通对象。于是「删除必须在最后」与「副标题两种来源互斥」在此统一检查。
 */
export const rosettaDeclarationSchema = declarationShape.superRefine(
  (declaration, context) => {
    const deleteIndexes = declaration.steps.flatMap((step, index) =>
      step.action === "delete-settings" ? [index] : [],
    );

    if (deleteIndexes.length > 1) {
      context.addIssue({
        code: "custom",
        path: ["steps"],
        message: "迁移只能包含一步 delete-settings。",
      });
    } else if (
      deleteIndexes.length === 1 &&
      deleteIndexes[0] !== declaration.steps.length - 1
    ) {
      context.addIssue({
        code: "custom",
        path: ["steps", deleteIndexes[0], "action"],
        message: "delete-settings 必须是最后一步：其后失败时，旧设置已经删除。",
      });
    }

    for (const [index, step] of declaration.steps.entries()) {
      if (
        step.action === "create-page-from-setting" &&
        step.subtitle !== undefined &&
        step.subtitleSetting !== undefined
      ) {
        context.addIssue({
          code: "custom",
          path: ["steps", index],
          message: "subtitle 与 subtitleSetting 只能给一个。",
        });
      }

      if (step.action === "delete-settings") {
        if (new Set(step.settings).size !== step.settings.length) {
          context.addIssue({
            code: "custom",
            path: ["steps", index, "settings"],
            message: "delete-settings 里同一个键不能出现两次。",
          });
        }
      }
    }
  },
);

export type RosettaDeclaration = z.infer<typeof rosettaDeclarationSchema>;
export type RosettaStep = RosettaDeclaration["steps"][number];

/** 解析失败的分类。调用方按分类决定日志措辞，不解析字符串。 */
export type RosettaParseFailure =
  | { kind: "too-large" }
  | { kind: "yaml"; message: string }
  | { kind: "schema"; message: string };

export type RosettaParseResult =
  | { ok: true; declaration: RosettaDeclaration }
  | { ok: false; failure: RosettaParseFailure };

function countUtf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/**
 * 解析一份声明文本。
 *
 * YAML 用 core schema 解析，并拒绝自定义标签：解析器遇到认不出的标签会给出
 * TAG_RESOLVE_FAILED 警告，随后按普通标量处理。声明文件不需要标签，出现警告
 * 一律按失败处理 —— 对应内容已经未被正确读入。
 */
export function parseRosettaDeclaration(source: string): RosettaParseResult {
  if (countUtf8Bytes(source) > MAX_ROSETTA_DECLARATION_BYTES) {
    return { ok: false, failure: { kind: "too-large" } };
  }

  let document: ReturnType<typeof parseDocument>;

  try {
    document = parseDocument(source, { schema: "core" });
  } catch (error) {
    return {
      ok: false,
      failure: {
        kind: "yaml",
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }

  if (document.errors.length > 0) {
    return {
      ok: false,
      failure: {
        kind: "yaml",
        message: document.errors.map((error) => error.message).join("; "),
      },
    };
  }

  if (document.warnings.length > 0) {
    return {
      ok: false,
      failure: {
        kind: "yaml",
        message: document.warnings.map((warning) => warning.message).join("; "),
      },
    };
  }

  const parsed = rosettaDeclarationSchema.safeParse(document.toJS());

  if (!parsed.success) {
    return {
      ok: false,
      failure: {
        kind: "schema",
        message: parsed.error.issues
          .map((issue) => `${issue.path.join(".") || "<根>"}: ${issue.message}`)
          .join("; "),
      },
    };
  }

  return { ok: true, declaration: parsed.data };
}
