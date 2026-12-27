"use server";

import { revalidatePath } from "next/cache";

import { USER_CENTER_ROOT } from "@/lib/account-nav";
import { getCurrentUser } from "@/lib/auth/session";
import { unlinkIdentity } from "@/lib/identity/binding";
import {
  decideAuthorization,
  readAuthorizationRequest,
  type AuthorizationDecision,
} from "@/lib/identity/oauth/authorize";
import { completeAuthorization } from "@/lib/identity/oauth/complete";

/*
  同意页的两个动作：同意、拒绝。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 这里**必须重新校验一遍**，不能信页面传来的东西
  ══════════════════════════════════════════════════════════════════════════
  Server Action 是一个**独立的公开入口** —— 它有一个 URL，任何人都能直接 POST。
  页面上渲染出来的那套参数对攻击者没有任何约束力：他完全可以自己拼一个
  `redirect_uri` 塞进来。

  所以这个文件里做的是「拿原始参数重新跑一遍 `decideAuthorization`」，
  而不是「相信页面上那个已经验证过的结果」。**同一份判断只写一处**
  （`oauth/authorize.ts`），两个入口都调它 —— 复制一份的话，两边迟早会不一样，
  而先改的那边看着是对的。

  ── 拒绝也要走重定向 ─────────────────────────────────────────────────────
  用户点「拒绝」不是错误，是一次正常的**授权失败**：RFC 6749 规定要带
  `error=access_denied` 跳回应用，让应用的界面能正确显示「用户拒绝了」，
  而不是停在我们这边一个死页面上。
*/

/**
 * 解绑统一身份 —— 用户中心里那个按钮。
 *
 * ⚠️ **只认当前登录的人**，不接受任何「解谁的绑」参数。与项目里那 8 条第二因素
 * 端点同一条口径（`docs/identity-center/mfa.md` §六：一旦出现 `?userId=`，
 * 它就会在某个版本里变成「管理员改别人的东西」）。所以管理员在别人的账户设置
 * 页上看得到这一块，但按不动 —— 那由调用方渲染时处理，不是在这里多一个参数。
 *
 * ⚠️ **主站模式下解绑之后会立刻回到「必须绑定」的状态**（`getBindingTarget()`
 * 那时仍然返回本站自己）。所以那个按钮旁边必须写着这句话 —— 见
 * `components/account/account-identity.tsx`。用户点完发现「又要我绑」而没人
 * 告诉过他，他会以为按钮坏了。
 *
 * 它**不 redirect**：解绑之后人就停在这一页，那正是他要看到结果的地方。
 */
export async function unlinkIdentityAction(): Promise<void> {
  const user = await getCurrentUser("site");

  if (!user) return;

  await unlinkIdentity(user.id);

  // 这一页是服务端渲染的，刷新一下才会显示「未绑定」。
  revalidatePath(`${USER_CENTER_ROOT}/settings`);
}

/** 从表单里把授权参数原样收回来（不信任、也**不过滤** —— 由校验决定去留）。 */
function collectAuthorizationParams(formData: FormData): URLSearchParams {
  const params = new URLSearchParams();

  for (const [key, value] of formData.entries()) {
    // `decision` 是我们自己的按钮值，不是授权参数。
    if (key === "decision") continue;
    if (typeof value === "string") params.set(key, value);
  }

  return params;
}

/**
 * 同意/拒绝的结果：**一个要去的地方**，由客户端做整页跳转。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 为什么这里**不** `redirect()` —— 这一条是 2026-09-13 从站主实测里挖出来的
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 站主的现象：点完「允许」之后**没有登录**；手动刷新才报
 * 「这次登录的临时凭据已经失效了」。
 *
 * 而库里那一次是**成功的**：
 *
 *     code    created 18:35:05.898 → consumed 18:35:12.924   ← 换令牌成功
 *     session                                  18:35:13.948   ← 会话也建了
 *
 * 也就是说**服务端一切都对**，只是那个会话 cookie **没落到浏览器里**。
 *
 * 根因在 `redirect()` 上：Server Action 里的 `redirect()` 走的是**客户端导航**
 * （App Router 发一个 RSC fetch 去那个地址）。而回调是一个 route handler，
 * 它靠 `Set-Cookie` 把会话种下去 —— 那次 fetch 把响应交给了路由器，
 * **cookie 没被浏览器收下**。于是路由器把 `/` 渲染出来，而人还是没登录。
 * 紧接着手动刷新 = 第二次命中回调（码已被消费）→ `code_expired`。
 *
 * 📌 **一个 OAuth 回调必须被当作整页导航去访问。** 这一条项目里早写过 ——
 * `lib/binding-prompt.ts` 的 `FEDERATION_LOGIN_PATH` 那段：「点『好』时要用
 * **整页跳转**（`window.location.assign`），不能用 `router.push`，
 * 它拿一个 302 到站外的响应没有意义」。这次是把同一条规矩漏在了同意页上。
 *
 * 所以这个 action **只返回目标地址**，由客户端 `window.location.assign` 去。
 * 三条出口（成功、拒绝、出错）**一律如此** —— 这个页面是一次性的屏幕，
 * 从它离开的每一种方式都该是一次真正的页面跳转。
 */
