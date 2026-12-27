/**
 * 从随笔正文里取第一张可用图片作为列表「最新」的封面。
 *
 * 契约里不含单独的 cover 列，也不为此改动数据库：封面优先取正文里作者已经写下的
 * 第一张图；无图或地址不合法时列表走无封面抽屉态。
 */

const URL_BASE = "https://site.invalid";
const MAX_IMAGE_URL_LENGTH = 2048;
const MAX_LEXICAL_DEPTH = 32;
const MAX_LEXICAL_NODES = 2000;

/**
 * 按用途校验图片地址：只接受合法 http(s) 外链与同源站内根路径。
 * 拒绝控制字符、反斜杠、协议相对地址以及其他协议。
 */
function safeImageUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const raw = value.trim();
  if (
    raw === "" ||
    raw.length > MAX_IMAGE_URL_LENGTH ||
    /[\u0000-\u001F\u007F]/.test(raw) ||
    raw.includes("\\") ||
    /\s/.test(raw)
  ) {
    return null;
  }

  try {
    if (raw.startsWith("/")) {
      if (raw.startsWith("//")) return null;
      const parsed = new URL(raw, URL_BASE);
      if (parsed.origin !== URL_BASE) return null;
      if (!parsed.pathname.startsWith("/")) return null;
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }

    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.hostname === "") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function firstMarkdownImage(content: string): string | null {
  // 代码块与行内代码中的图片语法只是示例，不参与封面选择。
  const source = content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`\n]*`/g, " ");

  const image = /!\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;

  for (const match of source.matchAll(image)) {
    const url = safeImageUrl(match[1]);
    if (url !== null) return url;
  }

  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstLexicalImage(content: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || !isRecord(parsed.root)) return null;
  const rootChildren = parsed.root.children;
  if (!Array.isArray(rootChildren)) return null;

  let visited = 0;
  let found: string | null = null;

  // 只沿正文节点的 children 向下，并检查 image / gallery 两类节点字段。
  const visit = (node: unknown, depth: number): void => {
    if (
      found !== null ||
      visited >= MAX_LEXICAL_NODES ||
      depth > MAX_LEXICAL_DEPTH ||
      !isRecord(node)
    ) {
      return;
    }

    visited += 1;

    if (node.type === "image") {
      const url = safeImageUrl(node.src);
      if (url !== null) {
        found = url;
        return;
      }
    }

    if (node.type === "gallery") {
      const images = Array.isArray(node.images)
        ? node.images
        : Array.isArray(node.__images)
          ? node.__images
          : [];
      for (const image of images) {
        if (isRecord(image)) {
          const url = safeImageUrl(image.url);
          if (url !== null) {
            found = url;
            return;
          }
        }
      }
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (visited >= MAX_LEXICAL_NODES) break;
        visit(child, depth + 1);
      }
    }
  };

  for (const child of rootChildren) {
    if (visited >= MAX_LEXICAL_NODES) break;
    visit(child, 0);
  }

  return found;
}

export function essayCoverFromContent(
  content: string,
  format: "markdown" | "lexical",
): string | null {
  return format === "lexical"
    ? firstLexicalImage(content)
    : firstMarkdownImage(content);
}
