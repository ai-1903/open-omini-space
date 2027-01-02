/**
 * 字数统计纯函数层。
 *
 * 接受纯文本或 Lexical JSON（对象或 JSON 字符串），返回可直接展示的统计项。
 * 不依赖 Lexical 运行时，客户端与服务端通用；输入按不可信数据处理，解析失败
 * 或结构异常时按空文本统计，不抛异常。
 */

export type WordCountStats = {
  /** 总词数：中日韩字符 + 拉丁词 + 数字组。 */
  totalWords: number;
  /** 中日韩字符数（汉字、假名、谚文），逐字计词。 */
  cjkChars: number;
  /** 拉丁/西里尔等字母词数量，按连续字母切分。 */
  latinWords: number;
  /** 连续数字组数量（如 `2026`、`3.14` 中的整数段各算一组）。 */
  numberGroups: number;
  /** 标点符号个数（中英文标点）。 */
  punctuationCount: number;
  /** 不计空白的字符数（按码点计）。 */
  charsNoSpaces: number;
  /** 含空白的字符数（按码点计）。 */
  charsWithSpaces: number;
  /** UTF-8 编码后的字节数。 */
  utf8Bytes: number;
  /** 非空段落/行数。 */
  paragraphs: number;
  /** 预计阅读分钟数（按每分钟 300 词/字向上取进位，空文本为 0）。 */
  readingMinutes: number;
};

/** 每分钟阅读量：中日韩字符与拉丁词统一按 300 计。 */
const WORDS_PER_MINUTE = 300;

const MAX_WALK_DEPTH = 200;
const MAX_WALK_NODES = 200_000;

/** 自定义节点上不参与正文统计的字段（与正文提取口径一致）。 */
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

/** 自身字段不贡献正文的容器节点（内容全在 children 上）。 */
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

/** 块级节点：结束后插入换行，用于统计段落。 */
const BLOCK_TYPES: ReadonlySet<string> = new Set([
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
  "columns",
  "column",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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

  if (type === "linebreak") {
    state.pieces.push("\n");
    return;
  }

  if (type === "tab") {
    state.pieces.push(" ");
    return;
  }

  if (children !== null) {
    if (!CHILDREN_ONLY_TYPES.has(type)) {
      const fields: string[] = [];
      harvestFields(node, fields, 0, new WeakSet<object>());
      if (fields.length > 0) state.pieces.push(` ${fields.join(" ")} `);
    }

    if (!CHILDREN_ONLY_TYPES.has(type)) state.pieces.push(" ");
    for (const child of children) walkNode(child, state, depth + 1);
    if (!CHILDREN_ONLY_TYPES.has(type)) state.pieces.push(" ");
    if (BLOCK_TYPES.has(type)) state.pieces.push("\n");
    return;
  }

  const fields: string[] = [];
  harvestFields(node, fields, 0, new WeakSet<object>());
  if (fields.length > 0) state.pieces.push(` ${fields.join(" ")} `);
}

function lexicalToPlainText(content: unknown): string {
  if (!isRecord(content)) return "";

  const root = isRecord(content.root) ? content.root : content;
  const state: WalkState = {
    pieces: [],
    nodes: 0,
    seen: new WeakSet<object>(),
  };

  walkNode(root, state, 0);

  return state.pieces
    .join("")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .join("\n")
    .trim();
}

/** 把字符串输入识别为 Lexical JSON 或纯文本。 */
function inputToPlainText(input: string | unknown): string {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (isRecord(parsed) && isRecord(parsed.root)) {
          return lexicalToPlainText(parsed);
        }
      } catch {
        // 不是 JSON，按纯文本处理。
      }
    }
    return input;
  }

  return lexicalToPlainText(input);
}

function isWhitespace(codePoint: number): boolean {
  if (codePoint === 0x20 || codePoint === 0x09 || codePoint === 0x0a) return true;
  if (codePoint >= 0x0b && codePoint <= 0x0d) return true;
  if (codePoint === 0xa0 || codePoint === 0x1680) return true;
  if (codePoint >= 0x2000 && codePoint <= 0x200a) return true;
  if (codePoint === 0x2028 || codePoint === 0x2029) return true;
  if (codePoint === 0x202f || codePoint === 0x205f || codePoint === 0x3000) return true;
  if (codePoint === 0xfeff) return true;
  return false;
}