export type ConsentResult =
  | { redirectTo: string }
  | { message: string };

/**
 * 拒绝：拼出「跳回应用并带 `access_denied`」的地址。
 *
 * `state` 原样带回 —— 少了它，客户端没法把这次响应和自己发起的请求对上，
 * 而那种失败在客户端那边表现为「回调收到了一个莫名其妙的错误」。
 */
function denyRedirectUrl(
  decision: Extract<AuthorizationDecision, { kind: "redirect-error" | "proceed" }>,
): string {
  const target = new URL(decision.redirectUri);
  target.searchParams.set("error", "access_denied");
  // ⚠️ slug，不是句子 —— `/identity/error` 只认 IDENTITY_ERROR_REASONS 里的键。
  target.searchParams.set("error_description", "consent_denied");
  if (decision.state !== null) target.searchParams.set("state", decision.state);
  return target.toString();
}

/** 出错了就回同意页 —— 它是唯一一个用户有上下文的地方。 */
function consentUrl(params: URLSearchParams, reason: string): string {
  const target = new URLSearchParams(params);
  target.set("error", reason);
  return `/identity/consent?${target.toString()}`;
}

export async function decideConsentAction(
  formData: FormData,
): Promise<ConsentResult> {
  const params = collectAuthorizationParams(formData);
  const approved = formData.get("decision") === "approve";

  const decision = await decideAuthorization(readAuthorizationRequest(params));

  /*
    走到这一步参数却又不合法了，通常是**同意页停留太久**：码已经过期、
    或者应用在站长那里被停用了。回同意页并带上原因 —— 直接跳回应用也能工作，
    但用户会看到客户端报的一句他自己看不懂的错。
  */
  if (decision.kind === "display-error") {
    // ⚠️ `decision.reason` 是 slug 不是句子（见 `/identity/error` 的文件头），
    // 所以**不需要** encodeURIComponent —— 它只含小写字母与下划线。
    return {
      redirectTo: `/identity/error?error=${decision.error}&error_description=${decision.reason}`,
    };
  }

  if (decision.kind === "redirect-error") {
    if (!approved) return { redirectTo: denyRedirectUrl(decision) };

    // 想同意，但这次请求本身有问题 —— 跳回应用并如实说。
    const target = new URL(decision.redirectUri);
    target.searchParams.set("error", decision.error);
    target.searchParams.set("error_description", decision.description);
    if (decision.state !== null) target.searchParams.set("state", decision.state);
    return { redirectTo: target.toString() };
  }

  /* ---- 从这一行起，decision 是 `proceed` ------------------------------ */

  if (!approved) return { redirectTo: denyRedirectUrl(decision) };

  const user = await getCurrentUser("site");

  if (!user) {
    /*
      会话在同意页停留期间过期了。回同意页 —— 那一页会渲染登录入口，
      用户登完还能接着走。**不在这里悄悄放行**：没有登录的人不该能授权。
    */
    return { redirectTo: consentUrl(params, "signed_out") };
  }

  /*
    发码、记下这次同意、拼跳转地址 —— 都在 `completeAuthorization` 里。

    ⚠️ `record: true`：这一次用户**真的点过同意**。另一条路（授权端点发现已有
    覆盖的同意而直接放行）传的是 false，理由见那个文件的说明。
  */
  return {
    redirectTo: await completeAuthorization({
      decision,
      userId: user.id,
      record: true,
    }),
  };
}
