import { excerptFrom } from "@/lib/excerpt";

/**
 * 从 Lexical JSON 提取前 200 字纯文本预览。
 *
 * 不经 Lexical 运行时：预览在列表、卡片、导入弹窗等客户端场景执行，直接遍历 JSON 树
 * 收集文本节点 `text`、块级分隔与自定义节点可读字段，避免引入全部编辑器节点注册表。
 *
 * 口径与 `lib/lexical/projection.ts` 的搜索口径对齐：地址、标识、编码与结构类
 * 字段不进入正文，其余字符串字段递归收集；元素节点遍历 `children`，自身字段只在
 * 自定义元素节点上补充收集（文本节点已由子节点贡献，不会重复）。
 */

/** 默认预览长度（按码点计，与 `lib/excerpt.ts` 一致）。 */
export const TEXT_PREVIEW_LIMIT = 200;

/** 自定义节点上不收进预览的字段：地址、标识、编码与纯结构性字段。 */
const SKIP_FIELDS: ReadonlySet<string> = new Set([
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
  "accent",
  "style",
  "format",
  "language",
  "fontSize",
  "textFormat",
  "textStyle",
  "direction",
  "indent",
  "mode",
  "marker",
  "trigger",
  "namespace",
  "pollId",
  "sender",
  "snapshot",
  "props",
  "contentState",
  "source",
  "passcode",
  "password",
  "secret",
  "cardId",
]);

/** 自身字段不贡献预览文字的结构性节点（内容全在 children 上）。 */
const CHILDREN_ONLY_TYPES: ReadonlySet<string> = new Set([
  "root",
  "paragraph",
  "heading",
  "quote",
  "rich-quote",
  "list",
  "listitem",
  "list-item",
  "code",
  "code-block",
  "table",
  "tablerow",
  "table-row",
  "tablecell",
  "table-cell",
  "tablecolumn",
  "table-column",
  "link",
  "autolink",
]);

const MAX_WALK_DEPTH = 200;
const MAX_WALK_NODES = 200_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 递归收集节点自身字段里的可读字符串（跳过地址、标识等字段与子节点）。 */
function harvestFields(
  value: unknown,
  out: string[],
  depth: number,
  seen: WeakSet<object>,
): void {
  if (depth > MAX_WALK_DEPTH) return;

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed !== "") out.push(trimmed);
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) harvestFields(item, out, depth + 1, seen);
    return;
  }

  if (!isRecord(value) || seen.has(value)) return;
  seen.add(value);

  for (const [key, entry] of Object.entries(value)) {
    if (SKIP_FIELDS.has(key)) continue;
    if (key === "children") continue;
    harvestFields(entry, out, depth + 1, seen);
  }
}

type WalkState = {
  pieces: string[];
  nodes: number;
  seen: WeakSet<object>;
};

function walkNode(node: unknown, state: WalkState, depth: number): void {
  if (depth > MAX_WALK_DEPTH) return;
  if (state.nodes > MAX_WALK_NODES) return;

  if (Array.isArray(node)) {
    for (const item of node) walkNode(item, state, depth + 1);
    return;
  }

  if (!isRecord(node) || state.seen.has(node)) return;
  state.seen.add(node);
  state.nodes += 1;

  const type = typeof node.type === "string" ? node.type : "";
  const children = Array.isArray(node.children) ? node.children : null;

  if (type === "text") {
    if (typeof node.text === "string") state.pieces.push(node.text);
    return;
  }

  if (type === "linebreak" || type === "tab") {
    state.pieces.push(" ");
    return;
  }

  if (children !== null) {
    /*
      自定义元素节点（details、banner、网格容器等）可能带有自身可读字段；结构性
      节点的自身字段全是结构信息，跳过以免将内部键名计入正文。
    */
    if (!CHILDREN_ONLY_TYPES.has(type)) {
      const fields: string[] = [];
      harvestFields(node, fields, 0, new WeakSet<object>());
      if (fields.length > 0) state.pieces.push(` ${fields.join(" ")} `);
    }

    state.pieces.push(" ");
    for (const child of children) walkNode(child, state, depth + 1);
    state.pieces.push(" ");
    return;
  }

  /*
    叶节点（装饰节点或未知自定义节点）：内容在自身字段里，按搜索口径递归收。
    地址、编码等字段已在 `harvestFields` 中排除。
  */
  const fields: string[] = [];
  harvestFields(node, fields, 0, new WeakSet<object>());
  if (fields.length > 0) state.pieces.push(` ${fields.join(" ")} `);
}

/**
 * 从 Lexical JSON（对象或 JSON 字符串）提取纯文本预览。
 *
 * - 标题、段落、列表项按文档顺序拼接并压平为一行；
 * - 自定义/装饰节点从自身可读字段（如 `title`、`caption`、`altText`、`equation`）
 *   收集文字，忽略地址、标识与编码字段；
 * - 解析失败或内容为空返回空串，不抛异常；
 * - 超长时按码点截断，并在末尾补省略号（省略号不计入 `limit`，与 `truncateText`
 *   同一口径）。
 */
export function extractTextPreview(
  input: unknown,
  limit: number = TEXT_PREVIEW_LIMIT,
): string {
  let content: unknown = input;

  if (typeof input === "string") {
    try {
      content = JSON.parse(input) as unknown;
    } catch {
      return "";
    }
  }

  if (!isRecord(content)) return "";

  const root = isRecord(content.root) ? content.root : content;
  const state: WalkState = {
    pieces: [],
    nodes: 0,
    seen: new WeakSet<object>(),
  };

  walkNode(root, state, 0);

  const plain = state.pieces.join("").replace(/\s+/g, " ").trim();
  if (plain === "") return "";

  return excerptFrom(plain, limit) ?? "";
}
