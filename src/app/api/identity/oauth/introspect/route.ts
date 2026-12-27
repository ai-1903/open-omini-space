import { findIdentityById } from "@/lib/identity/directory";
import { idpOffResponse, isIdpLive } from "@/lib/identity/mode";
import { authenticateClient } from "@/lib/identity/oauth/client-auth";
import {
  OAUTH_SUCCESS_HEADERS,
  oauthFail,
  toOAuthErrorResponse,
} from "@/lib/identity/oauth/errors";
import { findToken, isTokenUsable } from "@/lib/identity/tokens";

export const dynamic = "force-dynamic";

/*
  令牌内省（RFC 7662）。

  ── 它回答一个问题：「这张令牌现在还有效吗，它代表谁」────────────────────
  给资源服务器用的。部署形态上，接入方的后端拿着一张 access token 来问我们，
  然后决定放不放行 —— 而不是自己解析（它没有密钥，也不该有）。

  ── 两条安全规矩 ────────────────────────────────────────────────────────

  1. **必须客户端认证。** 没有它，这就成了一个公开的「这张令牌有效吗」查询接口
     —— 攻击者可以拿它来试探自己猜到的令牌。（RFC 7662 §2.1 要求认证。）

  2. **不能回答「别人的令牌」。** 一个应用问到的令牌必须是**它自己的**。
     少了这条，任何一个登记过的应用都能拿别人的 access token 串来问
     「这是谁、他能干什么」—— 那是把整个令牌体系变成了可查询的目录。

     ⚠️ 而「不是你的令牌」和「这个令牌不存在」**必须给同一个答案**（`active: false`）：
     区分开就等于承认「这张令牌确实存在，只是不属于你」。
*/

/** RFC 7662 规定：不认识的令牌一律回 `{ "active": false }`，而不是错误。 */
function inactive(): Response {
  return Response.json({ active: false }, { headers: OAUTH_SUCCESS_HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  // 身份中心没开（或本站是从站）时，这个端点**不存在**。见 `lib/identity/mode.ts`。
  if (!(await isIdpLive())) return idpOffResponse();

  const form = new URLSearchParams(await request.text());

  const auth = await authenticateClient(request, form);
  if (!auth.ok) {
    return toOAuthErrorResponse(oauthFail(auth.error, auth.description));
  }

  const raw = form.get("token");
  if (!raw) {
    return toOAuthErrorResponse(oauthFail("invalid_request", "缺少 token。"));
  }

  const token = await findToken(raw);

  /*
    四道合并成一句 `active: false`，而且**顺序上先判归属**：
    返回体里有 client_id，所以一个应用绝不该通过这个接口看到别家令牌的信息。
  */
  if (!token || token.clientId !== auth.client.clientId) {
    return inactive();
  }

  if (!isTokenUsable(token)) {
    return inactive();
  }

  const profile = await findIdentityById(token.userId);
  if (!profile) {
    return inactive();
  }

  return Response.json(
    {
      active: true,
      scope: token.scopes.join(" "),
      client_id: token.clientId,
      /*
        `sub` 用 `sso_id`，与 userinfo 端点保持一致 —— 两处给出不同的标识符，
        资源服务器就没法把它们对到同一个人身上。
      */
      sub: profile.ssoId,
      token_type: "Bearer",
      exp: Math.floor(token.expiresAt.getTime() / 1000),
      iat: Math.floor(token.createdAt.getTime() / 1000),
    },
    { headers: OAUTH_SUCCESS_HEADERS },
  );
}
