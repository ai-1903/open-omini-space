/**
 * 统一正文投影：一次遍历，两种渲染。
 *
 * 正文树只有一棵，而读正文的地方有两类用途：
 *
 *   · AI 上下文：要的是「能被模型读、也能被写回」的字符。块间只放声明过的分隔符，
 *     行内节点之间不插字符，真实空白不 trim，装饰节点进 `opaque` 而不进正文。
 *   · 搜索 / 导读 / SEO：要的是「该被搜到的字」。行内节点之间补一个空格便于分词，
 *     装饰节点从自身字段里收出来的字也要进正文。
 *
 * 先前两套口径各写了一份遍历：`ai-context.ts` 一份，`plain-text.ts` 一份。两份都
 * 正确，但「哪些节点的字该被收」的判据从此有两个落点，任何一处调整都可能让
 * 另一处悄悄漂移，而漂移的症状只出现在搜索或页面描述里，页面上看不出来。
 *
 * 本模块把遍历收到一处，两种渲染从同一份结构上派生：
 *
 *   · `text` 与 `spans` / `separators` / `runs` / `opaque` 走 AI 口径。
 *   · `plain.segments` 按文档顺序登记行内段与块边界，plain 渲染器据此还原搜索口径。
 *   · `decorations` 登记每个装饰节点可收成字的正文、行内标记与码位位置，让两种
 *     口径的差异可以逐处核对。
 *
 * 两种渲染的差异被限定在两处：行内段之间的连接符，以及装饰段是否参与。其余字符
 * 来路相同，因此两套口径不会在别的维度上分叉。
 *
 * 字符单位。
 *
 * 本文所有偏移与长度按码位（code point）计，与 `Array.from(text).length` 一致，
 * 也与客户端已有的截断、字数与选区上下文口径一致。emoji 只算一个字。映射到
 * Lexical 点位（UTF-16）的换算在 `ai-context-map.ts`。
 *
 * 只能在编辑器上下文里调用（`editor.read()` 或 `editor.update()` 内）。
 */

import { $isLinkNode } from "@lexical/link";
import {
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  IS_BOLD,
  IS_CODE,
  IS_ITALIC,
  IS_STRIKETHROUGH,
  IS_SUBSCRIPT,
  IS_SUPERSCRIPT,
  IS_UNDERLINE,
  type LexicalNode,
} from "lexical";

import { codepointLength, utf16ToCodepointIndex } from "./ai-context-map";
import { CONTENT_NODES } from "./config";

/** 本文的字符单位。字段随投影一起交出，调用方不必记口径。 */
export const AI_CONTEXT_UNIT = "codepoint" as const;

export type AiContextUnit = typeof AI_CONTEXT_UNIT;

/** 默认块间分隔符。审核发送侧与定位侧取同一份投影，两侧因此逐字一致。 */
export const AI_BLOCK_SEPARATOR = "\n";

/**
 * 行内换行的声明宽度。
 *
 * 行内换行是结构边界，不是字符：投影里不占位置，`separators` 里仍登记该边界，
 * 位置与零宽都写得明白。片段可以跨过该边界继续匹配，因为该边界并不切分块。
 */
export const AI_LINE_BREAK_SEPARATOR = "";

/** 一段文本节点在投影里的落点。 */
export type AiTextSpan = {
  /** 文本节点 key。 */
  key: string;
  /** 所属块（最近的块级祖先）的 key。 */
  blockKey: string;
  /** 起点，码位。 */
  start: number;
  /** 终点（不含），码位。 */
  end: number;
  /** 该节点的原文。映射时直接取用，不必回查节点。 */
  text: string;
};

/** 分隔符类型。块间换行带字符，行内换行零宽。 */
export type AiSeparatorKind = "block" | "linebreak";

/**
 * 一条声明过的分隔符。
 *
 * `index` 是插入位置的码位偏移：分隔符占 `[index, index + 长度)`。投影里不插入
 * 其他字符，因此清单就是「结构与字符的全部边界」。
 */
export type AiTextSeparator = {
  kind: AiSeparatorKind;
  index: number;
  text: string;
};

/**
 * 一段文字的格式。
 *
 * 来源分三类：文本节点的格式位（粗体、斜体、下划线、删除线、行内代码、上下标）、
 * 行内样式（文字颜色、荧光底色）、父节点类型与属性（链接地址、代码块）。
 */
export type AiTextFormat = {
  bold?: true;
  italic?: true;
  underline?: true;
  strikethrough?: true;
  code?: true;
  subscript?: true;
  superscript?: true;
  color?: string;
  background?: string;
  link?: string;
};

