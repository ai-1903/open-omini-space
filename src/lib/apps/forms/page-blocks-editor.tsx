import * as React from "react";

import { PageBlocksEditor } from "@/lib/apps/page-blocks/editor";
import {
  PAGE_FORM_VALUES,
  SYSTEM_BLOCKS_FORM_ROUTE,
} from "@/lib/apps/page-form-values";
import type { PageFormEditorDefinition } from "@/lib/apps/page-form-types";

/**
 * 块页面表单的编辑侧定义。
 *
 * 与 `page-blocks-view.tsx` 成对：`page-blocks-view.tsx` 运行在服务端（块视图要
 * 查库），本文件只被页面编辑器的客户端注册表引用。两边分开之后，浏览器包不会经
 * 编辑侧牵入服务端查库链。
 *
 * 本模块不写 `"use client"`：由客户端组件引用的普通模块，客户端层编译即可；服务端
 * 的表单注册表（`page-forms.tsx`）确实会合成完整定义，但只是对象组合，不渲染编辑器。
 */
export function renderPageBlocksEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
}): React.ReactNode {
  return <PageBlocksEditor value={value} onChange={onChange} />;
}

/** 值定义与编辑实现的合成。注册表按 route 取用。 */
export const PAGE_BLOCKS_EDITOR_FORM: PageFormEditorDefinition = {
  ...PAGE_FORM_VALUES[SYSTEM_BLOCKS_FORM_ROUTE],
  renderEditor: renderPageBlocksEditor,
};
