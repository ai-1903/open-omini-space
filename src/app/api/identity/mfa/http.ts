import type { AuthenticationResponseJSON } from "@simplewebauthn/server";

import { getCurrentUser } from "@/lib/auth/session";
import type { User } from "@/lib/db/schema";
import {
  IdentityMfaError,
  type IdentityMfaErrorCode,
  type StepUpProof,
} from "@/lib/identity/mfa";
import { MFA_FEATURE_LABELS } from "@/lib/identity/console/mfa-features";
import { getMfaFeatures } from "@/lib/identity/mfa/features";

/*
  `/api/identity/mfa/**` 这一组端点的共同约定。

  ══════════════════════════════════════════════════════════════════════════
  它们是谁的 API
  ══════════════════════════════════════════════════════════════════════════
  与同一前缀下的 OAuth 端点**完全不同**：

  | | `/api/identity/oauth/**` | `/api/identity/mfa/**` |
  |---|---|---|
  | 谁在调 | 第三方应用（带着 client 凭据） | **本站已登录的用户本人** |
  | 认谁 | Bearer 令牌 / client 认证 | **会话 Cookie** |
  | 管谁的数据 | 令牌持有者 | **永远是他自己** |

  ⚠️ **最后一行是这一层唯一要守住的规矩：端点里没有「指定用户」的参数。**
  用户是谁由一个地方决定 —— 会话。任何形如 `?userId=` 的入参都不该出现：
  一旦出现，它就会在某个版本里变成「管理员改别人的第二因素」，
  而那是一条绕过第二因素的提权路径（把别人的 TOTP 关掉、再拿偷来的密码登录）。

  要让管理员能重置他人，必须**另开一组带角色校验的端点**，
  而不是在这里加一个参数。见 `credentials.ts` 里那段「按用户维度」的说明。

  ── 错误形状 ──────────────────────────────────────────────────────────────
  沿用 OAuth 那套 `{ error, error_description }`（RFC 6749 §5.2 的形状），
  理由是同在 `/api/identity/**` 一个前缀下，调用方不该按路径猜两种错误格式。

  ⚠️ 但**错误码是 MFA 自己的**，不是 `OAuthErrorCode` —— 拿 `invalid_grant`
  去描述「这条是最后一条 Passkey」只是硬凑。两套码各自稳定且有限，
  分得开恰恰是好事：看一眼码就知道该去查哪一层的文档。

  ⚠️ `no-store` 是必须的，而且**理由比 OAuth 那边更硬**：这里的响应里会出现
  恢复码、`otpauth://` 链接、WebAuthn 挑战 —— 它们全都是凭据。
  一个中间代理把它们缓存下来，等于把凭据分发给下一个访问同一 URL 的人。
*/

const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  pragma: "no-cache",
} as const;

/* -------------------------------------------------------------------------- */
/* 全站开关                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 这一枚第二因素在全站启用着吗 —— 没启用就返回一个 409，启用着返回 `null`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它挡的是「**新开**」，不是「已在用的」
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-13 定的语义是「关闭 = 全站不再要求，含已经开了的人（凭据保留）」。
 * 落到写入侧就是这一条：**不能再新开**。已经开着的那些人不受影响 ——
 * 他们照常可以关闭、重新生成恢复码、移除凭据。
 *
 * ⚠️ 所以这个门卫只该挂在**开启**那一对端点上（TOTP 的第一步、Passkey 的登记），
 * **不要**挂到 disable / remove / regenerate 上 —— 那会把人锁在一件他关不掉的事里。
 *
 * 📌 409 而不是 403：按 `docs/identity-center/mfa.md` §六那张表，409 的意思是
 * 「状态不对，重试没有意义」—— 用户该做的是去找站长，不是再点一次。
 */
export async function featureDisabled(
  feature: "totp" | "passkey",
): Promise<Response | null> {
  const features = await getMfaFeatures();

  if (features[feature]) return null;

  return Response.json(
    {
      error: "feature_disabled",
      error_description: `${MFA_FEATURE_LABELS[feature]}已在全站停用。`,
    },
    { status: 409, headers: NO_STORE_HEADERS },
  );
}

/* -------------------------------------------------------------------------- */
/* 响应                                                                        */
/* -------------------------------------------------------------------------- */