/** 一段同格式的文字。按文本节点归纳，不合并相邻同格式节点。 */
export type AiFormatRun = {
  key: string;
  start: number;
  end: number;
  format: AiTextFormat;
};

/**
 * 不可替换节点的原因。
 *
 * `decorator`：注册表里的装饰节点。`unknown`：注册表之外的类型。两者都不进
 * `text`，区别只在排查时能看出是「设计如此」还是「少注册了一个」。
 */
export type AiOpaqueReason = "decorator" | "unknown";

/**
 * 一个不可替换节点。
 *
 * `index` 是该节点在投影里的位置（码位）。片段从该位置中间穿过时定位拒绝：
 * 删除会连该节点一起吞掉，而替换文本补不回来。
 */
export type AiOpaqueNode = {
  key: string;
  type: string;
  index: number;
  reason: AiOpaqueReason;
};

/**
 * 选区一端的锚点。
 *
 * `offset` 是节点内 UTF-16 偏移，可直接交给
 * `selection.anchor.set(key, offset, "text")`；`textIndex` 是全文码位偏移，
 * 用于与投影对齐。两种单位都写明，调用方不必换算。
 */
export type AiSelectionPoint = {
  key: string;
  offset: number;
  textIndex: number;
};

/** 选区的两端。非范围选区（节点选区、无选区）时整段为空。 */
export type AiSelectionAnchor = {
  anchor: AiSelectionPoint | null;
  focus: AiSelectionPoint | null;
};

/** AI 口径的投影。字段与 `ai-context.ts` 的 `AiTextContext` 同形。 */
export type AiTextContext = {
  unit: AiContextUnit;
  /** 投影出的正文。只有文本节点的字与声明过的分隔符。 */
  text: string;
  /** `text` 的码位长度。 */
  length: number;
  spans: AiTextSpan[];
  separators: AiTextSeparator[];
  runs: AiFormatRun[];
  opaque: AiOpaqueNode[];
  selection: AiSelectionAnchor | null;
};

export type AiTextContextOptions = {
  /** 块间分隔符。默认 `AI_BLOCK_SEPARATOR`。 */
  blockSeparator?: string;
  /** 行内换行的声明宽度。默认 `AI_LINE_BREAK_SEPARATOR`，即零宽。 */
  lineBreakSeparator?: string;
};

/**
 * 一个装饰节点可收成字的内容。
 *
 * `text` 与 plain 渲染器收进正文的文字逐字相同。`inline` 区分行内与块级：
 * 行内装饰与前后行内段连成同一行，块级装饰单独成行。
 *
 * `index` 是该节点在 AI 投影里的码位位置，与 `opaque` 里同 key 的一项相同；
 * `plainIndex` 是该节点可收成字的正文在 plain 投影里的码位起点，无可收成字的
 * 正文时为 `null`。两种位置都交出，差异报表因此能逐处对照。
 */
export type ProjectionDecoration = {
  key: string;
  type: string;
  text: string;
  inline: boolean;
  index: number;
  plainIndex: number | null;
};

/**
 * plain 渲染器的一个行内段。
 *
 * `block` 是块序号：进入一个非行内节点时递增。同块的行内段属于同一行，跨块即
 * 换行。`top` 是顶层子节点的序号，用于还原「第一段」。
 *
 * `text` 已按旧口径收好：文本节点取自身文字并 trim，自身无字时从 `exportJSON()`
 * 的字段里递归收字符串。`decoration` 标记该段来自装饰节点。
 */
export type ProjectionPlainSegment = {
  block: number;
  top: number;
  text: string;
  decoration: boolean;
  /** 该段在 plain 投影里的码位起点。 */
  plainIndex: number;
};

/** plain 渲染器需要的结构，随投影一次交出，渲染时不再遍历正文树。 */
export type ProjectionPlain = {
  segments: ProjectionPlainSegment[];
  /** 顶层子节点的数量，供「第一段」判断末尾。 */
  topCount: number;
};

/** 一份完整投影：AI 口径的字段，加上 plain 口径的结构与装饰节点清单。 */
export type LexicalProjection = AiTextContext & {
  decorations: ProjectionDecoration[];
  plain: ProjectionPlain;
};

