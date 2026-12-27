/**
 * 搜索口径的纯文本投影（薄壳）。
 *
 * 遍历与两种口径的实现在 `projection.ts`：一份正文树只走一次，AI 口径与搜索口径
 * 从同一份结构上派生。本文件只保留两个对外名字，导出名与签名保持原样，调用点
 * （`project.ts` 与五个编辑器入口）因此不用改动。
 *
 * 为什么搜索口径不是 `$getRoot().getTextContent()`。
 *
 * 连接卡片、照片组、附件、行内公式等装饰节点，正文存在节点自身字段里，不在子
 * 节点上，而 `getTextContent()` 只拼子节点。用该写法的结果是「文章写得越丰富，
 * 能搜到的字越少」，而页面上一切正常。收字段的判据与排除表在 `projection.ts`
 * 的 `collectableTextOf` 与 `SKIP_KEYS`。
 */

import {
  projectionFirstBlockText,
  projectionPlainText,
} from "./projection";

/** 整篇正文按搜索口径拼成的纯文本，块与块之间换行。 */
export function collectPlainText(): string {
  return projectionPlainText();
}

/** 第一个有字的顶层块，给编辑器的「获取摘要」「获取 SEO 描述」按钮用。 */
export function firstBlockText(): string {
  return projectionFirstBlockText();
}
