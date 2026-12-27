import { findIdentityById } from "@/lib/identity/directory";
import { resolveIssuer } from "@/lib/identity/issuer";
import { getDisclosableMembershipClaimsForUser } from "@/lib/modules/commerce-identity-seam";
import { claimsForScopes } from "@/lib/identity/profile-claims";
import { idpOffResponse, isIdpLive } from "@/lib/identity/mode";
import {
  OAUTH_SUCCESS_HEADERS,
  oauthFail,
  type OAuthErrorCode,
} from "@/lib/identity/oauth/errors";
import { findToken, isTokenUsable } from "@/lib/identity/tokens";

export const dynamic = "force-dynamic";

/*
  UserInfo 端点（OIDC Core §5.3）。

  ── 它吐什么，**完全由令牌的 scope 决定** ─────────────────────────────────
  这是这个端点唯一的规矩，也是最容易写错的一处：`sub` 之外每一个字段都要
  先问一句「这次授权真的包含那个 scope 吗」。

  漏掉某个判断的表现是**权限提升**：一个只申请了 `openid` 的应用拿到了用户的
  邮箱 —— 而同意页上给用户看的正是「它要什么权限」。用户同意的是 A，
  实际给了 A+B，且没有任何地方会报错。

  ── `sub` 用 `sso_id`，不用 uid 也不用 username ─────────────────────────
  `uid` 是**本站的**编号、`username` 可以被改。而 `sub` 是接入方用来认人的
  稳定标识 —— 「这个人在这个身份中心下是谁」。`users.sso_id` 那一列当初就是
  为这件事预留的（schema 里写着「跨站点的统一身份标识」）。
*/

/** 从 `Authorization: Bearer …` 里取令牌。 */
function readBearer(header: string | null): string | null {
  if (!header) return null;

  const spaceAt = header.indexOf(" ");
  if (spaceAt === -1) return null;
  if (header.slice(0, spaceAt).toLowerCase() !== "bearer") return null;

  const token = header.slice(spaceAt + 1).trim();
  return token.length > 0 ? token : null;
}

/**
 * 401 响应。**必须带 `WWW-Authenticate`**（RFC 6750 §3）——
 * 现成的客户端库靠它决定「该去刷新令牌」还是「该让用户重新登录」。
 */
function unauthorized(error: OAuthErrorCode, description: string): Response {
  const failure = oauthFail(error, description);

  return Response.json(
    { error: failure.error, error_description: failure.description },
    {
      status: 401,
      headers: {
        ...OAUTH_SUCCESS_HEADERS,
        /*
          ⚠️ **这个头里不能放 `description`。**

          我们那些描述是中文，而 HTTP 头要求 ASCII —— 塞进去会让构造响应的
          那一步直接抛错，整个端点变成 **500**。症状极具误导性：body 里本该
          有一句说明，但根本发不出去，看起来像是「这个路由炸了」。

          （2026-09-12 冒烟撞到：userinfo 不带令牌本应 401，实际 500。）

          所以头里只放**错误码**：RFC 6750 里 `error` 本来就是给机器看的，
          中文说明留在 body 里，那是 UTF-8 的。
        */
        "www-authenticate": `Bearer error="${error}"`,
      },
    },
  );
}

async function handle(request: Request): Promise<Response> {
  /*
    身份中心没开（或本站是从站）时，这个端点**不存在**。

    ⚠️ 门闸放在 `handle` 里而不是两个导出函数里：GET 与 POST 是同一件事的两种
    叫法，两处各写一遍迟早会漏一处 —— 而漏掉的那一半会**继续发用户信息**，
    没有任何东西会报错。
  */
  if (!(await isIdpLive())) return idpOffResponse();

  const raw = readBearer(request.headers.get("authorization"));

  if (!raw) {
    return unauthorized("invalid_request", "缺少 Bearer 令牌。");
  }

  const membershipSnapshotAt = Date.now();
  const token = await findToken(raw);

  // kind 也要判：拿一个 refresh token 来读用户信息必须失败。
  if (!token || !isTokenUsable(token, "access")) {
    return unauthorized("invalid_token", "令牌无效、已过期或已被撤销。");
  }

  const profile = await findIdentityById(token.userId);
  if (!profile) {
    // 令牌有效但人没了（账号被删）。对外与「令牌无效」同处理 ——
    // 接入方该做的事一样：丢掉这张令牌。
    return unauthorized("invalid_token", "令牌对应的账号不存在。");
  }

  /*
    scope 判断与字段映射都收在 claimsForScopes 里（与 ID Token 共用同一个函数）。

    两个端点各写一遍的话会分叉，而分叉的表现是「同一个应用从 ID Token 读到的资料与
    从 userinfo 读到的不一致」—— 该情况不报任何错。

    issuer 用于把站内相对地址补成绝对地址（picture / website），走 resolveIssuer
    而不是 request.url：容器里后者是 0.0.0.0，补出来的地址没人能解析。
  */
  const issuer = await resolveIssuer(request);
  const canReadMembership = token.scopes.includes("membership");
  const membershipTiers = canReadMembership
    ? await getDisclosableMembershipClaimsForUser(token.userId)
    : undefined;

  return Response.json(
    {
      ...claimsForScopes(profile, token.scopes, { issuer, membershipTiers }),
      ...(canReadMembership ? { membership_snapshot_at: membershipSnapshotAt } : {}),
    },
    { headers: OAUTH_SUCCESS_HEADERS },
  );
}

export async function GET(request: Request): Promise<Response> {
  return handle(request);
}

/** OIDC 允许 POST，理由与 CORS 有关（某些客户端不方便带 Authorization 头）。 */
export async function POST(request: Request): Promise<Response> {
  return handle(request);
}