/**
 * 不收的字段名。
 *
 * 判据是「该字段的值指向别处，不是一个可以被搜的词」。
 *
 *   · 地址类（`src` / `url` / `href` / `poster`）—— 收进去之后，搜 `https` 或
 *     域名能把全站文章搜出来；
 *   · 标识类（`id` / `key` / `token`）—— 是代号，不是内容；
 *   · 编码类（`thumbhash`）—— 一串二进制摘要，进索引只会变成噪音词；
 *   · 结构类（`type` / `version`）—— 每个节点都有，收进去等于给每一篇都加上
 *     「link-card」一类词。
 *
 * 按字段名排除而不是按节点类型，是为了让新节点也自动吃到该判断。一个叫 `src`
 * 的字段在哪个节点上都不是给人读的。
 */
const SKIP_KEYS: ReadonlySet<string> = new Set([
  "src",
  "url",
  "href",
  "poster",
  "id",
  "key",
  "token",
  "thumbhash",
  "path",
  "alertType",
  "bannerType",
  "layout",
  "display",
  "mimeType",
  "ext",
  "role",
  "tone",
  "type",
  "version",
]);

/** 递归收字符串。数组按元素拆，对象按字段拆，其余类型直接丢。 */
function harvest(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    const trimmed = value.trim();

    if (trimmed !== "") out.push(trimmed);

    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) harvest(item, out);

    return;
  }

  if (value !== null && typeof value === "object") {
    for (const [name, item] of Object.entries(value)) {
      if (SKIP_KEYS.has(name)) continue;

      harvest(item, out);
    }
  }

  // 数字、布尔、null 都不是「字」，跳过。
}

/**
 * 一个叶节点按 plain 口径贡献的字。
 *
 * 先取自身文字并 trim；自身无字时从 `exportJSON()` 里递归收。判据与旧
 * `plain-text.ts` 完全一致，装饰节点的正文存在自身字段里，而
 * `getTextContent()` 对该批节点返回空串。
 *
 * 元素节点不走此处：元素的内容在子节点上，遍历会把子节点各自交进来，此处若再
 * 拼一遍，子节点的字会被算两次。
 */
function collectableTextOf(node: LexicalNode): string {
  const own = node.getTextContent().trim();

  if (own !== "") return own;

  const parts: string[] = [];

  harvest(node.exportJSON(), parts);

  return parts.join(" ");
}

/** 注册表里的节点类。用于区分「装饰节点」与「未知节点」，两者都不进 AI 正文。 */
const REGISTERED_NODES: ReadonlySet<unknown> = new Set<unknown>(CONTENT_NODES);

/** 节点最近一个块级祖先的 key。文本节点都位于块上，root 是最后的兜底。 */
function blockKeyOf(node: LexicalNode): string {
  let current: LexicalNode | null = node.getParent();

  while (current !== null) {
    if (!$isElementNode(current)) return "";

    if (!current.isInline()) return current.getKey();

    current = current.getParent();
  }

  return "";
}

/** 行内样式里取一个属性值。样式串形如 `color: var(--palette-red-500);`。 */
function styleValue(style: string, property: string): string | null {
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");

    if (colon === -1) continue;

    if (part.slice(0, colon).trim() !== property) continue;

    const value = part.slice(colon + 1).trim();

    return value === "" ? null : value;
  }

  return null;
}

/**
 * 一个文本节点的格式。无任何格式时为空。
 *
 * 代码块里的文本节点不带行内代码格式位，但仍属于代码内容：父节点类型是
 * `code` 时一并标记，阅读侧与写入侧对「内容属于代码」的判断才一致。
 */
function formatOf(node: LexicalNode): AiTextFormat | null {
  if (!$isTextNode(node)) return null;

  const format = node.getFormat();
  const result: AiTextFormat = {};

  if (format & IS_BOLD) result.bold = true;
  if (format & IS_ITALIC) result.italic = true;
  if (format & IS_UNDERLINE) result.underline = true;
  if (format & IS_STRIKETHROUGH) result.strikethrough = true;
  if (format & IS_CODE) result.code = true;
  if (format & IS_SUBSCRIPT) result.subscript = true;
  if (format & IS_SUPERSCRIPT) result.superscript = true;

  const style = node.getStyle();
  const color = styleValue(style, "color");
  const background = styleValue(style, "background-color");

  if (color !== null) result.color = color;
  if (background !== null) result.background = background;

  const parent = node.getParent();

  if (parent !== null) {
    if ($isLinkNode(parent)) {
      const url = parent.getURL();

      if (url !== "") result.link = url;
    }

    if (parent.getType() === "code") result.code = true;
  }

  return Object.keys(result).length === 0 ? null : result;
}

