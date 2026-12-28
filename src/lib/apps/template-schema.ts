import { createHash } from "node:crypto";

import { parseDocument } from "yaml";
import { z } from "zod";

import { PAGE_TEMPLATE_WIDTHS } from "./page-render-plan";
import { appIdSchema, entryPathSchema } from "./runtime-contract";
import { isPageFormRoute } from "./page-form-routes";

/**
 * 页面模板与 Rosetta 迁移声明的格式定义（zod 严格校验）。
 *
 * 同时服务三类进程：
 *   - 生成脚本 `scripts/gen-app-templates.ts`（普通 Node，`pnpm gen:templates`）
 *   - 服务端注册表 `src/lib/apps/registry.ts`（运行时按同一套规则复核 YAML）
 *   - 探针 `scripts/probe-app-templates.ts`（纯函数，不连库）
 *
 * 三处必须共用一套判据：生成期放行、运行期拒绝的字段，会在升级之后让一批已经存进
 * 页面的模板突然不可用，而症状只是「该功能已关闭」，看不出是格式问题。
 *
 * 注意：本模块依赖 `node:crypto` 与 `yaml`，只在构建脚本与服务端使用。客户端组件
 * 可以用 `import type` 取类型（类型会被擦除），但不要值导入。
 *
 * 注意：YAML 解析禁用自定义标签。带 `!Foo` 等未解析标签的文档会留下 warning，此处
 * 按失败处理。YAML 里能出现的只有普通映射、序列、字符串、数字、布尔与 null；
 * 模板是数据，不是可扩展的脚本格式。
 */

/* 常量 */

/** 页面模板 YAML 的 `schema` 标识。 */
export const PAGE_TEMPLATE_SCHEMA_ID = "icerya.page-template/v1";

/** Rosetta 迁移声明 YAML 的 `schema` 标识。 */
export const ROSETTA_SCHEMA_ID = "icerya.rosetta/v1";

/** 单个模板或迁移声明文件的大小上限（字节）。在解析之前按原始文本判。 */
export const TEMPLATE_MAX_FILE_BYTES = 32 * 1024;

/**
 * 模板 id 的形状：至少两段点分小写标识，首段是 App id。
 *
 * 例如 `system.default`、`linker.apply`。单独一段不合法，因为 id 要能反推提交方。
 */
export const TEMPLATE_ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/;

/** 组件块 id 的形状：点分小写标识，允许单段（首版组件都是 `linker.index` 等）。 */
export const COMPONENT_ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)*$/;

/** 提交方 App id 的形状（`liveText` 等驼峰标识也算）。 */
export const OWNER_PATTERN = /^[a-z][a-zA-Z0-9]*$/;

/** 表单键与槽位名的形状：单段标识，允许驼峰。 */
export const FORM_ID_PATTERN = /^[a-z][a-zA-Z0-9]*$/;

/** 槽位名的形状：与表单键同一套，另允许下划线连字符（槽位属组件自身的命名空间）。 */
export const SLOT_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;

/** 设置键的形状。模板本身不读写设置，Rosetta 的步骤引用已有设置键。 */
export const SETTING_KEY_PATTERN = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)*$/;