export function jsonOk<T>(data: T, status = 200): Response {
  return Response.json(data as Record<string, unknown>, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

/**
 * MFA 错误码 → HTTP 状态码。
 *
 * ⚠️ **不要图省事全写成 400。** 调用方（以及将来那个后台页面）要靠状态码
 * 分三件不同的事：
 *
 *   - **401** —— 你还没登录。补的动作是去登录。
 *   - **409** —— 你登录了，但你当前的状态不允许这件事（还没开、已经开了、
 *     这是最后一条）。补的动作是**改状态**，重试一次没有意义。
 *   - **400** —— 这次请求本身有问题（码不对、挑战过期）。补的动作是重来一次。
 *   - **503** —— 站点还没配好。补的动作是去设置里填，重试永远没用。
 */
export function statusForMfaError(code: IdentityMfaErrorCode): number {
  switch (code) {
    case "not_enrolled":
    case "already_enrolled":
    case "not_confirmed":
    case "last_credential":
    case "code_already_used":
    case "conflict":
      return 409;

    case "relying_party_unconfigured":
      return 503;

    default:
      // invalid_secret / invalid_code / challenge_* / webauthn_rejected
      return 400;
  }
}

export function jsonFail(error: IdentityMfaError): Response {
  return Response.json(
    { error: error.code, error_description: error.message },
    { status: statusForMfaError(error.code), headers: NO_STORE_HEADERS },
  );
}

export function unauthorized(description = "请先登录。"): Response {
  return Response.json(
    { error: "unauthorized", error_description: description },
    { status: 401, headers: NO_STORE_HEADERS },
  );
}

export function badRequest(description: string): Response {
  return Response.json(
    { error: "invalid_request", error_description: description },
    { status: 400, headers: NO_STORE_HEADERS },
  );
}

/* -------------------------------------------------------------------------- */
/* 会话                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 当前这位已经登录的人。没有会话则 `null`。
 *
 * ⚠️ **两个 scope 都试**，先 `admin` 再 `site`。
 *
 * 站点有两枚彼此独立的会话 Cookie（后台与前台，见 `session.ts` 的文件头）。
 * 而第二因素是**一个账号的属性**，不是某枚 Cookie 的属性 ——
 * 同一个人从前台会话进来看，与从后台会话进来看，说的是同一件事。
 *
 * 只认 `admin` 的话，将来那张前台「账户安全」页会用不了；
 * 只认 `site` 的话，后台会话反而调不动。所以两个都认。
 *
 * ⚠️ 这**不是**在放宽权限：两枚 Cookie 都只由本人登录产生，
 * 认哪一个都是认出了同一个人。真正该防的「替别人改」由「没有 userId 入参」挡住。
 */
export async function currentSessionUser(): Promise<User | null> {
  return (await getCurrentUser("admin")) ?? (await getCurrentUser("site"));
}

/* -------------------------------------------------------------------------- */
/* 请求体                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 读一个 JSON 对象。**读不出来就返回空对象**，由调用方按字段缺失处理。
 *
 * 不在这里抛：一个空 body、一段坏 JSON、一个 JSON 数组，对每个端点的含义都一样
 * ——「你少了点东西」—— 而那句提示该由具体端点说，因为只有它知道少了什么。
 */
export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();

    if (typeof body !== "object" || body === null || Array.isArray(body)) return {};

    return body as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** 取一个非空字符串字段。取不到返回 `null`。 */
export function readString(
  body: Record<string, unknown>,
  key: string,
): string | null {
  const value = body[key];

  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * 从请求体里读一个 step-up 证明。读不出来返回 `null`。
 *
 * ⚠️ **这里只负责「形状对不对」，不负责「够不够」** —— 「账号有第二因素时
 * 就必须有证明」那条判断在服务层的 `assertStepUp()` 里。分开放的理由是：
 * 形状错误是**请求写错了**（缺字段、类型不对），而「不够」是**状态不允许**
 * （你开了 2FA 却没带码）。两者该返回不同的状态码，也该说不同的话。
 */
export function readStepUpProof(body: Record<string, unknown>): StepUpProof | null {
  const raw = body.stepUp;

  if (typeof raw !== "object" || raw === null) return null;

  const proof = raw as Record<string, unknown>;

  if (proof.kind === "code") {
    const code = typeof proof.code === "string" ? proof.code.trim() : "";
    return code.length > 0 ? { kind: "code", code } : null;
  }

  if (proof.kind === "assertion") {
    const challenge = typeof proof.challenge === "string" ? proof.challenge.trim() : "";
    const response = proof.response;

    if (challenge.length === 0) return null;
    if (typeof response !== "object" || response === null) return null;

    /*
      ⚠️ 这里**只做一次浅检查**，不逐字段校验 WebAuthn 响应的形状。
      深校验是 `@simplewebauthn/server` 的事，而它给出的拒绝理由比我们在这里
      手写的任何检查都准确。在这里重写一遍，只会多出一份「大部分时候对」的实现。
    */
    return {
      kind: "assertion",
      challenge,
      response: response as AuthenticationResponseJSON,
    };
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* 处理器骨架                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 把一个「已经确定有登录用户」的处理函数包成完整的路由处理器。
 *
 * 它替每个端点做掉三件重复的事：取会话、把 `IdentityMfaError` 转成响应、
 * 把真正意外的错误**放出去**。
 *
 * ⚠️ 最后一件是刻意的：非 `IdentityMfaError` 的异常**不吞**。吞成 500 的话，
 * 一个「表不存在」或「SQL 写错了」会与「用户输错了码」长得一模一样 ——
 * 而两者该被处理的方式完全不同（一个去看日志，一个去重试）。
 * 交给 Next 的默认错误处理，至少开发时能看见栈。
 */
export async function runWithUser(
  handler: (user: User) => Promise<Response>,
): Promise<Response> {
  const user = await currentSessionUser();

  if (!user) return unauthorized();

  try {
    return await handler(user);
  } catch (error) {
    if (error instanceof IdentityMfaError) return jsonFail(error);

    throw error;
  }
}

/**
 * 不带动态段的那种路由用这个。
 *
 * ⚠️ 带 `[id]` 的路由**用不了它** —— 那些处理器的第二个参数是 `context`，
 * 而这里的签名只收 `request`。别为了统一而把 context 塞进这个签名：
 * Next 对路由处理器的签名是**校验**的（`next typegen` 会生成类型），
 * 一个看着能跑的自定义签名会在 typecheck 那一步才炸。
 * 带动态段的路由直接调 `runWithUser`。
 */
export function withSessionUser(
  handler: (input: { user: User; request: Request }) => Promise<Response>,
): (request: Request) => Promise<Response> {
  return (request: Request) => runWithUser((user) => handler({ user, request }));
}
