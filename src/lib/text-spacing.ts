const CJK_CHAR = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const LATIN_OR_DIGIT = /[A-Za-z0-9]/;

export function needsCjkLatinSpace(left: string, right: string): boolean {
  const last = left.slice(-1);
  const first = right.slice(0, 1);
  return (CJK_CHAR.test(last) && LATIN_OR_DIGIT.test(first)) ||
    (LATIN_OR_DIGIT.test(last) && CJK_CHAR.test(first));
}

function needsSpaceBetween(left: string, right: string): boolean {
  if (!left || !right) return false;
  const last = left[left.length - 1] ?? "";
  const first = right[0] ?? "";
  if (/\s/.test(last) || /\s/.test(first)) return false;

  return needsCjkLatinSpace(last, first) ||
    (LATIN_OR_DIGIT.test(last) && LATIN_OR_DIGIT.test(first));
}

/**
 * 拼接中文与英文/品牌名片段，自动在中英文边界及相邻英文词之间补单个空格，
 * 同时避免标点前出现多余空格或重复空格。
 */
export function joinWithSmartSpacing(...parts: Array<string | null | undefined>): string {
  let result = "";
  for (const raw of parts) {
    if (!raw) continue;
    const part = raw.trim();
    if (!part) continue;
    if (!result) {
      result = part;
      continue;
    }
    result += needsSpaceBetween(result, part) ? ` ${part}` : part;
  }
  return result.replace(/[ \t]{2,}/g, " ");
}
