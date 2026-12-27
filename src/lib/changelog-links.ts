import { safeExternalHref } from "@/lib/validation/comments";

/**
 * 更新日志行里 `[文字](地址)` 的识别。
 *
 * 服务端对 summary 与 changes 原样透传，不做转义，所以解析落在渲染层。
 *
 * 用扫描器而不是正则，也不是 Markdown 渲染器，理由有两条。
 *
 *   正则认不出配对的括号与方括号。地址里可以带括号，例如
 *   `https://x/wiki/(disambiguation)`；方括号里还可以再套一层 `[a](b)`。
 *   正则要匹配平衡结构，只能靠回溯，而回溯在长文本上既慢又会给出意外的切分。
 *
 *   Markdown 渲染器会把整行当标记语言解析，于是行内正常出现的 `*`、`_`、行首的
 *   `-` 或数字都会被改写，而服务端从未要求把整行当 Markdown 看。
 *
 * 扫描器只认 `[文字](地址)` 一种结构：方括号配对、紧跟着圆括号配对，两处都按嵌套
 * 计数，并跳过反斜杠转义。其余字符一律原样留作文本，因此不会把正常出现的方括号
 * 误判成链接。
 */

export type ChangelogSegment =
  | { kind: "text"; text: string }
  | { kind: "link"; label: string; href: string };

/** 从 openIndex 处的开括号出发，找配对的闭括号下标；找不到给 -1。 */
function matchingClose(text: string, openIndex: number, open: string, close: string): number {
  let depth = 0;

  for (let i = openIndex; i < text.length; i += 1) {
    const char = text[i];

    if (char === "\\") {
      // 跳过被转义的下一个字符，转义括号不参与配对。
      i += 1;
      continue;
    }

    if (char === open) {
      depth += 1;
    } else if (char === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }

  return -1;
}

/** 去掉反斜杠转义，还原地址里的真实字符。 */
function unescapeMarkdown(value: string): string {
  return value.replace(/\\([\\()[\]])/g, "$1");
}

/**
 * 方括号里的文字转成纯文本：内层若再出现 `[a](b)`，取 a，丢掉地址。
 *
 * 链接里不能再嵌一层链接（嵌套的 a 元素不合法），所以内层只保留可见文字。
 */
function plainLabel(raw: string): string {
  return linkifyChangelog(raw)
    .map((segment) => (segment.kind === "link" ? segment.label : segment.text))
    .join("");
}

export function linkifyChangelog(text: string): ChangelogSegment[] {
  const segments: ChangelogSegment[] = [];
  let plain = "";
  let i = 0;

  while (i < text.length) {
    const char = text[i];

    if (char === "\\") {
      plain += char;
      if (i + 1 < text.length) plain += text[i + 1];
      i += 2;
      continue;
    }

    if (char !== "[") {
      plain += char;
      i += 1;
      continue;
    }

    const closeBracket = matchingClose(text, i, "[", "]");

    if (closeBracket === -1 || text[closeBracket + 1] !== "(") {
      // 无紧跟的圆括号时，当普通方括号处理。
      plain += char;
      i += 1;
      continue;
    }

    const closeParen = matchingClose(text, closeBracket + 1, "(", ")");

    if (closeParen === -1) {
      plain += char;
      i += 1;
      continue;
    }

    const href = safeExternalHref(
      unescapeMarkdown(text.slice(closeBracket + 2, closeParen).trim()),
    );

    if (href === null) {
      /*
        地址不是 http(s)：整段按原样留作文本。一个悄悄失去链接的地址是可读的，
        而一个指向 javascript: 的可点链接是另一回事。判据复用评论与瞬息共用的
        `safeExternalHref`。
      */
      plain += text.slice(i, closeParen + 1);
      i = closeParen + 1;
      continue;
    }

    if (plain !== "") {
      segments.push({ kind: "text", text: plain });
      plain = "";
    }

    segments.push({ kind: "link", label: plainLabel(text.slice(i + 1, closeBracket)), href });
    i = closeParen + 1;
  }

  if (plain !== "") segments.push({ kind: "text", text: plain });

  return segments;
}
