/**
 * 审核请求的节点上下文：把统一上下文投影按块切成服务端认的节点列表。
 *
 * 不变量：把每一项的 `text` 用一个换行连接起来，必须与送审消息体的正文逐字相同。
 *
 * 服务端按同一判据行事（`Act\Ai\OutputContract::ranges()`）：拼不回正文的节点不认，
 * 因此建议定位、排版偏移一并与节点上下文失效。两侧各拼一遍无益，唯一稳妥的做法
 * 是消息体由节点列表连接而成 —— 本模块先切块、再按块拼出消息体，连接关系因此是
 * 构造出来的，避免两次独立计算之后出现差异。
 *
 * 外壳节点。消息体以「【全文】」开头；截断时末尾还有一句说明。两者都不是正文的块，
 * 但都占送审正文的字符位（服务端拿整条用户消息当送审正文扫描与定位），因此各给一个
 * 固定标识的节点：`__header` 与 `__note`。块间换行由连接补齐，节点文本里不带块尾换行。
 *
 * 截断。正文按码位截到上限；落在块中间时该块只留前缀。上限正好落在块边界时，下一块
 * 的前缀是空串 —— 仍保留一个 `text: ""` 节点，节点数量与块数量的对应关系因此不因
 * 截断位置而变。消息体由节点连接而成，多出的换行与说明之间保持一致。
 *
 * 只装有字的内容：有字的块各一段；空块不出现（块间换行只在两块都有字时才插入，空块会多出
 * 一个换行，拼不回正文）。行内装饰节点不产出字符，块文本因此只由文本节点的字组成，
 * 与投影同一口径。
 *
 * 块数或节点数超过服务端上限时整块不发：`included` 为假，调用方退回纯文本请求。
 * 发一半节点等于让服务端按错误的拼接结果判「拼不回」，与不发无区别，还会多占一段
 * 上下文配额。
 *
 * 字符单位：块文本、正文长度、偏移全部按码位，与 `AiTextContext` 同一口径。
 */

import { $getNodeByKey } from "lexical";

import type { AiTextContext } from "./ai-context";
import { codepointLength } from "./ai-context-map";

type ReviewNodeKind =
  | "paragraph" | "heading" | "code" | "html" | "math"
  | "quote" | "list" | "table" | "other";

type ReviewNode = { node_id: string; text: string; kind: ReviewNodeKind };

const DEFAULT_NODE_KIND: ReviewNodeKind = "paragraph";

/** 外壳节点：消息体的「【全文】」。 */
export const REVIEW_NODE_HEADER_ID = "__header";

/** 外壳节点：截断说明。 */
export const REVIEW_NODE_NOTE_ID = "__note";

/** 消息体开头的标记。与 `review.ts` 里拼消息体的写法同一份字面量。 */
export const REVIEW_HEADER_TEXT = "【全文】";

/** 一次请求最多带多少块。 */
export const REVIEW_CONTEXT_MAX_BLOCKS = 2000;

/** 截断说明。写完总字数与本次取的字数两个数。 */
export function reviewNodeNoteText(fullLength: number, limit: number): string {
  return `（正文共 ${fullLength} 字，此处只取前 ${limit} 字。）`;
}

/** 正文的一块。键是块节点 key，同时作为 `node_id`。 */
export type ReviewBlock = {
  key: string;
  text: string;
  kind: ReviewNodeKind;
};

/**
 * 块节点的类型到服务端节点种类。
 *
 * 只按块节点自身的类型判，不向上找：文本节点的最近块级祖先就是块本身。表格的行与
 * 单元格都归到 `table`，列表项归到 `list` —— 服务端只跳过 `code` / `html` / `math`
 * 三类，其余种类只影响服务端对「要不要扫空白」的判断，不必逐层细分。
 */
export function reviewNodeKindOfType(type: string): ReviewNodeKind {
  switch (type) {
    case "paragraph":
      return "paragraph";
    case "heading":
      return "heading";
    case "quote":
    case "rich-quote":
    case "alert-quote":
      return "quote";
    case "list":
    case "listitem":
      return "list";
    case "code":
    case "code-highlight":
      return "code";
    case "html":
      return "html";
    case "math":
      return "math";
    case "table":
    case "tablerow":
    case "tablecell":
      return "table";
    default:
      return type === "" ? DEFAULT_NODE_KIND : "other";
  }
}

/** 块节点 key 到种类。节点已不在树里时按 `other` 处理。 */
function blockKindOf(key: string): ReviewNodeKind {
  if (key === "") return DEFAULT_NODE_KIND;

  const node = $getNodeByKey(key);

  return node === null
    ? "other"
    : reviewNodeKindOfType(node.getType());
}

/**
 * 从统一上下文切出块，供节点上下文与消息体共用。
 *
 * 同块的非空文本节点按投影顺序连接；空文本节点不产出字符，跳过不影响拼接。空块整块
 * 丢掉：投影里块间换行只在两块都有字时才插入，留下空块会多一个换行，拼不回正文。
 *
 * 只能在编辑器上下文里调用（`editor.read()` 或 `editor.update()` 内），块种类要按
 * 块节点 key 回查节点。
 */
