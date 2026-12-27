import "server-only";

/*
  回调地址（`redirect_uri`）的校验。

  ══════════════════════════════════════════════════════════════════════════
  这是 OAuth 最经典的漏洞点，值得单独一个文件
  ══════════════════════════════════════════════════════════════════════════

  授权码会被送到 `redirect_uri` 指向的地址。如果攻击者能让这个地址指向他自己
  的服务器，他就能拿到别人的授权码、换到令牌 —— **完整的账号接管**。

  所以校验规则只有一条，而且没有例外：

      **逐字符精确比对，不规范化、不前缀匹配、不支持通配。**

  ── 为什么"规范化一下再比"是错的 ────────────────────────────────────────
  它每次都看起来更友好（大小写不敏感、忽略末尾斜杠、http/https 等价……），
  而每一条友好规则都是一次放宽的攻击面。这是被反复验证过的历史：
  `redirect_uri` 的解析差异（大小写、`@`、反斜杠、编码、多余的点）
  在攻击者手里全都能变成绕过。

  RFC 6749 §3.1.2.3 用的词就是 "simple string comparison"。这里照做。

  ── 白名单域是第二道闸，不是替代品 ──────────────────────────────────────
  站主要求每个应用登记三样：App ID、**白名单域**、回调地址。两者都要过：
  精确匹配管「这个地址登记过吗」，白名单域管「这个应用本来就只该出现在那些域上」。
  防御纵深 —— 万一有一天精确匹配那一段被改坏了，白名单域还在。
*/

export type RedirectVerdict = { ok: true } | { ok: false; description: string };

/** 允许出现在回调地址里的协议。 */
const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

function reject(description: string): RedirectVerdict {
  return { ok: false, description };
}

/**
 * 回调地址能不能用。
 *
 * @param redirectUri  请求里带来的那个
 * @param registered   该应用登记过的回调地址（精确匹配的候选集）
 * @param allowedOrigins 该应用登记的白名单域。**空数组表示不做这一道检查**
 *                       —— 见下面那条说明。
 */
export function checkRedirectUri(
  redirectUri: string,
  registered: readonly string[],
  allowedOrigins: readonly string[],
): RedirectVerdict {
  let parsed: URL;
  try {
    parsed = new URL(redirectUri);
  } catch {
    return reject("回调地址不是一个合法的绝对 URL。");
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return reject("回调地址的协议必须是 http 或 https。");
  }

  /*
    带 fragment 的回调地址一律拒绝（RFC 6749 §3.1.2）。
    它没有合法用途，而某些客户端实现会把 fragment 之后的内容丢掉、
    某些不会 —— 那种分歧正是能被利用的东西。
  */
  if (parsed.hash !== "") {
    return reject("回调地址不能带 # 片段。");
  }

  // ⚠️ 就是这一行。精确、逐字符、不规范化。
  if (!registered.includes(redirectUri)) {
    return reject("回调地址与该应用登记的不一致。");
  }

  /*
    白名单域：空数组时跳过。

    ── 为什么不强制必须填 ─────────────────────────────────────────────────
    因为"没填白名单域"不该等于"这个应用完全不能用"。那会把一个配置疏漏
    升级成一次故障，而它换来的安全性是边际的 —— 精确匹配那一道已经足够硬。

    ⚠️ 但这条豁免**不是给应用开后门**：它只是少了第二道闸，第一道仍在。
    真要收紧时（比如某个应用被怀疑），把 `allowedOrigins` 填上即可生效。
  */
  if (allowedOrigins.length > 0 && !allowedOrigins.includes(parsed.origin)) {
    return reject("回调地址不在该应用登记的白名单域内。");
  }

  return { ok: true };
}
