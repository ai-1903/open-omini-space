import type { ReactNode } from "react";

import type { PageFormValueDefinition } from "./page-form-values";

/**
 * 一张页面表单的定义。值一半来自 `page-form-values.ts`，呈现与编辑一半由各表单
 * 模块给出。
 *
 * 呈现与编辑拆成两个类型（而不是只有一个完整定义），原因是两边必须分到不同的
 * 编译层：
 *
 * - 前台呈现运行在服务端，块页面中的内容列表与瞬息卡片在渲染时查库（`server-only`）；
 * - 后台编辑运行在客户端，随页面编辑器进入浏览器包。
 *
 * 只给完整定义时，两个注册表只能合成一份模块。客户端编辑器一旦 import 该模块，
 * 服务端查库链就进入客户端编译层，Next 的 `server-only` 规则会在构建期报错。
 * 拆开之后，`page-forms.tsx` 只合成呈现侧，`page-forms-editor.tsx` 只合成编辑侧，
 * 两边各有各的模块图。
 *
 * 各表单模块只依赖本类型与值定义，页面注册表负责合成。Node 探针因此可以只加载
 * 某个表单模块，不必经过带样式与浏览器依赖的注册表。
 */
export type PageFormViewDefinition = PageFormValueDefinition & {
  renderView(value: unknown): ReactNode;
};

export type PageFormEditorDefinition = PageFormValueDefinition & {
  renderEditor(props: {
    value: unknown;
    onChange: (value: unknown) => void;
  }): ReactNode;
};

export type PageFormDefinition = PageFormViewDefinition &
  PageFormEditorDefinition;
