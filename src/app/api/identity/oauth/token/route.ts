import { exchangeAuthorizationCode } from "@/lib/identity/codes";
import { findIdentityById } from "@/lib/identity/directory";
import { getDisclosableMembershipClaimsForUser } from "@/lib/modules/commerce-identity-seam";
import { claimsForScopes } from "@/lib/identity/profile-claims";
import { resolveIssuer } from "@/lib/identity/issuer";
import { idpOffResponse, isIdpLive } from "@/lib/identity/mode";
import { authenticateClient } from "@/lib/identity/oauth/client-auth";
import { signIdToken } from "@/lib/identity/oauth/jwt";
import {
  OAUTH_SUCCESS_HEADERS,
  oauthFail,
  toOAuthErrorResponse,
} from "@/lib/identity/oauth/errors";
import { consumeRateLimit, rateLimitBucket } from "@/lib/identity/rate-limits";
import {
  ROTATION_REASON,
  findToken,
  isTokenUsable,
  issueTokenPair,
  revokeToken,
  revokeTokensForClient,
} from "@/lib/identity/tokens";
import { ipBucketFromHeaders } from "@/lib/security/ip";
import { recordEvent } from "@/lib/services/security-events";

export const dynamic = "force-dynamic";

/*
  令牌端点（RFC 6749 §3.2）。

  ── 它是整个身份中心最该被盯着的一个入口 ──────────────────────────────────
  授权端点要用户在场才能推动，而这里**只需要一个 HTTP 请求**。凭据猜测、
  授权码重放、刷新令牌盗用，全都发生在这一个 URL 上。

  所以它有三道别的端点没有的防线：

    1. **限流**（按 client 与按 IP 两个维度分别计数 —— 见 `rate-limits.ts`）
    2. **一切失败都不区分原因**：不存在的授权码、别人的码、过期的码，
       对外都是同一句 `invalid_grant`。区分开就是一个探测接口
    3. **重放会触发撤销**：一个码被换第二次时，把该用户在该应用下的令牌全撤掉
       （RFC 6749 §4.1.2）。分不清哪一次是攻击者，所以整组作废

  ⚠️ 还没做的：**CORS**。public 客户端（SPA）是从浏览器直接 POST 这里的，
  将来要按该应用的 `allowed_origins` 动态回显 `Access-Control-Allow-Origin`。
  那需要先拿到 client 才知道允许哪个来源，所以它得排在校验之后 —— 不在这一轮。
*/

const LIMIT_PER_CLIENT = 60;
const LIMIT_PER_IP = 120;
const WINDOW_MS = 60_000;

/** 刷新令牌时不允许**扩大** scope，所以这里只降不升。 */
const OFFLINE_ACCESS = "offline_access";

