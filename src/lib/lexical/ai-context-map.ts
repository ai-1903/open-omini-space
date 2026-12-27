/**
 * 统一 AI 上下文的映射：码位偏移与 Lexical 文本节点点位互相换算，并把一段原文
 * 落成可写入的范围。
 *
 * 字符单位有两种，只在本文换算一次：
 *
 * 一、码位（code point）。`AiTextContext` 里的 `length`、`start`、`end`、`index`
 *    全部按码位计，与 `Array.from(text).length` 一致，也与客户端已有的截断、
 *    字数、选区上下文口径一致。emoji 因此在一篇正文里只算一个字。
 * 二、UTF-16 下标。`AiTextPoint.offset` 用该口径：Lexical 的选区点位是
 *    `(节点 key, 节点内 UTF-16 偏移)`，`setSelectionRange` 与文本节点的下标
 *    同样是 UTF-16。两种口径在代理对上会差一位，换算收在本文。
 *
 * 判据保持既有语义：只认第一处、找不到为空、空片段为空。`textTargetIndex` 是该
 * 判据的唯一实现，富文本定位与 Markdown 正文替换共用该实现。
 *
 * 本文是纯函数，不读取编辑器状态，也不构造选区，因此可以在 Node 里直接验收。
 */

import type { AiTextContext } from "./ai-context";

/** 文本节点点位：节点 key 与节点内 UTF-16 偏移。 */
export type AiTextPoint = {
  key: string;
  offset: number;
};

/** 两端点位。两端可以落在不同文本节点上，被格式切开的片段因此可以一次替换。 */
export type AiTextRange = {
  anchor: AiTextPoint;
  focus: AiTextPoint;
};

/** 片段无法落地的三类原因。 */
export type AiTargetMissingReason =
  /** 正文里已无该片段。 */
  | "missing"
  /** 片段跨过声明里带字符的块间分隔符，即跨块。 */
  | "cross-block"
  /** 片段跨过不可替换节点（装饰节点或未知节点）。 */
  | "opaque";

export type AiTargetLocation =
  | {
      ok: true;
      /** 片段在投影里的起点，码位。 */
      start: number;
      /** 片段在投影里的终点（不含），码位。 */
      end: number;
      range: AiTextRange;
    }
  | { ok: false; reason: AiTargetMissingReason };

/** 字符串的码位长度。 */
export function codepointLength(text: string): number {
  return Array.from(text).length;
}

/**
 * UTF-16 下标换算成码位下标。
 *
 * 下标落在代理对中间时按「该字符之后」处理：调用方给出的点位本来就该落在字符
 * 边界上，中间值只可能来自越界数据，夹紧比抛异常安全。
 */
export function utf16ToCodepointIndex(text: string, utf16Offset: number): number {
  if (utf16Offset <= 0) return 0;

  let utf16 = 0;
  let codepoints = 0;

  for (const char of text) {
    if (utf16 >= utf16Offset) break;

    utf16 += char.length;
    codepoints += 1;
  }

  return codepoints;
}

/** 码位下标换算成 UTF-16 下标。超出末尾时夹到字符串末尾。 */
export function codepointToUtf16Index(text: string, codepointOffset: number): number {
  if (codepointOffset <= 0) return 0;

  let utf16 = 0;
  let codepoints = 0;

  for (const char of text) {
    if (codepoints >= codepointOffset) break;

    utf16 += char.length;
    codepoints += 1;
  }

  return utf16;
}

/**
 * 片段第一处出现的起点（UTF-16 下标）。空片段与找不到均为空。
 *
 * 判据是「第一处」而不是最近的光标位置：建议以片段定位，同一片段出现多次时
 * 无法区分，取第一处至少是确定的。改判据会让既有建议应用到别的段上。
 */
export function textTargetIndex(text: string, target: string): number | null {
  if (target === "") return null;

  const index = text.indexOf(target);

  return index === -1 ? null : index;
}

/**
 * 投影里的码位偏移落成文本节点点位。
 *
 * 落在块间分隔符里时为空：该偏移不属于任何文本节点，选区无法指向一个分隔符。
 * 空文本节点无字符，直接跳过；跳过之后边界偏移仍由相邻的非空节点接住。
 */
export function aiContextPointAt(
  context: AiTextContext,
  textIndex: number,
): AiTextPoint | null {
  for (const span of context.spans) {
    if (span.start === span.end) continue;
    if (textIndex < span.start) continue;
    if (textIndex > span.end) continue;

    return {
      key: span.key,
      offset: codepointToUtf16Index(span.text, textIndex - span.start),
    };
  }

  return null;
}

/** 一段码位区间落成两端点位。任一端落不进文本节点时为空。 */
export function aiContextRangeAt(
  context: AiTextContext,
  start: number,
  end: number,
): AiTextRange | null {
  if (start < 0 || end < start || end > context.length) return null;

  const anchor = aiContextPointAt(context, start);
  const focus = aiContextPointAt(context, end);

  if (anchor === null || focus === null) return null;

  return { anchor, focus };
}

/**
 * 区间是否跨过带字符的分隔符。
 *
 * 零宽分隔符（行内换行）不算跨：该边界在投影里不占字符，片段可以跨过该边界继续
 * 匹配。带字符的分隔符（块间换行）占了位置，片段跨过该分隔符即跨块，宁可拒绝也
 * 不静默并块。
 */
function crossesSeparator(
  context: AiTextContext,
  start: number,
  end: number,
): boolean {
  for (const separator of context.separators) {
    if (separator.text === "") continue;

    const separatorEnd = separator.index + codepointLength(separator.text);

    if (start < separatorEnd && separator.index < end) return true;
  }

  return false;
}

/**
 * 区间是否从不可替换节点中间穿过。
 *
 * 判据取「严格内部」：片段起止点正好贴着不可替换节点时，替换不会动该节点，
 * 因此允许。起止点之间存在不可替换节点时，删除会把该节点一并吞掉，拒绝。
 */
function crossesOpaque(
  context: AiTextContext,
  start: number,
  end: number,
): boolean {
  for (const node of context.opaque) {
    if (node.index > start && node.index < end) return true;
  }

  return false;
}

/**
 * 定位一段原文，并给出可写入的两端点位。
 *
 * 依次判三件事，任一不成立即拒绝：片段仍在投影里（`missing`）、不跨块
 * （`cross-block`）、不从不可替换节点中间穿过（`opaque`）。调用方按原因决定
 * 提示文案，不把拒绝当成成功。
 */
export function locateAiContextTarget(
  context: AiTextContext,
  target: string,
): AiTargetLocation {
  const utf16Start = textTargetIndex(context.text, target);

  if (utf16Start === null) return { ok: false, reason: "missing" };

  const start = utf16ToCodepointIndex(context.text, utf16Start);
  const end = start + codepointLength(target);

  if (crossesSeparator(context, start, end)) {
    return { ok: false, reason: "cross-block" };
  }

  if (crossesOpaque(context, start, end)) {
    return { ok: false, reason: "opaque" };
  }

  const range = aiContextRangeAt(context, start, end);

  if (range === null) return { ok: false, reason: "missing" };

  return { ok: true, start, end, range };
}