/** 选区一端的锚点。点位不在文本节点上（分隔符、节点选区）时为空。 */
function selectionPointOf(
  spansByKey: ReadonlyMap<string, AiTextSpan>,
  key: string,
  utf16Offset: number,
): AiSelectionPoint | null {
  const span = spansByKey.get(key);

  if (span === undefined) return null;

  return {
    key,
    offset: utf16Offset,
    textIndex: span.start + utf16ToCodepointIndex(span.text, utf16Offset),
  };
}

/** 当前选区。非范围选区时整段为空。 */
function $selectionAnchor(
  spansByKey: ReadonlyMap<string, AiTextSpan>,
): AiSelectionAnchor | null {
  const selection = $getSelection();

  if (!$isRangeSelection(selection)) return null;

  return {
    anchor:
      selection.anchor.type === "text"
        ? selectionPointOf(spansByKey, selection.anchor.key, selection.anchor.offset)
        : null,
    focus:
      selection.focus.type === "text"
        ? selectionPointOf(spansByKey, selection.focus.key, selection.focus.offset)
        : null,
  };
}

/** plain 渲染器的两个开关，供差异核对时逐项关闭。 */
export type ProjectionPlainOptions = {
  /** 是否让装饰段参与正文。默认参与，即搜索口径。 */
  includeDecorations?: boolean;
  /** 同块行内段之间的连接符。默认一个空格；传空串即 AI 口径。 */
  inlineSeparator?: string;
};

/**
 * 生成一份统一投影。
 *
 * 投影顺序与边界。
 *
 * 按文档顺序递归。文本节点的字原样接上；跨块时先放一条块分隔符；行内换行登记
 * 一条零宽分隔符；元素节点是容器，往下走；叶节点里除文本与行内换行之外的一律
 * 进 `opaque`，不进 AI 正文。
 *
 * plain 口径在同一趟里登记：遇到非行内节点即递增块序号，叶节点可收成字的正文
 * 记成行内段。渲染时只按块序号分组，不再遍历正文树，因此两套口径共用同一次
 * 遍历，不会各走一遍。
 */
export function $buildProjection(
  options: AiTextContextOptions = {},
): LexicalProjection {
  const blockSeparator = options.blockSeparator ?? AI_BLOCK_SEPARATOR;
  const lineBreakSeparator = options.lineBreakSeparator ?? AI_LINE_BREAK_SEPARATOR;

  const spans: AiTextSpan[] = [];
  const separators: AiTextSeparator[] = [];
  const runs: AiFormatRun[] = [];
  const opaque: AiOpaqueNode[] = [];
  const decorations: ProjectionDecoration[] = [];
  const segments: ProjectionPlainSegment[] = [];
  const parts: string[] = [];

  let length = 0;
  /** plain 投影已产出的码位长度，供装饰段的 `plainIndex` 使用。 */
  let plainLength = 0;
  let plainBlock = 0;
  let lastPlainBlock = -1;
  /** 上一个真正产出字符的块。空块不改变该记录，避免两个分隔符挨在一起。 */
  let lastTextBlockKey: string | null = null;

  const emitSeparator = (kind: AiSeparatorKind, text: string): void => {
    separators.push({ kind, index: length, text });
    parts.push(text);
    length += codepointLength(text);
  };

  /** 登记一个 plain 行内段，返回该段在 plain 投影里的码位起点。 */
  const appendPlain = (
    text: string,
    top: number,
    decoration: boolean,
  ): number => {
    let offset: number;

    if (plainBlock !== lastPlainBlock) {
      /*
        进入新块：上一行到此收尾，本段之前放一个换行。

        首段之前不放换行 —— 无内容时 plain 投影是空串，不是换行。
      */
      offset = plainLength === 0 ? 0 : plainLength + 1;
      lastPlainBlock = plainBlock;
    } else {
      offset = plainLength + 1;
    }

    segments.push({ block: plainBlock, top, text, decoration, plainIndex: offset });
    plainLength = offset + codepointLength(text);

    return offset;
  };

  const visit = (node: LexicalNode, top: number): void => {
    if ($isTextNode(node)) {
      const content = node.getTextContent();
      const blockKey = blockKeyOf(node);
      const format = formatOf(node);

      if (content !== "") {
        if (lastTextBlockKey !== null && lastTextBlockKey !== blockKey) {
          emitSeparator("block", blockSeparator);
        }

        lastTextBlockKey = blockKey;
      }

      const start = length;
      const spanLength = codepointLength(content);

      spans.push({
        key: node.getKey(),
        blockKey,
        start,
        end: start + spanLength,
        text: content,
      });

      if (content !== "") {
        parts.push(content);
        length += spanLength;

        if (format !== null) {
          runs.push({ key: node.getKey(), start, end: start + spanLength, format });
        }
      }

      /*
        plain 口径对文本节点也走「自身有字取自身，否则收字段」：自身文字只含空白
        时 trim 之后为空，旧实现会转而收 `exportJSON()` 的字段。此处逐字保留该
        行为，两套实现在此类边界节点上仍然等价。
      */
      const plainText = collectableTextOf(node);

      if (plainText !== "") appendPlain(plainText, top, false);

      return;
    }

    if ($isLineBreakNode(node)) {
      emitSeparator("linebreak", lineBreakSeparator);

      return;
    }

    if ($isElementNode(node)) {
      if (!node.isInline()) plainBlock += 1;

      for (const child of node.getChildren()) visit(child, top);

      return;
    }

    /*
      叶节点里的其余类型：装饰节点与未知节点。两者都不进 AI 正文，但在 plain
      口径里可能自带可收成字的正文（卡片标题、附件名、公式源码一类）。
    */
    if (!node.isInline()) plainBlock += 1;

    const index = length;
    const text = collectableTextOf(node);
    const plainIndex = text === "" ? null : appendPlain(text, top, true);

    opaque.push({
      key: node.getKey(),
      type: node.getType(),
      index,
      reason: REGISTERED_NODES.has(node.constructor) ? "decorator" : "unknown",
    });
    decorations.push({
      key: node.getKey(),
      type: node.getType(),
      text,
      inline: node.isInline(),
      index,
      plainIndex,
    });
  };

  const children = $getRoot().getChildren();

  for (let index = 0; index < children.length; index += 1) {
    visit(children[index] as LexicalNode, index);
  }

  const spansByKey = new Map(spans.map((span) => [span.key, span]));

  return {
    unit: AI_CONTEXT_UNIT,
    text: parts.join(""),
    length,
    spans,
    separators,
    runs,
    opaque,
    decorations,
    plain: { segments, topCount: children.length },
    selection: $selectionAnchor(spansByKey),
  };
}