function json(body: unknown): Response {
  return Response.json(body, { headers: OAUTH_SUCCESS_HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  // 身份中心没开（或本站是从站）时，这个端点**不存在**。见 `lib/identity/mode.ts`。
  if (!(await isIdpLive())) return idpOffResponse();

  /* ---- 解析表单 --------------------------------------------------------- */

  const form = new URLSearchParams(await request.text());

  const grantType = form.get("grant_type");
  if (!grantType) {
    return toOAuthErrorResponse(
      oauthFail("invalid_request", "缺少 grant_type。"),
    );
  }

  /* ---- 客户端认证 ------------------------------------------------------- */

  const auth = await authenticateClient(request, form);
  if (!auth.ok) {
    return toOAuthErrorResponse(oauthFail(auth.error, auth.description));
  }
  const { client } = auth;

  /* ---- 限流 ------------------------------------------------------------- */

  const ipBucket = ipBucketFromHeaders(
    request.headers.get("x-forwarded-for"),
    request.headers.get("x-real-ip"),
  );

  const verdicts = await Promise.all([
    consumeRateLimit({
      bucketKey: rateLimitBucket("oauth.token", "client", client.clientId),
      limit: LIMIT_PER_CLIENT,
      windowMs: WINDOW_MS,
    }),
    ipBucket
      ? consumeRateLimit({
          bucketKey: rateLimitBucket("oauth.token", "ip", ipBucket),
          limit: LIMIT_PER_IP,
          windowMs: WINDOW_MS,
        })
      : null,
  ]);

  if (verdicts.some((verdict) => verdict !== null && !verdict.allowed)) {
    void recordEvent({
      type: "rate.limited",
      ipBucket,
      feature: "identity.token",
      metadata: { clientId: client.clientId, grantType },
    });

    return toOAuthErrorResponse(
      oauthFail("temporarily_unavailable", "请求过于频繁，请稍后再试。"),
    );
  }

  /* ---- 按 grant_type 分支 ------------------------------------------------ */

  if (grantType === "authorization_code") {
    return handleAuthorizationCode(request, form, client);
  }

  if (grantType === "refresh_token") {
    return handleRefreshToken(form, client);
  }

  return toOAuthErrorResponse(
    oauthFail(
      "unsupported_grant_type",
      `不支持的 grant_type：${grantType}。`,
    ),
  );
}

/* -------------------------------------------------------------------------- */

async function handleAuthorizationCode(
  request: Request,
  form: URLSearchParams,
  client: {
    clientId: string;
    allowedScopes: string[];
    clientType: "confidential" | "public";
    authorizationSecurityMode: "enhanced" | "standard";
    clientSecretHash: string | null;
  },
): Promise<Response> {
  const code = form.get("code");
  const redirectUri = form.get("redirect_uri");
  const codeVerifier = form.get("code_verifier");

  if (!code || !redirectUri) {
    return toOAuthErrorResponse(
      oauthFail("invalid_request", "缺少 code 或 redirect_uri。"),
    );
  }

  const pkceRequired =
    client.clientType === "public" ||
    client.authorizationSecurityMode !== "standard";

  if (pkceRequired && !codeVerifier) {
    return toOAuthErrorResponse(
      oauthFail("invalid_request", "缺少 code_verifier。"),
    );
  }

  const exchanged = await exchangeAuthorizationCode({
    code,
    clientId: client.clientId,
    redirectUri,
    codeVerifier,
    clientPolicy: {
      clientType: client.clientType,
      authorizationSecurityMode: client.authorizationSecurityMode,
    },
    // authenticateClient 已在上方校验完 confidential 客户端的 client_secret
    clientAuthenticatedWithSecret:
      client.clientType === "confidential" && client.clientSecretHash !== null,
  });

  if (!exchanged.ok) {
    /*
      ⚠️ 重放的处理在这一层，不在 `exchangeAuthorizationCode` 里 ——
      撤销涉及令牌表，而那个函数只该管授权码自己的事。见 `codes.ts` 的注释。
    */
    if (exchanged.replayed) {
      const ipBucket = ipBucketFromHeaders(
        request.headers.get("x-forwarded-for"),
        request.headers.get("x-real-ip"),
      );

      void recordEvent({
        type: "identity.codeReplayed",
        ipBucket,
        feature: "identity.token",
        metadata: { clientId: client.clientId },
      });

      /*
        授权码被换过第二次 —— 其中一次是攻击者。分不清是哪一次，所以把这一组
        全作废。范围比 RFC 要求的略宽（它只要求撤销该码签发的那些），理由写在
        那条函数上：宁可让一个人重新登录，不要放着一个可能已被接管的会话。

        `userId` 由 `exchangeAuthorizationCode` 带出来 —— 它为了判重放本来
        就查过那一行，不必再查第二次。
      */
      if (exchanged.userId) {
        await revokeTokensForClient(
          exchanged.userId,
          client.clientId,
          "授权码被重复使用",
        );
      }
    }

    return toOAuthErrorResponse(
      oauthFail("invalid_grant", exchanged.description),
    );
  }

  const wantsOffline = exchanged.scopes.includes(OFFLINE_ACCESS);

  const pair = await issueTokenPair({
    clientId: client.clientId,
    userId: exchanged.userId,
    scopes: exchanged.scopes,
    includeRefresh: wantsOffline,
  });

  /*
    ID Token 的 `auth_time` 取**这次授权码签发时的 `auth_time`**，不是「现在」——
    那个值记的是用户实际完成认证的时刻（见 `identity_authorization_codes` 表）。
    应用要做「最近 N 分钟认证过才放行」这类判断时，靠的就是它与 `iat` 的差别。
  */
  const idToken = await issueIdToken({
    request,
    clientId: client.clientId,
    userId: exchanged.userId,
    scopes: exchanged.scopes,
    nonce: exchanged.nonce,
    authTime: exchanged.authTime,
    expiresAt: pair.accessExpiresAt,
  });

  void recordEvent({
    type: "identity.tokenIssued",
    userId: exchanged.userId,
    feature: "identity.token",
    metadata: { clientId: client.clientId, grantType: "authorization_code" },
  });

  return json({
    access_token: pair.accessToken,
    token_type: "Bearer",
    expires_in: Math.floor(
      (pair.accessExpiresAt.getTime() - Date.now()) / 1000,
    ),
    ...(pair.refreshToken ? { refresh_token: pair.refreshToken } : {}),
    ...(idToken !== null ? { id_token: idToken } : {}),
    scope: pair.scopes.join(" "),
  });
}

/* -------------------------------------------------------------------------- */

/**
 * 签 ID Token。**只有请求了 `openid` 才签** —— 那个 scope 的整个含义就是
 * 「给我一张能证明我是谁的凭证」，没要它却发一张，等于塞给接入方一个它没要、
 * 也不知道该不该信的东西。
 *
 * ⚠️ **`aud` 是本应用，`sub` 用 `sso_id`，`auth_time` 用授权那一刻的时间**：
 *
 *   - `aud` 写错（比如写成 issuer）会让**任何一个**应用都能拿别人签的 ID Token
 *     来冒充 —— 那正是「受众」这个字段存在的全部理由
 *   - `sub` 必须与 userinfo / introspect 给出的是同一个值，否则资源服务器
 *     没法把它们对到同一个人身上
 *   - `auth_time` 与 `iat` 是**两个**时间：刷新出来的令牌 iat 很新，而用户实际
 *     完成认证可能是一小时前。应用要求「最近十分钟内认证过」时看的是前者，
 *     写成一个值会让那道判断永远通过
 */
async function issueIdToken(input: {
  request: Request;
  clientId: string;
  userId: string;
  scopes: readonly string[];
  nonce: string | null;
  authTime: Date;
  expiresAt: Date;
}): Promise<string | null> {
  if (!input.scopes.includes("openid")) return null;

  const profile = await findIdentityById(input.userId);
  if (!profile) return null;

  const issuer = await resolveIssuer(input.request);

  return await signIdToken({
    iss: issuer,
    aud: input.clientId,
    exp: Math.floor(input.expiresAt.getTime() / 1000),
    iat: Math.floor(Date.now() / 1000),
    auth_time: Math.floor(input.authTime.getTime() / 1000),
    ...(input.nonce !== null ? { nonce: input.nonce } : {}),

    /*
      与 userinfo 逐字同一条规矩：字段跟着 scope 走，多给一个就是权限提升。

      而「哪个 scope 给哪些字段」两处共用同一个函数（claimsForScopes）——
      各写一遍会分叉，而分叉无任何报错。sub 也从该函数来，与 userinfo 逐字同值。
    */
    ...claimsForScopes(profile, input.scopes, {
      issuer,
      membershipTiers: input.scopes.includes("membership")
        ? await getDisclosableMembershipClaimsForUser(input.userId) : undefined,
    }),
  });
}

/* -------------------------------------------------------------------------- */

async function handleRefreshToken(
  form: URLSearchParams,
  client: { clientId: string },
): Promise<Response> {
  const raw = form.get("refresh_token");
  if (!raw) {
    return toOAuthErrorResponse(
      oauthFail("invalid_request", "缺少 refresh_token。"),
    );
  }

  const token = await findToken(raw);

  /*
    四道一起判，对外只有一句 `invalid_grant`：
      - 令牌存在吗
      - kind 是 refresh 吗（拿 access 来刷新是常见的实现错误）
      - 没过期、没被撤销吗
      - 是**这个**客户端签发的吗（否则 A 应用能拿 B 应用的令牌刷新）
  */
  if (
    !token ||
    !isTokenUsable(token, "refresh") ||
    token.clientId !== client.clientId
  ) {
    /*
      ⚠️ **刷新令牌重用检测。**

      这个分支里其实有四种情况，其中一种比另外三种严重得多：**令牌存在、属于这个
      应用，而且是被「刷新时轮换」撤掉的**。那说明有人拿着一份**已经被换掉的**
      refresh token 来用 —— 合法的使用方早就拿到新的了，旧的那份再出现，只能意味着
      它被复制走了。

      分不清哪一次是攻击者（两边都用过），所以**把整条链撤销**：该用户在该应用下的
      全部令牌一并作废，两边都必须重新走一遍授权。

      RFC 6819 §5.2.2.3 与 OAuth 2.1 草案都把这条列为「refresh token 轮换」的
      必要配套 —— **只轮换不检测的话，攻击者可以一直用那份偷来的旧令牌，而主人
      毫无察觉**：轮换只是让旧令牌变得「该被丢掉」，它并不阻止它继续被使用。

      对外仍然只回同一句 `invalid_grant`：这个判断**只改变我们做什么，
      不改变我们说什么**。
    */
    if (token && token.revokedReason === ROTATION_REASON) {
      const revokedCount = await revokeTokensForClient(
        token.userId,
        token.clientId,
        "刷新令牌被重复使用",
      );

      void recordEvent({
        type: "identity.refreshTokenReused",
        userId: token.userId,
        feature: "identity.token",
        metadata: { clientId: token.clientId, revokedCount },
      });
    }

    return toOAuthErrorResponse(
      oauthFail("invalid_grant", "refresh_token 无效或已失效。"),
    );
  }

  /*
    **刷新即轮换**：旧的立刻作废，换一对新的出来。
    不轮换的话，一个被盗走的 refresh token 可以用到天荒地老 —— 而用户
    永远看不到任何迹象。轮换之后，攻击者用过一次，真正的主人下次刷新就会失败，
    那是一个能被察觉的信号。

    ⚠️ 这里用的原因常量与上面那段重用检测**必须是同一个** —— 见 `tokens.ts` 上
    那句说明：抄成两段字符串的话，改一处另一处就静默失配，而失效的表现是
    「重用检测永远不触发」。
  */
  await revokeToken(token.tokenHash, ROTATION_REASON);

  const pair = await issueTokenPair({
    clientId: token.clientId,
    userId: token.userId,
    scopes: token.scopes,
    parentId: token.id,
    includeRefresh: true,
  });

  void recordEvent({
    type: "identity.tokenIssued",
    userId: token.userId,
    feature: "identity.token",
    metadata: { clientId: token.clientId, grantType: "refresh_token" },
  });

  return json({
    access_token: pair.accessToken,
    token_type: "Bearer",
    expires_in: Math.floor(
      (pair.accessExpiresAt.getTime() - Date.now()) / 1000,
    ),
    ...(pair.refreshToken ? { refresh_token: pair.refreshToken } : {}),
    scope: pair.scopes.join(" "),
  });
}

