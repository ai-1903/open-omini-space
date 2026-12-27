import { cookies } from "next/headers";

import { createSession } from "@/lib/auth/session";
import { markBound } from "@/lib/identity/binding";
import { findIdentityById } from "@/lib/identity/directory";
import { getFederation } from "@/lib/identity/federation";
import { getSelfHosting } from "@/lib/identity/self-hosting";
import { findOrCreateLocalUser, linkSelfIdentity } from "@/lib/identity/jit";
import { resolveIssuer } from "@/lib/identity/issuer";
import {
  exchangeRemoteCode,
  discoverProvider,
  selfOrigin,
  TokenEndpointError,
  verifyRemoteIdToken,
} from "@/lib/identity/oidc-client";
import { findUserBySsoId } from "@/lib/services/users";
import { recordEvent } from "@/lib/services/security-events";
import { FEDERATION_COOKIE } from "../cookie";

export const dynamic = "force-dynamic";

/*
  统一身份认证的回调 —— 身份中心把用户送回来的地方。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 两条路，而它们**认人的方式根本不同**
  ══════════════════════════════════════════════════════════════════════════

    · `remote`（本站是从站）→ 远端来的 `sub` 是个**陌生标识**，走 JIT 建号
    · `self`  （本站是主站）→ `sub` 就是本站发给这个人的 `sso_id`，直接查

  第二条**不能**走 JIT，理由写在 `linkSelfIdentity` 的注释里（JIT 的
  「邮箱相同就拒绝自动绑定」在自调用下必然触发 —— 那个人占着的就是自己的邮箱）。
  📌 判据是「这道信任链上有没有第三方」：有 → 认领一个陌生身份（JIT）；
  没有 → 认出自己人（按 `sso_id` 查）。

  ⚠️ 走哪条路由 **cookie 里那个 `kind`** 决定，不在这里重新判模式 ——
  用户在授权期间可能正好遇上站长切模式，重判会拿本站的秘钥去跟远端换令牌。

  ══════════════════════════════════════════════════════════════════════════
  这个端点收到的每一个参数都是**外部输入**
  ══════════════════════════════════════════════════════════════════════════
  `code`、`state`、`error` 全都可以由任何人手工构造并直接访问这个地址。
  所以下面每一步的**顺序**都是有讲究的：

    1. 先把 cookie 里的待处理状态读出来并**立刻删掉** —— 无论后面成功还是失败。
       留着它 = 同一个 state 能被用两次。
    2. 验 `state`，**在碰 `code` 之前**。`state` 是「这次回调对应我发起的那次
       登录吗」的唯一凭据；不验它，攻击者可以把自己账号的授权码塞进来，
       让受害者登录成**攻击者的账号**（一种少见但真实的反向攻击：
       之后受害者在这个账号里存的东西，攻击者都看得到）。
    3. 换令牌 → 验 ID Token → 认人 → **查账号状态** → 才签会话。

  ⚠️ 注意第 3 步里「查账号状态」的位置。`createSession()` 自己不查 ——
  一个被封禁的账号如果在认人那一步被放行，就会拿到一个有效会话。
  **自调用那条路尤其是这样**：按 `sso_id` 查得到人 ≠ 这个人现在能登录。
*/

type PendingLogin = {
  kind: "self" | "remote";
  state: string;
  verifier: string;
  nonce: string;
  returnTo: string;
};

/**
 * 出错时去我们自己的错误页 —— 它认识 `federation_*` 这些码。
 *
 * ⚠️ 参数是**短 slug，不是句子**（如 `state_mismatch`）—— `/identity/error`
 * 只认 `IDENTITY_ERROR_REASONS` 里的键，查不到就一个字都不显示。理由写在那一页
 * 的文件头：`error_description` 完全由请求方控制，回显它等于让人在我们的域名上
 * 写任意文案。
 */
function fail(reason: string): Response {
  const params = new URLSearchParams({
    error: "federation_failed",
    error_description: reason,
  });
  return new Response(null, {
    status: 302,
    headers: { location: `/identity/error?${params.toString()}` },
  });
}

