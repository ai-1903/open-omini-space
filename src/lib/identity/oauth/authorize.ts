import "server-only";

import type { IdentityClient } from "@/lib/db/schema";

import { findClientByClientId, isClientActive } from "../clients";
import { knownScopeIds } from "../scopes";
import type { OAuthErrorCode } from "./errors";
import { evaluateAuthorizationPkce } from "./pkce";
import { checkRedirectUri } from "./redirect";
import { disallowedScopes, hasDuplicateScopes, parseScope } from "./scope";

/*
  授权端点的判断。

  ══════════════════════════════════════════════════════════════════════════
  这个文件存在的唯一理由：**决定一个错误能不能重定向回去**
  ══════════════════════════════════════════════════════════════════════════

  RFC 6749 §4.1.2.1 把授权端点的错误分成两类，而这个区分是安全性的核心：

    - **能重定向的**：如果 `client_id` 与 `redirect_uri` 都验过了，就把错误
      拼在回调地址上送回去，用户看到的是客户端自己的错误页。

    - **不能重定向的**：`client_id` 不认识、或者 `redirect_uri` 不在白名单里 ——
      这时候**连往哪重定向都不知道**（那个地址是攻击者给的）。只能**在我们自己的
      页面上**显示错误。

  把第二类当成第一类处理，就是把本站变成一个开放重定向器：任何人都能构造一个
  链接，让我们的域名把用户弹到他指定的站点上去。而它看起来完全正常 ——
  页面上还会显示一句像模像样的「客户端无效」。

  ⚠️ **因此校验顺序是有讲究的**：`redirect_uri` 必须在**任何** redirect-error
  之前验完。下面每一步都标了它属于哪一类。
*/

export type AuthorizationRequest = {
  responseType: string | null;
  clientId: string | null;
  redirectUri: string | null;
  scope: string | null;
  state: string | null;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  nonce: string | null;
};

/**
 * 从查询串里读出授权请求。**不在这里做任何校验** —— 校验在 `decide`。
 *
 * 收 `URLSearchParams` 而不是 `URL`：同意页拿到的是 Next 解好的 searchParams，
 * 而 route handler 手里是 URL。让两边各转一次，比让其中一个多绕一步简单 ——
 * 而 route 那边本来就传的是 `url.searchParams`。
 */
export function readAuthorizationRequest(
  q: URLSearchParams,
): AuthorizationRequest {
  return {
    responseType: q.get("response_type"),
    clientId: q.get("client_id"),
    redirectUri: q.get("redirect_uri"),
    scope: q.get("scope"),
    state: q.get("state"),
    codeChallenge: q.get("code_challenge"),
    codeChallengeMethod: q.get("code_challenge_method"),
    nonce: q.get("nonce"),
  };
}

export type AuthorizationDecision =
  /** 全部通过，可以往下走（登录 → 同意 → 发码）。 */
  | {
      kind: "proceed";
      client: IdentityClient;
      redirectUri: string;
      scopes: string[];
      state: string | null;
      codeChallenge: string | null;
      codeChallengeMethod: string | null;
      nonce: string | null;
    }
  /** 错误，且**可以**拼在回调地址上送回去。 */
  | {
      kind: "redirect-error";
      redirectUri: string;
      error: OAuthErrorCode;
      description: string;
      state: string | null;
    }
  /**
   * 错误，且**不能**重定向 —— 在我们自己的页面上显示。
   *
   * ⚠️ `reason` 是一个**短 slug**，不是一个句子。理由见这个文件下面那段
   * 「两个方向，两种口径」—— 它是喂给 `IDENTITY_ERROR_REASONS` 的键，
   * `/identity/error` 查不到就一个字都不显示。
   */
  | { kind: "display-error"; error: OAuthErrorCode; reason: string };

const displayError = (
  error: OAuthErrorCode,
  reason: string,
): AuthorizationDecision => ({ kind: "display-error", error, reason });

/*
  ══════════════════════════════════════════════════════════════════════════
   ⚠️ 两个方向，**两种口径** —— 别把它们写成同一种
  ══════════════════════════════════════════════════════════════════════════

  这两种错误去的地方不一样，读者也不一样，所以 `description` 的写法必须不同：

  | 分支 | 去哪 | 谁读它 | 写成什么 |
  |---|---|---|---|
  | `display-error` | **我们自己的** `/identity/error` | 站点访客 | **短 slug**，查 `IDENTITY_ERROR_REASONS` |
  | `redirect-error` | **对方应用**登记的回调地址 | 接入方的开发与用户 | **ASCII 英文句子** |

  ── 为什么 display-error 是 slug ─────────────────────────────────────────
  `/identity/error` 只认自己那张表里的键，查不到就一个字都不显示。因为
  `error_description` 是一个**完全由请求方控制**的查询参数 —— 回显它，
  就等于任何人都能在我们的域名、我们的品牌壳里写一段钓鱼文案。
  完整论证见那一页的文件头。

  ── 为什么 redirect-error 是英文 ────────────────────────────────────────
  RFC 6749 §4.1.2.1 对 `error_description` 的定义是 human-readable **ASCII**
  text。站主 2026-09-13 看到地址栏里带中文正是问的这件事（那个百分号编码
  本身是合法的，但按规范这一格不该出现非 ASCII）。

  这一格的读者是**接入方的开发者**：他拿到的是自己应用的回调，看日志、
  看错误页的都是他。所以英文而不是中文 —— 那是这个协议层通用的语言。
  （本站**自己**的用户看不到这一格：`display-error` 那条走我们自己的页面。）
*/

