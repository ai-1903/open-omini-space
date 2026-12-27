import { idpOffResponse, isIdpLive } from "@/lib/identity/mode";
import { authenticateClient } from "@/lib/identity/oauth/client-auth";
import {
  OAUTH_SUCCESS_HEADERS,
  oauthFail,
  toOAuthErrorResponse,
} from "@/lib/identity/oauth/errors";
import { findToken, revokeToken } from "@/lib/identity/tokens";
import { recordEvent } from "@/lib/services/security-events";

export const dynamic = "force-dynamic";

/*
  撤销令牌（RFC 7009）。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 无论令牌存不存在，都返回 **200 OK**
  ══════════════════════════════════════════════════════════════════════════
  这是这个端点最反直觉的一条，而它是 RFC 明确要求的（§2.2）：

    「The authorization server responds with HTTP status code 200 if the token
      has been revoked successfully or if the client submitted an invalid token.」

  理由是**它不该成为一个探测接口**：如果「这个令牌不存在」返回 404，那么任何人
  都可以拿一串猜来的令牌来问「哪个是真的」。而撤销是个**幂等**动作 ——
  调用方真正关心的只有「它现在失效了吗」，答案永远是「是的」。

  ⚠️ 同理，**别人的令牌也返回 200，但不撤销**。区别在于：我们自己知道没撤，
  而调用方无从分辨 —— 那是刻意的。「这个令牌不属于你」这句话本身就是信息。

  ── 与 introspect 的关系 ────────────────────────────────────────────────
  两个端点都要求客户端认证，但外泄风险不同：introspect **回答内容**（它是谁、
  能干什么），revoke **什么都不回答**。所以 introspect 那边必须严格判归属，
  而这边判归属只是为了「别让人撤销别人的令牌」。
*/

export async function POST(request: Request): Promise<Response> {
  // 身份中心没开（或本站是从站）时，这个端点**不存在**。见 `lib/identity/mode.ts`。
  if (!(await isIdpLive())) return idpOffResponse();

  const form = new URLSearchParams(await request.text());

  const auth = await authenticateClient(request, form);
  if (!auth.ok) {
    return toOAuthErrorResponse(oauthFail(auth.error, auth.description));
  }

  const raw = form.get("token");

  /*
    缺 token 是**请求本身**有问题，那属于 `invalid_request`，与「令牌认不出来」
    不是一回事 —— 前者调用方要改代码，后者不用。
  */
  if (!raw) {
    return toOAuthErrorResponse(oauthFail("invalid_request", "缺少 token。"));
  }

  const token = await findToken(raw);

  if (token && token.clientId === auth.client.clientId) {
    const revoked = await revokeToken(token.tokenHash, "客户端主动撤销");

    if (revoked) {
      void recordEvent({
        type: "identity.tokenRevoked",
        userId: token.userId,
        feature: "identity.revoke",
        metadata: { clientId: token.clientId, kind: token.kind },
      });
    }
  }

  // 见文件头：不区分「撤销了」「不存在」「不是你的」。
  return new Response(null, { status: 200, headers: OAUTH_SUCCESS_HEADERS });
}