export function $readReviewBlocks(context: AiTextContext): ReviewBlock[] {
  const order: string[] = [];
  const texts = new Map<string, string>();

  for (const span of context.spans) {
    if (!texts.has(span.blockKey)) {
      order.push(span.blockKey);
      texts.set(span.blockKey, "");
    }

    texts.set(span.blockKey, `${texts.get(span.blockKey) ?? ""}${span.text}`);
  }

  const blocks: ReviewBlock[] = [];

  for (const key of order) {
    const text = texts.get(key) ?? "";

    if (text === "") continue;

    blocks.push({ key, text, kind: blockKindOf(key) });
  }

  return blocks;
}

/** 请求里的节点上下文以及拼出来的消息体。 */
export type ReviewContext = {
  /** 节点列表：外壳、块切片、截断说明。拼不回正文的空块不在其中。 */
  nodes: ReviewNode[];
  /** 由节点连接而成的消息体正文。 */
  content: string;
  /** 截断之前投影出的正文，块与块之间用一个换行连接。 */
  text: string;
  /** 送审正文的码位总长。 */
  fullLength: number;
  /** 送审正文在消息体里的起点（码位）。排版建议的偏移以消息体为原点。 */
  bodyStart: number;
  /** 送审正文在消息体里的长度（码位），截断时为上限。 */
  bodyLength: number;
  truncated: boolean;
  /** 块数，不含外壳节点。 */
  blockCount: number;
  /** 节点数是否在上限内。为假时调用方整块不发。 */
  included: boolean;
};

/**
 * 按块拼出节点上下文与消息体。
 *
 * 上限落在块边界时保留一个空节点（见文件头）；截断说明只在确实截断时出现。
 * 超过上限时仍然拼出结果，由调用方按 `included` 决定发不发 —— 拼装与是否发送分开，
 * 探针因此可以分别判两件事。
 */
export function reviewContextOf(
  blocks: readonly ReviewBlock[],
  limit: number,
): ReviewContext {
  const text = blocks.map((block) => block.text).join("\n");
  const fullLength = codepointLength(text);
  const truncated = fullLength > limit;

  const nodes: ReviewNode[] = [
    { node_id: REVIEW_NODE_HEADER_ID, text: REVIEW_HEADER_TEXT, kind: "other" },
  ];

  let remaining = limit;

  for (const block of blocks) {
    if (!truncated) {
      nodes.push({ node_id: block.key, text: block.text, kind: block.kind });

      continue;
    }

    if (remaining <= 0) {
      /* 上限正好落在块边界：下一块的前缀是空串，仍留一个节点。 */
      nodes.push({ node_id: block.key, text: "", kind: block.kind });

      break;
    }

    const length = codepointLength(block.text);

    if (length <= remaining) {
      nodes.push({ node_id: block.key, text: block.text, kind: block.kind });
      remaining -= length;

      continue;
    }

    const piece = Array.from(block.text).slice(0, remaining).join("");

    nodes.push({ node_id: block.key, text: piece, kind: block.kind });

    break;
  }

  if (truncated) {
    nodes.push({
      node_id: REVIEW_NODE_NOTE_ID,
      text: reviewNodeNoteText(fullLength, limit),
      kind: "other",
    });
  }

  const bodyStart = codepointLength(`${REVIEW_HEADER_TEXT}\n`);
  const included =
    blocks.length <= REVIEW_CONTEXT_MAX_BLOCKS &&
    nodes.length <= REVIEW_CONTEXT_MAX_BLOCKS;

  return {
    nodes,
    content: nodes.map((node) => node.text).join("\n"),
    text,
    fullLength,
    bodyStart,
    /* 送审正文在消息体里的长度：截断之后恰为上限，否则是全部投影。 */
    bodyLength: truncated ? limit : fullLength,
    truncated,
    blockCount: blocks.length,
    included,
  };
}

/** 节点在消息体里的码位区间。与 `OutputContract::ranges()` 同一份算法。 */
export type ReviewNodeRange = {
  nodeId: string;
  start: number;
  end: number;
};

/**
 * 节点列表在消息体里的绝对区间。
 *
 * 第 i 项从上一项终点加一个换行之后开始；空节点占零宽，索引仍按换行推进。
 */
export function reviewNodeRanges(
  nodes: readonly ReviewNode[],
): ReviewNodeRange[] {
  const ranges: ReviewNodeRange[] = [];

  let offset = 0;

  for (const node of nodes) {
    const length = codepointLength(node.text);

    ranges.push({ nodeId: node.node_id, start: offset, end: offset + length });

    offset += length + 1;
  }

  return ranges;
}

/** 消息体里的一段码位区间落在哪个节点里。区间跨节点或落在换行上时为空。 */
export function reviewNodeRangeAt(
  ranges: readonly ReviewNodeRange[],
  start: number,
  end: number,
): ReviewNodeRange | null {
  for (const range of ranges) {
    if (start < range.start) continue;
    if (end > range.end) continue;

    return range;
  }

  return null;
}

/** 按码位切一段字符串。空区间与越界区间按夹紧处理。 */
export function reviewCodepointSlice(text: string, start: number, end: number): string {
  return Array.from(text).slice(Math.max(0, start), Math.max(0, end)).join("");
}