/**
 * 判断这次授权请求。
 *
 * ⚠️ **顺序不可调换**，每一步的注释里写了理由。
 */
export async function decideAuthorization(
  request: AuthorizationRequest,
): Promise<AuthorizationDecision> {
  /* ---- 1. client_id：不知道是谁，就不知道往哪重定向 → display ---------- */

  if (!request.clientId) {
    return displayError("invalid_request", "missing_client_id");
  }

  const client = await findClientByClientId(request.clientId);

  if (!client) {
    // ⚠️ 这里**不能**回显请求里的 redirect_uri —— 那正是开放重定向。
    return displayError("invalid_client", "unknown_client");
  }

  if (!isClientActive(client)) {
    // 停用的应用同样是「不合法」，走同一条路。
    return displayError("invalid_client", "client_disabled");
  }

  /* ---- 2. redirect_uri：**必须在任何 redirect-error 之前** -------------- */

  if (!request.redirectUri) {
    return displayError("invalid_request", "missing_redirect_uri");
  }

  const redirectVerdict = checkRedirectUri(
    request.redirectUri,
    client.redirectUris,
    client.allowedOrigins,
  );

  if (!redirectVerdict.ok) {
    /*
      走到这里说明地址没通过白名单。**这一步之后才允许重定向** ——
      在此之前，那个地址是「用户给的」，不是「登记过的」。
    */
    /*
      ⚠️ **只传一个笼统的 slug，不把 `redirectVerdict.description` 带过去。**

      那句话里含有**请求方那个 redirect_uri 的细节**（少一段、协议不对……），
      而它正是用户可控的字符串 —— 而我们这一页的规矩是不渲染任何请求方
      控制的内容（见 `/identity/error` 的文件头）。

      完整原因留在后台的应用管理页：那才是该看它的地方，而且是给站长看的。
    */
    return displayError("invalid_request", "redirect_uri_rejected");
  }

  const redirectUri = request.redirectUri;
  const state = request.state;

  /*
    从这一行往下，重定向是安全的：地址已经逐字符匹配过该应用的登记值。
    所有错误都走 redirect-error，让用户回到发起授权的那个应用去。
  */
  const redirectError = (
    error: OAuthErrorCode,
    description: string,
  ): AuthorizationDecision => ({
    kind: "redirect-error",
    redirectUri,
    error,
    description,
    state,
  });

  /* ---- 3. response_type ------------------------------------------------- */

  if (request.responseType !== "code") {
    /*
      只支持授权码。implicit（`token`）与混合模式在 OAuth 2.1 里已被移除 ——
      令牌经浏览器片段传递，而那是能被脚本读到的地方。
    */
    return redirectError(
      "unsupported_grant_type",
      "Only response_type=code is supported.",
    );
  }

  /* 4. PKCE：按客户端类型与授权安全模式校验 */

  const pkceVerdict = evaluateAuthorizationPkce(
    {
      clientType: client.clientType,
      authorizationSecurityMode: client.authorizationSecurityMode,
    },
    request.codeChallenge,
    request.codeChallengeMethod,
  );

  if (!pkceVerdict.ok) {
    return redirectError("invalid_request", pkceVerdict.description);
  }

  /* ---- 5. scope --------------------------------------------------------- */

  const requestedScopes = parseScope(request.scope);

  if (hasDuplicateScopes(requestedScopes)) {
    return redirectError("invalid_scope", "Duplicate scopes in the request.");
  }

  /*
    两道检查，都要过，而且**原因不同**：
      - 本站支持这个 scope 吗（注册表）
      - 这个应用被允许要它吗（应用登记时的 allowed_scopes）

    只查后者的话，一个应用可以要一个本站根本不支持的东西，而它会**静默地
    什么都不做** —— 接入方以为自己拿到了，直到某个字段是 undefined。
  */
  const known = new Set(knownScopeIds());
  const unknown = requestedScopes.filter((scope) => !known.has(scope));
  if (unknown.length > 0) {
    return redirectError(
      "invalid_scope",
      `Unsupported scopes: ${unknown.join(", ")}.`,
    );
  }

  const disallowed = disallowedScopes(requestedScopes, client.allowedScopes);
  if (disallowed.length > 0) {
    return redirectError(
      "invalid_scope",
      `Scopes not registered for this client: ${disallowed.join(", ")}.`,
    );
  }

  /* ---- 通过 -------------------------------------------------------------- */

  return {
    kind: "proceed",
    client,
    redirectUri,
    scopes: requestedScopes,
    state,
    codeChallenge: pkceVerdict.codeChallenge,
    codeChallengeMethod: pkceVerdict.codeChallengeMethod,
    nonce: request.nonce,
  };
}
