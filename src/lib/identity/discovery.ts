import "server-only";

import { knownScopeIds } from "@/lib/identity/scopes";

/*
  OIDC 的发现文档（OpenID Connect Discovery 1.0 §3）。

  ══════════════════════════════════════════════════════════════════════════
  为什么它是**一个函数**，而不是那条路由里的一段字面量
  ══════════════════════════════════════════════════════════════════════════
  这份文档有两个读者：

  1. **接入方** —— 拉 `/.well-known/openid-configuration`，照着里面的地址拼请求。
  2. **站长** —— 后台「端点信息」那一页，把它摆出来供人抄。

  两个读者看到的东西**必须逐字一致**。原来的写法是那条路由里一个对象字面量，
  后台那页要显示的话只能再写一份 —— 而两份常量迟早会不一样：改了一处之后，
  **界面显示的和实际能用的就不一样了，并且没有任何东西会报错**。

  （这正是我在 `docs/identity-center/console-service-api.md` 里给 `getDiscoveryDocument()`
  写的那条警告。把它抽出来是唯一能兑现那个警告的做法。）

  ⚠️ **一条规矩：只声明已经实现的东西。**

  这条规矩在这份文档上兑现过两次：

  - ID Token 与 JWKS **做完之前**，这里**没有** `jwks_uri`、也没有
    `id_token_signing_alg_values_supported`。做完了才补上。
  - `response_types_supported` 至今只有 `code` —— implicit 与混合模式在 OAuth 2.1
    里已被移除，不是没做。

  理由值得留着：客户端会**照着声明去请求**。写上却做不到，它会去请求一个 404 的
  `jwks_uri`，然后在验签那一步失败，报一句与根因无关的错 —— 而少了那两行，
  它只会知道「这是个只支持 OAuth 2.0 那部分的服务」并且照常工作。
  **声明一个不存在的端点，比声明得少糟糕得多。**

  ── 缓存 ──────────────────────────────────────────────────────────────────
  它不是敏感数据，但**会变**（站长改了站点地址就变了）。路由那边取 5 分钟：
  足够挡住频繁的发现请求，又不至于让一次地址变更长时间对不上。
*/

export type DiscoveryDocument = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  jwksUri: string;
  scopesSupported: string[];
  responseTypesSupported: string[];
  idTokenSigningAlgValuesSupported: string[];
  grantTypesSupported: string[];
  codeChallengeMethodsSupported: string[];
  tokenEndpointAuthMethodsSupported: string[];
  subjectTypesSupported: string[];
  claimsSupported: string[];
};

/**
 * 组装发现文档。
 *
 * 入参是**已经解析好的 issuer**（`resolveIssuer()` 的返回）—— 这个函数不碰请求、
 * 不读设置，是个纯函数。这样后台那一页才能在没有真实 HTTP 请求的上下文里调用它。
 *
 * 线的名字用下划线、另给一份 camelCase 的类型：这是**刻意的** ——
 * 对外那一份必须是 RFC 要求的线格式，而内部读它的人不该去记 `code_challenge_methods_supported`
 * 这种名字。转换只在这一处发生，所以不会两边各记一半。
 */
export function buildDiscoveryDocument(issuer: string): DiscoveryDocument {
  return {
    issuer,
    authorizationEndpoint: `${issuer}/api/identity/oauth/authorize`,
    tokenEndpoint: `${issuer}/api/identity/oauth/token`,
    userinfoEndpoint: `${issuer}/api/identity/oauth/userinfo`,
    jwksUri: `${issuer}/.well-known/jwks.json`,
    scopesSupported: [...knownScopeIds()],
    // 只支持授权码。implicit 与混合模式在 OAuth 2.1 里已被移除。
    responseTypesSupported: ["code"],
    /*
      只有 EdDSA（Ed25519）。

      常见的是 RS256 —— 兼容性最好。这里选 EdDSA 是因为**Ed25519 的私钥就是
      一个 32 字节的种子**，于是它不需要一张存放 PEM 的密钥表 —— 密钥环里
      多一行「32 字节」就完了。完整的取舍写在 `lib/identity/oauth/jwt.ts` 的文件头。

      ⚠️ 接一个只认 RS256 的老库时，这里会是第一个要改的地方。
    */
    idTokenSigningAlgValuesSupported: ["EdDSA"],
    grantTypesSupported: ["authorization_code", "refresh_token"],
    // PKCE 是强制的（见 oauth/authorize.ts），而且只支持 S256。
    codeChallengeMethodsSupported: ["S256"],
    /*
      Basic 与表单两种客户端认证都支持。`none` 是给 public 客户端的 ——
      它们没有 secret，靠 PKCE。
    */
    tokenEndpointAuthMethodsSupported: [
      "client_secret_basic",
      "client_secret_post",
      "none",
    ],
    // 每个账号的 `sub` 在**这个 issuer 下**唯一，不跨 issuer 关联。
    subjectTypesSupported: ["public"],
    /*
      ID Token 与 userinfo 会给出的字段（按 scope 决定给不给）。

      `auth_time` **只在 ID Token 里** —— userinfo 回答的是「他是谁」，
      而「他什么时候完成认证的」是令牌自身的属性，属于签发那一刻的事。
    */
    claimsSupported: [
      "sub",
      "name",
      "preferred_username",
      "picture",
      "email",
      "auth_time",
    ],
  };
}

/** 线格式（RFC 里的下划线命名）。**只在这里转换一次。** */
export function toWireFormat(document: DiscoveryDocument): Record<string, unknown> {
  return {
    issuer: document.issuer,
    authorization_endpoint: document.authorizationEndpoint,
    token_endpoint: document.tokenEndpoint,
    userinfo_endpoint: document.userinfoEndpoint,
    jwks_uri: document.jwksUri,
    scopes_supported: document.scopesSupported,
    response_types_supported: document.responseTypesSupported,
    id_token_signing_alg_values_supported:
      document.idTokenSigningAlgValuesSupported,
    grant_types_supported: document.grantTypesSupported,
    code_challenge_methods_supported: document.codeChallengeMethodsSupported,
    token_endpoint_auth_methods_supported:
      document.tokenEndpointAuthMethodsSupported,
    subject_types_supported: document.subjectTypesSupported,
    claims_supported: document.claimsSupported,
  };
}
