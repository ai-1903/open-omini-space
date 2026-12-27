import "server-only";

/*
  OAuth 的 scope。

  ══════════════════════════════════════════════════════════════════════════
  scope 是**降权**用的，不是升权用的
  ══════════════════════════════════════════════════════════════════════════
  一个应用能要到什么，上限是它**登记时**被允许的那些（`allowed_scopes`）。
  请求里写着的 scope 只可能让这一次拿得更少，不可能更多。

  这条搞反了是致命的：如果一个应用能凭请求里的字符串给自己扩权，
  那么「登记了哪些 scope」这件事就完全不作数，同意页上给用户看的
  「它要什么权限」也成了摆设。

  ── 因此这一层的判据是「子集」而不是「相等」 ──────────────────────────────
  请求 `openid profile` 而登记的是 `openid profile email` —— 放行。
  请求 `openid admin` 而登记的是 `openid profile` —— 拒绝，而不是悄悄把
  `admin` 删掉。**静默降权比报错更坏**：接入方会以为自己拿到了 admin，
  直到某个请求神秘地失败。
*/

/** RFC 6749 §3.3 规定 scope 用空格分隔，且不能有重复。 */
export function parseScope(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw.split(" ").filter((part) => part.length > 0);
}

/** 规范化成写回响应的形状（`scope` 字段是一个空格分隔的字符串）。 */
export function formatScope(scopes: readonly string[]): string {
  return scopes.join(" ");
}

/**
 * 请求的 scope 里，有哪些是**该应用没被允许**的。
 *
 * 返回空数组表示全部合法。「哪些不合法」而不是「合不合法」—— 因为拒绝时
 * 把违规的那几个名字说出来，是接入方唯一能自我修复的信息。
 */
export function disallowedScopes(
  requested: readonly string[],
  allowed: readonly string[],
): string[] {
  const allowedSet = new Set(allowed);
  return requested.filter((scope) => !allowedSet.has(scope));
}

/** 请求里有没有重复的 scope。RFC 6749 要求它们互不相同。 */
export function hasDuplicateScopes(requested: readonly string[]): boolean {
  return new Set(requested).size !== requested.length;
}
