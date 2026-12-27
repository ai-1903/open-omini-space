import * as React from "react";

import { LINKER_RULES_FORM } from "@/lib/apps/forms/linker-rules";
import { PAGE_BLOCKS_FORM } from "@/lib/apps/forms/page-blocks";
import type { PageFormDefinition } from "@/lib/apps/page-form-types";
import {
  isPageFormRoute,
  PAGE_FORM_ROUTE_IDS,
} from "@/lib/apps/page-form-routes";
import {
  LINKER_RULES_FORM_ROUTE,
  PAGE_FORM_VALUES,
  SYSTEM_BLOCKS_FORM_ROUTE,
} from "@/lib/apps/page-form-values";

/**
 * 页面表单注册表（呈现侧）。
 *
 * 模板 YAML 的 `forms.<键>` 只声明「页面有哪些表单、显示成列表还是表单、空值是否
 * 隐藏」，数据形状与校验在 `page-form-values.ts`，前台呈现与后台编辑在各自的表单
 * 模块里（`forms/`）。模板由受信任的 YAML 提供，不携带可执行代码；表单编辑界面
 * 随代码迭代，因此两边分开。
 *
 * 关于呈现与编辑为何拆成两份注册表：见 `page-form-types.ts` 的类型说明。简言之，
 * 块页面的呈现要在服务端查库，而页面编辑器的客户端注册表只取编辑器，两边不能
 * 合成同一份模块图。
 *
 * 本文件不加 `"use client"`。页面服务层只需要值部分（从 `page-form-values.ts`
 * 引，不牵入 React），前台渲染器才需要此处的组件。
 *
 * 拆分表单模块的另一个作用：Node 探针可以只加载单个表单模块验证元素树，不必经过
 * 本注册表牵入块编辑器一类浏览器依赖。
 */

export {
  emptyPageFormValue,
  isEmptyPageFormValue,
  LINKER_RULES_FORM_ROUTE,
  MAX_PAGE_RULE_ITEMS,
  MAX_PAGE_RULE_MARKDOWN,
  SYSTEM_BLOCKS_FORM_ROUTE,
  validatePageFormValue,
  type PageFormValidation,
  type PageRuleItem,
  type PageRulesValue,
} from "@/lib/apps/page-form-values";

export type { PageFormDefinition };

/* 合成注册表 */

/**
 * 值定义与呈现实现的合成。键与 `route` 同值：模板 YAML 的 `forms.<键>.route`
 * 指向此处，`formData` 也按同一键存。
 */
export const PAGE_FORMS: Record<string, PageFormDefinition> = {
  [LINKER_RULES_FORM_ROUTE]: LINKER_RULES_FORM,
  [SYSTEM_BLOCKS_FORM_ROUTE]: PAGE_BLOCKS_FORM,
};

/*
  一致性提示。
  模板管线用 `PAGE_FORM_ROUTE_IDS` 判断 `forms.*.route` 是否存在，渲染器用本文件
  的键取定义。两处写成两份清单，漏改一边时模板校验通过、前台该节消失。正式构建
  不打印。
*/
if (process.env.NODE_ENV !== "production") {
  for (const route of Object.keys(PAGE_FORMS)) {
    if (!isPageFormRoute(route)) {
      console.warn(
        `[page-forms] 表单 ${route} 不在 PAGE_FORM_ROUTE_IDS 里，模板校验会拒绝。`,
      );
    }
  }

  for (const route of PAGE_FORM_ROUTE_IDS) {
    if (!(route in PAGE_FORMS)) {
      console.warn(`[page-forms] 模板可用的表单 ${route} 缺少呈现实现。`);
    }
  }

  for (const route of Object.keys(PAGE_FORM_VALUES)) {
    if (!(route in PAGE_FORMS)) {
      console.warn(`[page-forms] 表单 ${route} 有值定义，缺少呈现实现。`);
    }
  }
}

/** 按注册标识取完整定义。找不到时返回 `undefined`，由调用方决定降级方式。 */
export function pageFormDefinition(
  formId: string,
): PageFormDefinition | undefined {
  return PAGE_FORMS[formId];
}

/** 前台呈现一张表单。未注册的表单不渲染，模板校验会提前挡下。 */
export function PageFormView({
  formId,
  value,
}: {
  formId: string;
  value: unknown;
}): React.ReactNode {
  const definition = PAGE_FORMS[formId];

  if (!definition) return null;

  return definition.renderView(value);
}
