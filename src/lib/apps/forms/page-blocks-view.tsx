import "server-only";

import * as React from "react";

import { PageBlocksView } from "@/lib/apps/page-blocks/view";
import {
  PAGE_FORM_VALUES,
  SYSTEM_BLOCKS_FORM_ROUTE,
} from "@/lib/apps/page-form-values";
import type { PageFormViewDefinition } from "@/lib/apps/page-form-types";

/**
 * 块页面表单的呈现侧定义。
 *
 * `server-only` 是此链的必要条件：块页面的内容列表与瞬息卡片在渲染时查库。页面
 * 编辑器的客户端注册表一旦 import 到此文件，查库链就进入浏览器包，Next 会以
 * `server-only cannot be imported from a Client Component module` 终止构建。
 *
 * 编辑侧在 `page-blocks-editor.tsx`，两份由 `page-blocks.tsx` 合成给服务端注册表。
 */
function renderPageBlocksView(value: unknown): React.ReactNode {
  return <PageBlocksView value={value} />;
}

/** 值定义与呈现实现的合成。注册表按 route 取用。 */
export const PAGE_BLOCKS_VIEW_FORM: PageFormViewDefinition = {
  ...PAGE_FORM_VALUES[SYSTEM_BLOCKS_FORM_ROUTE],
  renderView: renderPageBlocksView,
};