function isCjk(codePoint: number): boolean {
  if (codePoint >= 0x4e00 && codePoint <= 0x9fff) return true;
  if (codePoint >= 0x3400 && codePoint <= 0x4dbf) return true;
  if (codePoint >= 0xf900 && codePoint <= 0xfaff) return true;
  if (codePoint >= 0x3040 && codePoint <= 0x30ff) return true;
  if (codePoint >= 0x31f0 && codePoint <= 0x31ff) return true;
  if (codePoint >= 0xac00 && codePoint <= 0xd7af) return true;
  if (codePoint >= 0x1100 && codePoint <= 0x11ff) return true;
  if (codePoint >= 0x20000 && codePoint <= 0x2ebef) return true;
  if (codePoint >= 0x2f800 && codePoint <= 0x2fa1f) return true;
  return false;
}

function isLatinLetter(codePoint: number): boolean {
  if (codePoint >= 0x41 && codePoint <= 0x5a) return true;
  if (codePoint >= 0x61 && codePoint <= 0x7a) return true;
  if (codePoint >= 0x00c0 && codePoint <= 0x024f) return true;
  if (codePoint >= 0x0370 && codePoint <= 0x04ff) return true;
  if (codePoint >= 0x1e00 && codePoint <= 0x1eff) return true;
  return false;
}

function isAsciiDigit(codePoint: number): boolean {
  return codePoint >= 0x30 && codePoint <= 0x39;
}

function isPunctuation(codePoint: number): boolean {
  if (codePoint >= 0x21 && codePoint <= 0x2f) return true;
  if (codePoint >= 0x3a && codePoint <= 0x40) return true;
  if (codePoint >= 0x5b && codePoint <= 0x60) return true;
  if (codePoint >= 0x7b && codePoint <= 0x7e) return true;
  if (codePoint >= 0x2010 && codePoint <= 0x2027) return true;
  if (codePoint >= 0x2030 && codePoint <= 0x205e) return true;
  if (codePoint >= 0x3001 && codePoint <= 0x303f) return true;
  if (codePoint >= 0xfe10 && codePoint <= 0xfe1f) return true;
  if (codePoint >= 0xfe30 && codePoint <= 0xfe4f) return true;
  if (codePoint >= 0xff01 && codePoint <= 0xff0f) return true;
  if (codePoint >= 0xff1a && codePoint <= 0xff20) return true;
  if (codePoint >= 0xff3b && codePoint <= 0xff40) return true;
  if (codePoint >= 0xff5b && codePoint <= 0xff65) return true;
  return false;
}

const textEncoder = new TextEncoder();

/**
 * 计算文本或 Lexical JSON 的字数统计。
 *
 * 统计口径：中日韩字符逐字计词；连续拉丁字母为一个词；连续 ASCII 数字为一组；
 * 标点单独计数；总词数 = 中日韩字符 + 拉丁词 + 数字组。空白不计入字符数，但计入
 * `charsWithSpaces` 与 `utf8Bytes`。非法或空输入返回全零统计。
 */
export function computeWordCountStats(input: string | unknown): WordCountStats {
  const text = inputToPlainText(input);

  let cjkChars = 0;
  let latinWords = 0;
  let numberGroups = 0;
  let punctuationCount = 0;
  let charsNoSpaces = 0;
  let charsWithSpaces = 0;

  let inLatinWord = false;
  let inNumberGroup = false;

  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    charsWithSpaces += 1;

    if (isWhitespace(codePoint)) {
      inLatinWord = false;
      inNumberGroup = false;
      continue;
    }

    charsNoSpaces += 1;

    if (isCjk(codePoint)) {
      cjkChars += 1;
      inLatinWord = false;
      inNumberGroup = false;
      continue;
    }

    if (isLatinLetter(codePoint)) {
      if (!inLatinWord) latinWords += 1;
      inLatinWord = true;
      inNumberGroup = false;
      continue;
    }

    if (isAsciiDigit(codePoint)) {
      if (!inNumberGroup) numberGroups += 1;
      inNumberGroup = true;
      inLatinWord = false;
      continue;
    }

    inLatinWord = false;
    inNumberGroup = false;

    if (isPunctuation(codePoint)) punctuationCount += 1;
  }

  const totalWords = cjkChars + latinWords + numberGroups;

  const paragraphs = text
    .replace(/\r\n?/g, "\n")
    .split(/\n+/)
    .filter((line) => line.trim() !== "").length;

  const readingMinutes =
    totalWords === 0 ? 0 : Math.max(1, Math.ceil(totalWords / WORDS_PER_MINUTE));

  return {
    totalWords,
    cjkChars,
    latinWords,
    numberGroups,
    punctuationCount,
    charsNoSpaces,
    charsWithSpaces,
    utf8Bytes: textEncoder.encode(text).length,
    paragraphs,
    readingMinutes,
  };
}