/** 站内路径的形状（Rosetta 创建页面时的 `defaultPath`）。 */
export const PAGE_PATH_PATTERN = /^\/[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/;

/** 内容 SHA-256 摘要的形状：`sha256:` 加 64 位小写十六进制。 */
export const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** `body` 的四种取值。 */
export const PAGE_TEMPLATE_BODY_POSITIONS = ["HIDE", "TOP", "BOTTOM", "CUSTOM"] as const;

export type PageTemplateBodyPosition = (typeof PAGE_TEMPLATE_BODY_POSITIONS)[number];

/* 页面模板 */

const pageChromeSchema = z.strictObject({
  siteChrome: z.boolean(),
  /**
   * 版心宽度档位。`content` 48rem、`article` 60.5rem、`wide` 不限；
   * 取值与渲染器的宽度映射共用 `page-render-plan.ts` 的常量，不在此处另列一份。
   */
  width: z.enum(PAGE_TEMPLATE_WIDTHS),
  /**
   * 是否渲染右侧目录（收录 h2/h3/h4）。
   *
   * 缺省关闭：大多数模板的内容不需要目录，逐份 YAML 写 `toc: false` 只会让
   * 「哪些模板开了目录」淹没在重复行里。`wide` 模板即便写 true 也不显示 ——
   * 目录无处贴靠，判据在渲染计划里。
   */
  toc: z.boolean().default(false),
});

/** 一张页面表单的声明。`route` 指向已登记的表单实现。 */
const pageFormSchema = z.strictObject({
  route: z
    .string()
    .max(120)
    .refine(isPageFormRoute, "route 不在表单注册表中：请先在 page-form-routes.ts 登记。"),
  label: z.string().trim().min(1, "表单 label 不能为空。").max(120),
  display: z.enum(["list", "form"]),
  empty: z.enum(["hidden", "shown"]),
});

const componentBlockSchema = z.strictObject({
  type: z.literal("component"),
  id: z
    .string()
    .max(120)
    .regex(COMPONENT_ID_PATTERN, "组件 id 需为点分小写标识，例如 linker.index。"),
  /** 槽位名到表单键的映射。组件按槽位接收已渲染的表单节点。 */
  slots: z.record(z.string(), z.string().max(120)).optional(),
});

const bodyBlockSchema = z.strictObject({
  type: z.literal("body"),
  id: z.literal("body"),
});

const formBlockSchema = z.strictObject({
  type: z.literal("form"),
  id: z
    .string()
    .max(120)
    .regex(FORM_ID_PATTERN, "表单键需为单段标识，例如 rules。"),
});

const iframeBlockSchema = z.strictObject({
  type: z.literal("iframe"),
  src: z
    .string()
    .max(2048)
    .refine((value) => {
      if (!value.startsWith("https://")) return false;
      try {
        return new URL(value).protocol === "https:";
      } catch {
        return false;
      }
    }, "iframe 的 src 必须是 https 地址。"),
  sandbox: z.string().trim().min(1, "iframe 的 sandbox 不能为空。").max(200),
  /** 高度（CSS 像素）。不写时由渲染器按内容决定。 */
  height: z.number().int().min(80).max(4000).optional(),
});

export const appIframeBlockSchema = z.strictObject({
  type: z.literal("app-iframe"),
  appId: appIdSchema,
  entryPath: entryPathSchema,
  height: z.number().int().min(80).max(4000).optional(),
  autoResize: z.boolean().optional(),
});

const pageBlockSchema = z.discriminatedUnion("type", [
  componentBlockSchema,
  bodyBlockSchema,
  formBlockSchema,
  iframeBlockSchema,
  appIframeBlockSchema,
]);

export type PageTemplateChrome = z.infer<typeof pageChromeSchema>;
export type PageTemplateForm = z.infer<typeof pageFormSchema>;
export type PageTemplateComponentBlock = z.infer<typeof componentBlockSchema>;
export type PageTemplateBodyBlock = z.infer<typeof bodyBlockSchema>;
export type PageTemplateFormBlock = z.infer<typeof formBlockSchema>;
export type PageTemplateIframeBlock = z.infer<typeof iframeBlockSchema>;
export type PageTemplateBlock = z.infer<typeof pageBlockSchema>;

/**
 * 一份页面模板。
 *
 * 缺省字段在此处落成显式形状（`description: null`、`blocks: []`、`forms: {}`），
 * 渲染器因此不必逐处判断 undefined。少判一处的表现是一块内容静默消失。
 */
export const pageTemplateSchema = z
  .strictObject({
    schema: z.literal(PAGE_TEMPLATE_SCHEMA_ID),
    id: z
      .string()
      .max(120)
      .regex(TEMPLATE_ID_PATTERN, "模板 id 需为点分小写标识，例如 system.default。"),
    label: z.string().trim().min(1, "模板 label 不能为空。").max(120),
    owner: z
      .string()
      .max(64)
      .refine((value) => OWNER_PATTERN.test(value) || appIdSchema.safeParse(value).success, "owner 需为 App 标识。"),
    version: z.number().int().min(1).max(1_000_000),
    description: z
      .string()
      .trim()
      .min(1, "description 不能为空串；不写该项即可省略。")
      .max(300)
      .optional()
      .transform((value) => value ?? null),
    allowAsHomepage: z.boolean().default(false),
    body: z.enum(PAGE_TEMPLATE_BODY_POSITIONS),
    chrome: pageChromeSchema,
    blocks: z.array(pageBlockSchema).max(50).default([]),
    forms: z
      .record(z.string(), pageFormSchema)
      .optional()
      .transform((value) => value ?? {}),
  })
  .superRefine((template, context) => {
    const formIds = new Set(Object.keys(template.forms));

    for (const formId of formIds) {
      if (!FORM_ID_PATTERN.test(formId)) {
        context.addIssue({
          code: "custom",
          path: ["forms", formId],
          message: "表单键需为单段标识，例如 rules。",
        });
      }
    }

    for (const [index, block] of template.blocks.entries()) {
      if (block.type === "app-iframe" &&
          (block.appId !== template.owner || !template.id.startsWith(`${block.appId}.`))) {
        context.addIssue({ code: "custom", path: ["blocks", index, "appId"], message: "嵌入块必须属于模板的 App。" });
      }

      if (block.type === "form" && !formIds.has(block.id)) {
        context.addIssue({
          code: "custom",
          path: ["blocks", index, "id"],
          message: `表单「${block.id}」未在 forms 里声明。`,
        });
      }

      if (block.type === "component" && block.slots) {
        for (const [slot, formId] of Object.entries(block.slots)) {
          if (!SLOT_NAME_PATTERN.test(slot)) {
            context.addIssue({
              code: "custom",
              path: ["blocks", index, "slots", slot],
              message: "槽位名需以字母开头，只含字母、数字、下划线或连字符。",
            });
          }
          if (!formIds.has(formId)) {
            context.addIssue({
              code: "custom",
              path: ["blocks", index, "slots", slot],
              message: `槽位「${slot}」引用的表单「${formId}」未在 forms 里声明。`,
            });
          }
        }
      }
    }

    /*
      正文位置只有两种来源：`TOP` / `BOTTOM` / `HIDE` 由字段本身决定，`CUSTOM` 则
      必须由 blocks 里的一个 body 块回答。两者同时出现会让「正文放在何处」有两个
      答案，而渲染顺序只能是其中一种，所以在此判成非法，不留给渲染器猜。
    */
    const bodyBlocks = template.blocks.filter((block) => block.type === "body");

    if (template.body === "CUSTOM") {
      if (bodyBlocks.length !== 1) {
        context.addIssue({
          code: "custom",
          path: ["blocks"],
          message: "body: CUSTOM 要求 blocks 仅包含一个 body 块。",
        });
      }
    } else if (bodyBlocks.length > 0) {
      context.addIssue({
        code: "custom",
        path: ["blocks"],
        message: "只有 body: CUSTOM 的模板可以包含 body 块。",
      });
    }
  });

export type PageTemplate = z.infer<typeof pageTemplateSchema>;

/* Rosetta 迁移声明 */

const settingKeySchema = z
  .string()
  .max(120)
  .regex(SETTING_KEY_PATTERN, "设置键需为点分标识，例如 linker.path.index。");

const createPageStepSchema = z.strictObject({
  action: z.literal("create-page-from-setting"),
  setting: settingKeySchema,
  defaultPath: z
    .string()
    .max(240)
    .regex(PAGE_PATH_PATTERN, "defaultPath 需为站内多段路径，例如 /links/apply。"),
  template: z
    .string()
    .max(120)
    .regex(TEMPLATE_ID_PATTERN, "template 需为已登记的模板 id。"),
  title: z.string().trim().min(1, "title 不能为空。").max(120),
  subtitleSetting: settingKeySchema.optional(),
  subtitle: z.string().trim().max(200).nullable().optional(),
  status: z.enum(["draft", "published"]),
});

const deleteSettingsStepSchema = z.strictObject({
  action: z.literal("delete-settings"),
  settings: z.array(settingKeySchema).min(1).max(20),
});

const rosettaStepSchema = z.discriminatedUnion("action", [
  createPageStepSchema,
  deleteSettingsStepSchema,
]);

export type RosettaMigrationStep = z.infer<typeof rosettaStepSchema>;

/**
 * 一份 Rosetta 迁移声明。
 *
 * 步骤顺序有意义（创建页面在前、删旧设置在后），因此数组原样保留，不排序。
 */
export const rosettaMigrationSchema = z
  .strictObject({
    schema: z.literal(ROSETTA_SCHEMA_ID),
    id: z
      .string()
      .max(120)
      .regex(TEMPLATE_ID_PATTERN, "迁移 id 需为点分小写标识，例如 linker.pages-v1。"),
    owner: z
      .string()
      .max(40)
      .regex(OWNER_PATTERN, "owner 需为 App id。"),
    version: z.number().int().min(1).max(1_000_000),
    steps: z.array(rosettaStepSchema).min(1, "steps 不能为空。").max(50),
  })
  .superRefine((migration, context) => {
    for (const [index, step] of migration.steps.entries()) {
      if (step.action !== "create-page-from-setting") continue;

      const hasSubtitle = typeof step.subtitle === "string" && step.subtitle !== "";
      if (hasSubtitle && step.subtitleSetting !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["steps", index],
          message: "subtitle 与 subtitleSetting 只能写一个：同时出现时无法确定副标题取哪一份。",
        });
      }
    }
  });

