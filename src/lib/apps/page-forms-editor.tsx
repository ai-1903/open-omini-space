"use client";

import * as React from "react";

import { LINKER_RULES_FORM } from "@/lib/apps/forms/linker-rules";
import { PAGE_BLOCKS_EDITOR_FORM } from "@/lib/apps/forms/page-blocks-editor";
import type { PageFormEditorDefinition } from "@/lib/apps/page-form-types";
import {
  LINKER_RULES_FORM_ROUTE,
  SYSTEM_BLOCKS_FORM_ROUTE,
} from "@/lib/apps/page-form-values";

/**
 * 页面表单注册表（编辑侧）。
 *
 * 与 `page-forms.tsx` 成对：`page-forms.tsx` 只合成呈现，运行在服务端（块页面中的
 * 内容列表与瞬息卡片在渲染时查库）；本文件只合成编辑，随页面编辑器进入浏览器包。
 *
 * 两份注册表必须分开的原因：页面编辑器是客户端组件，其静态依赖全部进入客户端层。
 * 呈现侧的块表单（`forms/page-blocks-view.tsx`）带 `server-only`，与编辑侧合成
 * 同一模块时，客户端 import 会触发 Next 的构建期错误：
 * `server-only cannot be imported from a Client Component module`。
 *
 * 因此呈现与编辑各有各的注册表，两边用 `page-form-routes.ts` 的同一份名单约束键。
 *
 * 注意：本文件不 import `page-forms.tsx`。该 import 会把服务端注册表重新拉回
 * 客户端模块图，拆分的意义随之消失。
 */

/** 编辑侧的注册表：键与呈现侧相同，值只带 `renderEditor`。 */
export const PAGE_FORM_EDITORS: Record<string, PageFormEditorDefinition> = {
  [LINKER_RULES_FORM_ROUTE]: LINKER_RULES_FORM,
  [SYSTEM_BLOCKS_FORM_ROUTE]: PAGE_BLOCKS_EDITOR_FORM,
};

/** 后台编辑一张表单。未注册的表单不渲染，模板校验会提前挡下。 */
export function PageFormEditor({
  formId,
  value,
  onChange,
}: {
  formId: string;
  value: unknown;
  onChange: (value: unknown) => void;
}): React.ReactNode {
  const definition = PAGE_FORM_EDITORS[formId];

  if (!definition) return null;

  return definition.renderEditor({ value, onChange });
}
