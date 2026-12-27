import "server-only";

/*
  OAuth 的错误形状。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 不要复用项目里的 `ActionResult` / `ActionErrorCode`
  ══════════════════════════════════════════════════════════════════════════
  那套是**表单与 Server Action 层**的：错误码是 `VALIDATION` / `NOT_FOUND`
  这类内部词汇，响应体是 `{ ok, message, fieldErrors }`。而 OAuth 对外的
  错误形状由 RFC 6749 §5.2 规定死：

      { "error": "invalid_grant", "error_description": "…" }

  接入方（以及它们的现成库）是按这个形状解析的。把内部形状直接发出去，
  表现是「库报了一句看不懂的错」—— 而问题的根源在我们这边。

  内部逻辑**可以**继续用 `ActionResult`，但对外必须经过这一层映射。

  ══════════════════════════════════════════════════════════════════════════
  为什么这一层用返回值而不是抛异常
  ══════════════════════════════════════════════════════════════════════════
  与项目既有哲学一致：**预期失败返回值，异常留给真正意外**。
  一个 `redirect_uri` 不匹配是**完全预期**的事 —— 它每天都会发生（配置写错、
  攻击者在试探），不该用异常表达。
*/

/**
 * 允许对外返回的错误码。
 *
 * 前六个来自 RFC 6749 §5.2，`invalid_token` / `insufficient_scope` 来自
 * RFC 6750（Bearer 令牌的用法），`server_error` 是 OAuth 2.1 草案里补的。
 */
export const OAUTH_ERROR_CODES = [
  "invalid_request",
  "invalid_client",
  "invalid_grant",
  "unauthorized_client",
  "unsupported_grant_type",
  "invalid_scope",
  "invalid_token",
  "insufficient_scope",
  "server_error",
  /**
   * 临时不可用。**限流用它** —— 比 `invalid_request` 诚实：请求本身没有问题，
   * 是「现在不行，过一会儿再来」。接入方看到它会退避重试；看到
   * `invalid_request` 则会去查自己的代码，查不出任何东西。
   */
  "temporarily_unavailable",
  /**
   * 用户在同意页点了拒绝。**只在授权端点用**，而且是走重定向回去的
   * （那种响应不带 HTTP 状态码 —— 用户看到的是客户端自己的页面）。
   */
  "access_denied",
] as const;

export type OAuthErrorCode = (typeof OAUTH_ERROR_CODES)[number];

export type OAuthFailure = {
  ok: false;
  error: OAuthErrorCode;
  /** 给人看的说明。⚠️ **不要往里塞敏感信息** —— 它是对外响应的一部分。 */
  description: string;
};

export type OAuthSuccess<T> = { ok: true; data: T };

export type OAuthResult<T> = OAuthSuccess<T> | OAuthFailure;

export function oauthFail(
  error: OAuthErrorCode,
  description: string,
): OAuthFailure {
  return { ok: false, error, description };
}

/**
 * 错误码到 HTTP 状态码的映射。
 *
 * 不用 switch 加 default：default 归 400 会让新加的码静默落进 400（坏请求），而语义可能是
 * 401 或 503，接入方会据此做错补救动作（该换令牌的去重试，该退避的去查代码）。写成
 * Record<OAuthErrorCode, number> 之后，往 OAUTH_ERROR_CODES 加成员而忘了在映射里配状态码，
 * typecheck 直接红：分叉在编译期被挡住，不必等运行期有人踩到。取值从上面的数组生成，
 * 不手抄清单。
 *
 * access_denied 记 400：只在授权端点用，且走重定向回去，正常路径取不到状态码。
 */
const OAUTH_STATUS: Record<OAuthErrorCode, number> = {
  invalid_request: 400,
  invalid_client: 401,
  invalid_grant: 400,
  unauthorized_client: 400,
  unsupported_grant_type: 400,
  invalid_scope: 400,
  invalid_token: 401,
  insufficient_scope: 403,
  server_error: 500,
  temporarily_unavailable: 503,
  access_denied: 400,
};

export function oauthStatusFor(code: OAuthErrorCode): number {
  return OAUTH_STATUS[code];
}

/**
 * 转成对外响应。
 *
 * `cache-control: no-store` 是不可省的 —— RFC 6749 §5.1/§5.2 要求令牌与错误
 * 响应都不许被缓存。少了它，中间的反向代理可能把一个「令牌已失效」的错误
 * 缓存下来，然后反复发给所有人。项目里的对外路由都显式写 cache-control，
 * 这里跟着做，而且理由更硬。
 */
export function toOAuthErrorResponse(failure: OAuthFailure): Response {
  return Response.json(
    { error: failure.error, error_description: failure.description },
    {
      status: oauthStatusFor(failure.error),
      headers: {
        "cache-control": "no-store",
        pragma: "no-cache",
      },
    },
  );
}

/** 成功响应的统一头部。理由同上面那条 `no-store`。 */
export const OAUTH_SUCCESS_HEADERS = {
  "cache-control": "no-store",
  pragma: "no-cache",
} as const;