export type RosettaMigration = z.infer<typeof rosettaMigrationSchema>;

/* 生成产物类型 */

/** 生成产物里的一条页面模板。`yaml` 是原始文本，`hash` 是同一段文本的 SHA-256。 */
export type GeneratedPageTemplateEntry = {
  id: string;
  label: string;
  description: string | null;
  version: number;
  hash: string;
  yaml: string;
};

/** 生成产物里的一条 Rosetta 迁移声明。 */
export type GeneratedRosettaEntry = {
  id: string;
  owner: string;
  version: number;
  hash: string;
  yaml: string;
};

/** 一个 App 随包分发的全部声明（页面模板与 Rosetta 迁移）。 */
export type GeneratedTemplate = {
  appId: string;
  plugin?: true;
  appVersion: string;
  templates: GeneratedPageTemplateEntry[];
  rosetta: GeneratedRosettaEntry[];
};

/* SHA-256 摘要 */

/** 文本的 SHA-256 摘要，前缀 `sha256:`。YAML 原文按 UTF-8 字节计算。 */
export function hashTemplateText(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

export type AppManifestEntry = { id: string; hash: string };

export type AppManifestInput = {
  appVersion: string;
  templates: readonly AppManifestEntry[];
  rosetta: readonly AppManifestEntry[];
};

/**
 * 一个 App 的清单 hash。
 *
 * 覆盖 appVersion 与全部声明条目的 id + hash：任何一条模板或迁移改动都会改变该值，
 * 注册表据此判断「库里的记录是否由本版产物写下」。标签、描述写在 YAML 里，因此也
 * 随 YAML 的 hash 一起进入清单，不需要单独列字段。
 *
 * 条目在函数内部按 id 排序，调用方不必关心生成产物里的顺序。
 */
export function computeAppManifestHash(input: AppManifestInput): string {
  const normalize = (entries: readonly AppManifestEntry[]) =>
    [...entries]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((entry) => ({ id: entry.id, hash: entry.hash }));

  const payload = {
    appVersion: input.appVersion,
    templates: normalize(input.templates),
    rosetta: normalize(input.rosetta),
  };

  return hashTemplateText(JSON.stringify(payload));
}

/* YAML 解析与校验 */

export type ParsedTemplateDocument =
  | { ok: true; kind: "page-template"; data: PageTemplate }
  | { ok: true; kind: "rosetta"; data: RosettaMigration }
  | { ok: false; message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** zod 报错压成一行，带上字段路径。生成脚本与日志都直接展示该值。 */
export function zodMessage(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "<根>";
      return `${path}：${issue.message}`;
    })
    .join("；");
}