function readPending(raw: string | undefined): PendingLogin | null {
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<PendingLogin>;
    if (
      typeof parsed.state !== "string" ||
      typeof parsed.verifier !== "string" ||
      typeof parsed.nonce !== "string" ||
      typeof parsed.returnTo !== "string" ||
      // ⚠️ 认不出 `kind` 就当没有待处理登录，**不要退回一个默认值**：
      // 猜错了会拿错凭据去换令牌，而那样的失败看起来像「密钥配错了」。
      (parsed.kind !== "self" && parsed.kind !== "remote")
    ) {
      return null;
    }
    return parsed as PendingLogin;
  } catch {
    // cookie 被改坏了。当成「没有待处理的登录」—— 与没带 cookie 同一种处理。
    return null;
  }
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);

  const store = await cookies();
  const pending = readPending(store.get(FEDERATION_COOKIE)?.value);

  /*
    ⚠️ **先删再处理**，而且无论成败都不再恢复。

    这个 cookie 是一次性的：`state` 若能被用第二次，防重放就没了意义。
    把它放在这个位置（而不是每个 return 之前各写一次），是为了让「忘了删」
    在代码结构上不可能发生。
  */
  store.delete(FEDERATION_COOKIE);

  if (!pending) {
    return fail("session_expired");
  }

  /*
    身份中心可能带着 `error` 回来（用户点了拒绝、或者那边出了问题）。
    这不是我们的 bug，如实转达 —— 但**不原样回显对方给的那串文字**，
    它是外部输入，而我们要显示的只是一句人能看懂的话。
  */
  const remoteError = url.searchParams.get("error");
  if (remoteError) {
    return fail(remoteError === "access_denied" ? "cancelled" : "denied");
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  if (!code || !state) {
    return fail("missing_params");
  }

  // ★ 在碰 code 之前先验 state。
  if (state !== pending.state) {
    return fail("state_mismatch");
  }

  /* ---- 按 cookie 里那个 kind 取出「向谁换令牌、用什么凭据」 ------------- */

  const issuer = await resolveIssuer(request);
  const redirectUri = `${issuer}/api/identity/federation/callback`;

  let identityCenter: string;
  let clientId: string;
  let clientSecret: string;

  if (pending.kind === "remote") {
    const federation = await getFederation();

    if (!federation) {
      return fail("not_connected");
    }

    identityCenter = federation.issuer;
    clientId = federation.clientId;
    clientSecret = federation.clientSecret;
  } else {
    const self = await getSelfHosting();

    if (!self) {
      return fail("not_ready");
    }

    // 地址现算 —— 与 `login/route.ts` 同一条，理由见 `getSelfHosting()`。
    identityCenter = issuer;
    clientId = self.clientId;
    clientSecret = self.clientSecret;
  }

  let provider;
  let identity;
  try {
    // ⚠️ 与 `login/route.ts` 同一条：自调用取文档走内部地址，远端不传。
    provider = await discoverProvider(identityCenter, {
      fetchOrigin: pending.kind === "self" ? selfOrigin() : null,
    });

    const tokens = await exchangeRemoteCode({
      provider,
      clientId,
      clientSecret,
      code,
      redirectUri,
      codeVerifier: pending.verifier,
    });

    identity = await verifyRemoteIdToken({
      provider,
      idToken: tokens.idToken,
      clientId,
      nonce: pending.nonce,
    });
  } catch (error) {
    /*
      这里的失败**先记事件再转成一句话**。

      它可能是配置问题（密钥不对、地址填错），也可能是有人在试。两者从
      表面上分不出来，但日志里那条留痕能让站长在排查时看到「什么时候开始
      失败的、失败了几次」—— 那正是区分这两种情况所需要的全部信息。
    */
    void recordEvent({
      type: "identity.handshakeFailed",
      feature: "identity.federation",
      metadata: {
        issuer: identityCenter,
        kind: pending.kind,
        // 只留错误类名与消息，**不留令牌、不留 code**。
        reason: error instanceof Error ? error.message : "unknown",
      },
    });

    /*
      ⚠️ **把「码废了」与「真的连不上」分开。**

      两者的底层事件一样（换令牌失败），但用户能做的事完全不同：

        invalid_grant   → 重新发起一次就好（码是一次性的、也会过期）
        其它            → 配置问题或对面挂了，得找管理员

      2026-09-13 站主实测就撞在这上面：他刷新的那个回调地址用的是**前一天**
      的授权码，早已被消费 —— 而页面只告诉他「请联系管理员」，
      于是唯一正确的动作（重新来一次）没出现在提示里。
    */
    const reason =
      error instanceof TokenEndpointError && error.oauthError === "invalid_grant"
        ? "code_expired"
        : "handshake_failed";

    return fail(reason);
  }

  /* ---- 认人：两种链路在这里分道 ---------------------------------------- */

  let userId: string;
  let created = false;

  if (pending.kind === "remote") {
    /*
      从站：远端来的 `sub` 是个陌生标识，走 JIT。

      ⚠️ 邮箱撞了就**拒绝**，见 `jit.ts` 文件头那条安全决定的完整理由。
    */
    const jit = await findOrCreateLocalUser({
      issuer: provider.issuer,
      subject: identity.subject,
      email: identity.email,
      name: identity.name,
      picture: identity.picture,
    });

    if (!jit.ok) {
      /*
        ⚠️ 用 `jit.reason`（一个 slug），不是 `jit.description`（一句中文）。
        `findOrCreateLocalUser` 两个都给 —— 这里要的是能在错误页上查表的那一个。
      */
      return fail(jit.reason);
    }

    userId = jit.userId;
    created = jit.created;
  } else {
    /*
      主站自调用：`sub` 就是我们自己签的 `sso_id`，直接查人。

      ⚠️ **不用 `findOrCreateLocalUser()`** —— 它在自调用下必然走进
      「邮箱已被占用」那条拒绝分支（那个人占着的正是他自己的邮箱）。
      完整的理由写在 `linkSelfIdentity()` 的注释里。
    */
    const local = await findUserBySsoId(identity.subject);

    if (!local) {
      return fail("unknown_account");
    }

    userId = local.id;

    // 记一笔「谁和哪个身份相关联」—— 见 `linkSelfIdentity` 里那段「还是要写」。
    await linkSelfIdentity({
      userId,
      issuer: provider.issuer,
      subject: identity.subject,
    });
  }

  /* ---- ⚠️ 签会话**之前**必须查账号状态 -------------------------------- */

  const profile = await findIdentityById(userId);

  if (!profile) {
    return fail("account_missing");
  }

  /*
    一个被停用的账号**不能**通过统一身份登录进来。

    这一步容易漏：上一步刚把账号找出来（或建出来），看起来一切都对，于是直接
    签发会话 —— 而 `createSession()` 自己不查状态（它只负责写 cookie 与那一行）。
    站点本地的登录路径由 `authenticate()` 兜住这条，这条路得自己兜。

    ⚠️ 自调用那条路**更需要这一句**：按 `sso_id` 查得到人，只说明「这个标识
    对应谁」，一个字都没说「他现在能不能登录」。
  */
  if (profile.status !== "active") {
    return fail("account_disabled");
  }

  /*
    ★ 走到这里就是**绑定成功**了 —— 把缓冲期的倒计时收掉。

    ⚠️ 它放在 `createSession` **之前**，顺序不是随意的。`createSession` 里会调
    `ensureBindingDeadline`，而那个函数的第一条检查是「他绑过了吗」；在这里先清
    截止时间，等于把「已经绑好」这件事在会话签出来之前就落定，后面那次检查
    看到的是一个干净的状态。

    反过来也不会出错（`isBoundTo` 同样会拦住它，不会重新起算），但那要求读的人
    同时想清楚两处 —— 而这段代码要表达的意思只有一句：**他绑完了**。
  */
  await markBound(userId);

  await createSession(userId, "site");

  void recordEvent({
    type: "identity.bindingCompleted",
    userId,
    feature: "identity.federation",
    metadata: {
      issuer: provider.issuer,
      kind: pending.kind,
      // 「这个人第一次来」与「他又来了」在排查时是不同的两件事。
      // （自调用那条路上它恒为 false —— 人本来就在本站。）
      firstTime: created,
    },
  });

  /*
    ⚠️ `returnTo` 已经过校验（见 `login/route.ts` 的 `safeReturnTo`），
    这里直接用。**不要再在这里拼一次** —— 两处各拼一遍，早晚有一处忘了校验，
    而那处就是开放重定向。
  */
  return new Response(null, {
    status: 302,
    headers: { location: pending.returnTo },
  });
}
