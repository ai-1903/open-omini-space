/**
 * 统一 AI 上下文的对外入口。
 *
 * 投影的遍历与全部结构在 `projection.ts`：一份正文树只走一次，AI 口径与搜索口径
 * 从同一份结构上派生。本文件只保留 AI 口径的对外名字，导出名与类型保持原样，
 * 调用点（审核发送侧、定位侧、编辑器入口、探针）因此不用改动。
 *
 * AI 口径的规则（完整说明见 `projection.ts` 的文件头）：
 *
 *   · 行内节点之间不插任何字符。粗体、斜体、链接、行内代码、行内公式都只是同一句
 *     话里的结构，不是空格。
 *   · 块与块之间只放声明过的分隔符，位置与宽度都在 `separators` 里。
 *   · 不 trim 真实空白。代码块内容原样保留。
 *   · 装饰节点与未知节点不抛异常，进 `opaque`，不进 `text`。
 *
 * 只能在编辑器上下文里调用（`editor.read()` 或 `editor.update()` 内）。
 */

import {
  $buildProjection,
  type AiTextContext,
  type AiTextContextOptions,
} from "./projection";

export {
  AI_BLOCK_SEPARATOR,
  AI_CONTEXT_UNIT,
  AI_LINE_BREAK_SEPARATOR,
} from "./projection";
export type {
  AiContextUnit,
  AiFormatRun,
  AiOpaqueNode,
  AiOpaqueReason,
  AiSelectionAnchor,
  AiSelectionPoint,
  AiSeparatorKind,
  AiTextContext,
  AiTextContextOptions,
  AiTextFormat,
  AiTextSeparator,
  AiTextSpan,
} from "./projection";

/**
 * 生成一份统一 AI 上下文。
 *
 * 只交出 AI 口径的字段，投影里为搜索口径准备的装饰清单与行内段不向外泄漏。
 */
export function $buildAiTextContext(
  options: AiTextContextOptions = {},
): AiTextContext {
  const projection = $buildProjection(options);

  return {
    unit: projection.unit,
    text: projection.text,
    length: projection.length,
    spans: projection.spans,
    separators: projection.separators,
    runs: projection.runs,
    opaque: projection.opaque,
    selection: projection.selection,
  };
}

/**
 * 投影之外的一个便利出口：只要正文。
 *
 * 审核发送侧与定位侧都由本函数取正文，因此两侧必然一致；调用方若还要核对结构，
 * 直接调用 `$buildAiTextContext`。
 */
export function $readAiContextText(
  options: AiTextContextOptions = {},
): string {
  return $buildProjection(options).text;
}
