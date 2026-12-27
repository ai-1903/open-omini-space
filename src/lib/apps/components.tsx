import type { ReactNode } from "react";

import { LinkerApplyPage } from "@/components/site/linker-apply-page";
import { LinkerPage } from "@/components/site/linker-page";
import type { PageRenderData } from "@/components/site/page-renderer";

/**
 * 页面组件注册表。
 *
 * 模板 YAML 的 `blocks[].type: component` 只写一个 id；渲染器按该 id 在此处取组件。
 * 组件为服务端组件，可自行读取数据。页面记录里的标题、副标题、正文、表单数据由
 * 渲染器统一处理，组件只负责自身内容。
 *
 * 模板管线不校验该 id 是否存在，否则模板生成脚本会反向依赖本文件（进而依赖数据库
 * 与 React 组件）。缺失的组件由渲染器兜底：跳过该块并继续渲染其余内容，公开页面
 * 不因此报错。
 *
 * 组件不渲染 `<main>`、页面级 `<h1>` 与版心宽度，三样均由渲染器负责。组件内再写
 * 一份会让同一页出现两个 main、两个页面标题或两套宽度。
 */

export type PageComponentProps = {
  page: PageRenderData;
  /** 已渲染的表单节点，键来自模板里该组件的 `slots` 映射。 */
  slots: Record<string, ReactNode>;
};

export type PageComponent = (props: PageComponentProps) => ReactNode;

export const APP_PAGE_COMPONENTS: Record<string, PageComponent> = {
  /*
    Linker 两页由页面记录驱动，模板声明数据与表单，组件只画自身内容。
    `linker.apply` 的规范列表在模板中对应 `slots.rules`，渲染器已按表单定义渲染
    成节点传入。
  */
  "linker.index": () => <LinkerPage />,
  "linker.apply": ({ slots }) => <LinkerApplyPage rulesSlot={slots.rules} />,
};