/**
 * 按 plain 口径渲染一份投影。
 *
 * 同块行内段用 `inlineSeparator` 连接，块与块之间换行，空行不输出。装饰段是否
 * 参与由 `includeDecorations` 决定：搜索口径参与，AI 口径不参与。
 *
 * 两个开关的默认值就是搜索口径。差异核对时把连接符换成空串、去掉装饰段，得到
 * 的正文应当与 AI 投影逐字相同 —— 两个渲染器的差异因此只有两个位置。
 */
export function renderProjectionPlain(
  projection: LexicalProjection,
  options: ProjectionPlainOptions = {},
): string {
  const includeDecorations = options.includeDecorations ?? true;
  const inlineSeparator = options.inlineSeparator ?? " ";
  const lines: string[] = [];
  let current: string[] = [];
  let block = -1;

  const flush = (): void => {
    const line = current.join(inlineSeparator).trim();

    if (line !== "") lines.push(line);

    current = [];
  };

  for (const segment of projection.plain.segments) {
    if (segment.block !== block) {
      flush();
      block = segment.block;
    }

    if (!includeDecorations && segment.decoration) continue;

    current.push(segment.text);
  }

  flush();

  return lines.join("\n");
}

/** AI 口径的正文。与旧 `$buildAiTextContext().text` 逐字相同。 */
export function projectionText(options: AiTextContextOptions = {}): string {
  return $buildProjection(options).text;
}

/** 搜索口径的正文。与旧 `collectPlainText()` 逐字相同。 */
export function projectionPlainText(): string {
  return renderProjectionPlain($buildProjection());
}

/**
 * 第一段：第一个顶层块里全部可收成字的正文。
 *
 * 给编辑器的「获取摘要」「获取 SEO 描述」按钮用。判据是「第一个有字的顶层
 * 块」，标题也算块；装饰节点的字同样参与。
 */
export function projectionFirstBlockText(): string {
  const projection = $buildProjection();
  let currentTop = -1;
  let parts: string[] = [];

  for (const segment of projection.plain.segments) {
    if (segment.top !== currentTop) {
      if (parts.length !== 0) return parts.join(" ");

      currentTop = segment.top;
      parts = [];
    }

    parts.push(segment.text);
  }

  return parts.join(" ");
}
