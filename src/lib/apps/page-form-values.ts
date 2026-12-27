/**
 * 页面表单的数据形状与校验（零 React）。
 *
 * 页面服务层在服务端校验表单数据，探针也只需判断「数据合法与否、空与否」。
 * 呈现与编辑在 `page-forms.tsx`。分开的边界是：本文件可以被服务端模块与 Node
 * 探针直接加载，不牵入客户端组件。
 *
 * 新增一张表单时两处都要加：此处给数据形状与校验，`page-forms.tsx` 给渲染。
 */

import {
  emptyPageBlocksValue,
  isEmptyPageBlocksValue,
  validatePageBlocks,
} from "./page-blocks/values";

/** 校验结果。失败时只给一句给人看的话，字段级定位由调用方按表单形状决定。 */
export type PageFormValidation =
  | { ok: true; value: unknown }
  | { ok: false; message: string };

/**
 * 一张表单的「值」一半。
 *
 * 模板 YAML 声明表单的位置、显示形态与空值策略；数据形状与校验由本文件定义。
 * `id` 与 `route` 首版同值，模板 YAML 按该值找到定义。
 */
export type PageFormValueDefinition = {
  id: string;
  label: string;
  route: string;
  display: "list" | "form";
  /** 无数据时的形状。调用方按此填空，避免各处各自拼接。 */
  emptyValue: unknown;
  validate(value: unknown): PageFormValidation;
  /** 表单是否无内容。模板的 `empty: hidden` 依据该结果判断。 */
  isEmpty(value: unknown): boolean;
};

/* Linker 友链申请规范                                                        */

/**
 * 友链申请规范表单。
 *
 * 值为 `{ items: [{ id, markdown }] }`，按数组顺序显示。`id` 只用于编辑器稳定
 * 标识与 React key，不参与呈现。
 *
 * 长度上限为防御性限制：规范列表由站主在后台逐条填写，正常远低于上限。不设上限
 * 时，被改过的请求可以把任意大的 JSON 写进 `pages.form_data`。
 */
export const LINKER_RULES_FORM_ROUTE = "linker.form.rules";

/** 规范条目上限。 */
export const MAX_PAGE_RULE_ITEMS = 50;

/** 单条规范的 Markdown 字符上限。 */
export const MAX_PAGE_RULE_MARKDOWN = 2000;

export type PageRuleItem = { id: string; markdown: string };
export type PageRulesValue = { items: PageRuleItem[] };

export function emptyPageRulesValue(): PageRulesValue {
  return { items: [] };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 只判形状，不判长度。长度与业务约束留给 `validatePageRules` 给出一句话。 */
export function parsePageRules(value: unknown): PageRulesValue | null {
  if (!isRecord(value) || !Array.isArray(value.items)) return null;

  const items: PageRuleItem[] = [];

  for (const raw of value.items) {
    if (!isRecord(raw)) return null;
    if (typeof raw.id !== "string" || raw.id.trim() === "") return null;
    if (typeof raw.markdown !== "string") return null;

    items.push({ id: raw.id.trim(), markdown: raw.markdown });
  }

  return { items };
}

/** 全部条目均无文字时视为空，空行不应在前台撑出一节无文字的标题。 */
export function isEmptyPageRulesValue(value: unknown): boolean {
  const parsed = parsePageRules(value);
  if (parsed === null) return true;

  return parsed.items.every((item) => item.markdown.trim() === "");
}

export function validatePageRules(value: unknown): PageFormValidation {
  const parsed = parsePageRules(value);

  if (parsed === null) {
    return { ok: false, message: "申请规范的数据格式无法识别。" };
  }

  if (parsed.items.length > MAX_PAGE_RULE_ITEMS) {
    return {
      ok: false,
      message: `申请规范最多 ${MAX_PAGE_RULE_ITEMS} 条。`,
    };
  }

  for (const [index, item] of parsed.items.entries()) {
    if (item.markdown.length > MAX_PAGE_RULE_MARKDOWN) {
      return {
        ok: false,
        message: `第 ${index + 1} 条规范超过 ${MAX_PAGE_RULE_MARKDOWN} 个字符。`,
      };
    }
  }

  return { ok: true, value: { items: parsed.items } };
}

/* 空值判断的通用兜底                                                        */

function defaultIsEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (isRecord(value)) return Object.keys(value).length === 0;

  return false;
}

/* 页面块                                                                    */

/**
 * 块页面表单。
 *
 * 值为 `{ blocks: PageBlock[] }`，数组顺序即前台渲染顺序。形状、字段上限与
 * 空值判断都在 `page-blocks/values.ts`；本文件只负责接入页面的表单注册表。
 */
export const SYSTEM_BLOCKS_FORM_ROUTE = "system.blocks";

/* 注册表（值一半）                                                          */

/**
 * 首版注册表。
 *
 * 键与 `route` 同值。模板 YAML 的 `forms.<键>.route` 指向此处，`formData` 也按
 * 同一键存，页面数据换模板时无需再做一层映射。
 *
 * 渲染实现（`renderView` 与 `renderEditor`）在 `page-forms.tsx`，两边合成后才是
 * 规格里的 `PAGE_FORMS`。
 */
export const PAGE_FORM_VALUES: Record<string, PageFormValueDefinition> = {
  "linker.form.rules": {
    id: "linker.form.rules",
    label: "友链申请规范",
    route: "linker.form.rules",
    display: "list",
    emptyValue: emptyPageRulesValue(),
    validate: validatePageRules,
    isEmpty: isEmptyPageRulesValue,
  },
  [SYSTEM_BLOCKS_FORM_ROUTE]: {
    id: SYSTEM_BLOCKS_FORM_ROUTE,
    label: "页面块",
    route: SYSTEM_BLOCKS_FORM_ROUTE,
    display: "form",
    emptyValue: emptyPageBlocksValue(),
    validate: validatePageBlocks,
    isEmpty: isEmptyPageBlocksValue,
  },
};

/** 按注册标识取值定义。找不到时返回 `undefined`，由调用方决定降级方式。 */
export function pageFormValueDefinition(
  formId: string,
): PageFormValueDefinition | undefined {
  return PAGE_FORM_VALUES[formId];
}

/** 深拷贝空值：调用方修改副本，不污染注册表。 */
export function cloneEmptyValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneEmptyValue);

  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cloneEmptyValue(item)]),
    );
  }

  return value;
}

/** 某种表单的空值。每次返回新的对象。 */
export function emptyPageFormValue(formId: string): unknown {
  const definition = PAGE_FORM_VALUES[formId];

  if (!definition) return {};

  return cloneEmptyValue(definition.emptyValue);
}

/** 服务端与后台共用的表单校验。未注册的表单直接拒绝，数据不写入。 */
export function validatePageFormValue(
  formId: string,
  value: unknown,
): PageFormValidation {
  const definition = PAGE_FORM_VALUES[formId];

  if (!definition) return { ok: false, message: `表单「${formId}」未注册。` };

  return definition.validate(value);
}

/** 表单是否无内容。模板用 `empty: hidden` 决定空值时是否隐藏整块。 */
export function isEmptyPageFormValue(formId: string, value: unknown): boolean {
  const definition = PAGE_FORM_VALUES[formId];

  if (!definition) return defaultIsEmpty(value);

  return definition.isEmpty(value);
}
