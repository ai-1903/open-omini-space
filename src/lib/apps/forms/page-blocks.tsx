import { PAGE_BLOCKS_EDITOR_FORM } from "@/lib/apps/forms/page-blocks-editor";
import { PAGE_BLOCKS_VIEW_FORM } from "@/lib/apps/forms/page-blocks-view";
import {
  PAGE_FORM_VALUES,
  SYSTEM_BLOCKS_FORM_ROUTE,
} from "@/lib/apps/page-form-values";
import type { PageFormDefinition } from "@/lib/apps/page-form-types";

/**
 * 块页面表单（呈现与编辑）的服务端合成。
 *
 * 呈现与编辑分别放在独立模块中：
 *
 * - `page-blocks-view.tsx` 带 `server-only`，块视图可以在渲染时查库；
 * - `page-blocks-editor.tsx` 只被页面编辑器的客户端注册表引用。
 *
 * 此处合成完整定义，只给服务端的表单注册表（`page-forms.tsx`）使用。客户端编辑器
 * 不走本文件，而是经 `page-forms-editor.tsx` 只取编辑侧，避免把服务端查库链卷进
 * 浏览器包。
 *
 * 两种组件都只画块本身，页面标题、版心与区块间距仍由页面层负责。
 */
export const PAGE_BLOCKS_FORM: PageFormDefinition = {
  ...PAGE_FORM_VALUES[SYSTEM_BLOCKS_FORM_ROUTE],
  renderView: PAGE_BLOCKS_VIEW_FORM.renderView,
  renderEditor: PAGE_BLOCKS_EDITOR_FORM.renderEditor,
};