/**
 * 解析并校验一份模板 / Rosetta YAML。
 *
 * 顺序是刻意的：先按字节判大小，再解析，再按 `schema` 字段分派给对应的严格对象。
 * 大小放在解析之前，因为解析本身会消耗内存与时间，上限要在资源消耗之前生效。
 */
export function parseTemplateYaml(text: string): ParsedTemplateDocument {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > TEMPLATE_MAX_FILE_BYTES) {
    return {
      ok: false,
      message: `文件 ${bytes} 字节，超过上限 ${TEMPLATE_MAX_FILE_BYTES}。`,
    };
  }

  let document: ReturnType<typeof parseDocument>;
  try {
    document = parseDocument(text, {
      customTags: [],
      uniqueKeys: true,
    });
  } catch (error) {
    return { ok: false, message: `YAML 解析失败：${messageOf(error)}` };
  }

  const problems = [...document.errors, ...document.warnings];
  if (problems.length > 0) {
    return {
      ok: false,
      message: `YAML 含不接受的内容：${problems
        .map((problem) => problem.message.split("\n")[0])
        .join("；")}`,
    };
  }

  let value: unknown;
  try {
    /*
      `customTags: []` 与随后对 `document.warnings` 的检查一起，让带未解析标签
      （`!Foo`）的文档判失败，避免把标签悄悄丢掉。`maxAliasCount` 限制锚点展开
      数量，避免一份小文件在转数据阶段被放大成大对象。
    */
    value = document.toJS({ maxAliasCount: 100 });
  } catch (error) {
    return { ok: false, message: `YAML 转数据失败：${messageOf(error)}` };
  }

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, message: "YAML 根节点必须是一个映射。" };
  }

  const schemaId = (value as Record<string, unknown>).schema;

  if (schemaId === PAGE_TEMPLATE_SCHEMA_ID) {
    const parsed = pageTemplateSchema.safeParse(value);
    if (!parsed.success) {
      return { ok: false, message: `页面模板不合法：${zodMessage(parsed.error)}` };
    }
    return { ok: true, kind: "page-template", data: parsed.data };
  }

  if (schemaId === ROSETTA_SCHEMA_ID) {
    const parsed = rosettaMigrationSchema.safeParse(value);
    if (!parsed.success) {
      return { ok: false, message: `迁移声明不合法：${zodMessage(parsed.error)}` };
    }
    return { ok: true, kind: "rosetta", data: parsed.data };
  }

  return {
    ok: false,
    message: `未知的 schema 标识：${String(schemaId)}。允许的是 ${PAGE_TEMPLATE_SCHEMA_ID} 或 ${ROSETTA_SCHEMA_ID}。`,
  };
}

/**
 * 提交方与声明的归属是否一致。
 *
 * 两条都查：owner 必须等于所在目录的 App id 或 system；id 必须以 `<appId>.` 开头。
 * 只查一条的话，一个 App 可以声明属于别的 App 的模板，而 id 决定了注册表里该模板
 * 归谁、能不能被关闭。
 */
export function templateOwnershipError(
  id: string,
  owner: string,
  appId: string,
): string | null {
  if (owner !== appId) {
    return `owner「${owner}」与所在目录的 App「${appId}」不一致。`;
  }

  if (!id.startsWith(`${appId}.`)) {
    return `id「${id}」需要以「${appId}.」开头。`;
  }

  return null;
}
