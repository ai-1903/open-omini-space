/*
  统一身份中心的**前台登录入口** —— 纯数据：地址、文案、以及那份「现在能不能进」。

  ══════════════════════════════════════════════════════════════════════════
  为什么它在 `lib/` 根下，不在 `lib/identity/` 里
  ══════════════════════════════════════════════════════════════════════════
  与 `lib/binding-prompt.ts`、`lib/identity-console.ts` 同一条分工：
  `lib/identity/**` 是**服务层**（数据表、令牌、OIDC 端点），而这里放的是
  **界面要说的话** —— 一个地址、一句文案。没有一条来自数据库。

  ── 为什么必须是纯模块（不 import React、不 import drizzle）──────────────
  探针要读它（`scripts/probe-sso-entry.ts`）。探针不能 import 一个 `"use client"`
  的组件 —— 那会把整条 Base UI 依赖链拖进一个 Node 脚本；也不能 import 服务层
  —— 那需要 `DATABASE_URL`。所以「地址与文案」与「判定」分居两处，
  与 `lib/nav.ts` + `nav-icons.ts`、`lib/binding-prompt.ts` 用的是同一个形状。

  ── 为什么不在这里判定 ──────────────────────────────────────────────────
  判定要读库（运行模式、联邦配置、自调用三件套），那是 `lib/identity/sso-entry.ts`
  的事。这里只有「这个路径是什么」和「这句话怎么说」。
*/

/**
 * 发起统一身份认证的地址。
 *
 * ⚠️ 它是**一个路由，不是最终目的地**：这个 route handler 收到请求后会 302
 * 到该去的地方 —— 主站模式下去本站自己的 `/authorize`，从站模式下去远端。
 * 所以点它必须用**整页跳转**（`window.location.assign`），不能用 `router.push`：
 * 后者是给站内导航用的，它拿一个 302 到站外的响应没有意义。
 *
 * 探针会断言这个常量指向的 route 文件**真的存在** —— 这个字符串一旦与目录名
 * 脱节，按钮点下去就是 404，而那种错在界面上看不出来（对话框照常关掉，
 * 页面照常停在那里）。同一条写法见 `binding-prompt.ts` 的 `FEDERATION_LOGIN_PATH`。
 */
export const SSO_LOGIN_PATH = "/api/identity/federation/login";

/**
 * 这个站点能不能用统一身份认证登录，以及点下去去哪。
 *
 * ⚠️ **`null` 与「按钮是灰的」是两件不同的事**，所以这里用一个可空值表达，
 * 而不是一个 `disabled` 布尔：
 *
 *   - `null`     —— **这台站没有这个功能**（身份中心关着、或者开着但从站还没连
 *                   远端、主站还没建自调用）。界面上**整块不渲染**。
 *   - 非 null    —— 功能是好的，点它就走。
 *
 * 一个有功能的按钮不该长得像一个「即将推出」的按钮 —— 反过来也一样，
 * 一个不存在的功能不该在界面上占一个位置。两处占位文案（「即将推出」）
 * 删除正是因为它们把这两件事混成了一件。
 */
export type SsoEntry =
  | {
      /**
       * 走哪条链路。
       *
       * `"self"`   = 本站是身份源（主站），走**自调用**：本站作为自己的一个
       *              OIDC 客户端，去 `/authorize` 拿码再换回来。
       * `"remote"` = 本站是从站，把用户送去远端那台 iCe ID。
       * `"inline"` = 本站是身份源，而且站主选了「登录窗本身就是身份中心的表单」。
       *              **没有按钮可点** —— 站内那个登录窗自己就是那个表单。
       *
       * ⚠️ 它由**服务端**决定（`lib/identity/sso-entry.ts`），客户端只负责跳。
       * 让浏览器自己挑就等于让客户端决定该信任哪台身份中心 —— 与
       * `lib/security/challenge.ts` 里「验证提供方由服务端挑」是同一条理由。
       */
      kind: "self" | "remote" | "inline";

      /**
       * 这一条是不是站主选的**主要登录方式**（`identity.mode.primary`）。
       *
       * ⚠️ 它与「有没有这个入口」是两件事。`SsoEntry` 为 `null` 是「这条路现在
       * 走不通」；`primary` 说的是「走得通的那条路，登录页上先给哪一条」。
       * 混成一个字段的话，「关着主要方式」会被写成「没有入口」，而那就把
       * 用户唯一的那条路也拿掉了。
       */
      primary: boolean;
    }
  | null;

/**
 * 判定本身 —— **纯函数**，三个已经读好的事实进，一个 `SsoEntry` 出。
 *
 * ⚠️ **它与读库那一段必须分开**，理由不是洁癖：读库那版没法测。
 * 一个「调它、看它返回什么」的探针只能断言「现在的库状态对应的那个答案」——
 * 那是同义反复，它证明不了判定在**别的**库状态上是对的。而这三种状态
 * （关着 / 从站没连远端 / 主站没建自调用）恰恰是探针碰不到的那些。
 *
 * 所以：判定留在这里（纯的、可喂任意输入），读库留在
 * `lib/identity/sso-entry.ts`。项目里 `lib/binding-prompt.ts` 的
 * `shouldBlockOnBinding` 是同一个形状。
 *
 * ── 四条判据，逐条的理由 ────────────────────────────────────────────────
 * 1. **没开 → `null`。** 身份中心关着的时候，这个按钮不该存在。
 * 2. **从站要有远端。** 少了它，按钮指向一场「本站还没有连接统一身份中心」
 *    的失败 —— 而那句报错用户无从下手。
 * 3. **主站要有自调用三件套。** 少了它，本站自己的 `/authorize` 会拒掉这个
 *    `client_id`。
 * 4. **主站 + 内联登录 → `"inline"`，而且不看自调用。** 见下面那段。
 *
 * ⚠️ **第 2、3 条的 `null` 不是兜底，是主要出口之一。** 身份中心的开关与
 * 「这条路现在走得通吗」是两件事，代码里必须分开表达 —— 原来的两处
 * 「即将推出」占位正是把这两件事画成了同一个样子。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 为什么第 4 条**不看** `selfProvisioned`
 * ══════════════════════════════════════════════════════════════════════════
 * 第 3 条要求自调用那套三件套（产品 / 应用 / 互联密钥），因为那条路要真的走
 * 一轮 `/authorize` → `/token`。**内联登录恰恰是把那一轮去掉**：站内的表单直接
 * 校验本站的口令，一个 OIDC 客户端都不需要。
 *
 * 所以这里不是「放宽了自调用」，而是**判据换了**：从「这条路走得通吗」换成
 * 「这个模式要求什么」。把自调用也当成前提的话，一个主站会在自调用恰好坏掉
 * （比如密钥换了半截）时**连登录都没了** —— 而那时恰恰最需要用户能登进来看看。
 *
 * ⚠️ **`role === "spoke"` 时它一律不生效**，即使库里那个值是 `true`。从站的
 * 凭据在远端那台，本站的口令校验根本走不通；让一个存进库的开关在从站下悄悄
 * 不生效是危险的，所以这一条在**这里**判，而不是靠界面藏起来。
 */
export function decideSsoEntry(input: {
  /** 站主选的「主要登录方式」开关。**它不影响判定走不走得通，只影响界面的主次。** */
  primary: boolean;
  /**
   * 运行模式（已发布版本）。`lib/identity/mode.ts` 的 `committedIdentityMode()`。
   *
   * ⚠️ 收的是**整个** `IdentityMode`（含 `inlineLogin`），不是挑出来的两个字段 ——
   * 挑字段的话，将来加一条模式策略时，调用方与纯函数会悄悄地不一致，
   * 而那种不一致在这条纯函数的输入上看不出来。
   */
  mode: { enabled: boolean; role: "hub" | "spoke"; inlineLogin: boolean };
  /** 有没有连上一台**远端**（`is_self = false` 那条）。 */
  hasFederation: boolean;
  /** 自调用三件套建好了吗（`describeSelfHosting().provisioned`）。 */
  selfProvisioned: boolean;
}): SsoEntry {
  if (!input.mode.enabled) return null;

  if (input.mode.role === "spoke") {
    return input.hasFederation ? { kind: "remote", primary: input.primary } : null;
  }

  /*
    主站这一侧有两条路会让窗子**直接变成身份表单**（`kind: "inline"`），
    两个都不需要自调用，见上面那段。

    ⚠️ **这个开关只管主站。** 从站（上面那条 `role === "spoke"`）照旧是
    「本地表单 + 底下一个跳转按钮」—— 从站的凭据在远端那台，把本地表单挂上
    「使用 iCerya ID 登录」的牌子是骗人，它照样按本地库验。要让从站也这样，
    得先有一条「表单提交到远端身份中心」的路，那条路现在没有。
    （管理员 2026-09-18 定：先只支持主站。）

    站主选的那一条排在模式前面：它是**显式**的一次选择，而 `inlineLogin`
    是模式自带的一种呈现。
  */
  if (input.primary) return { kind: "inline", primary: true };

  if (input.mode.inlineLogin) return { kind: "inline", primary: input.primary };

  return input.selfProvisioned ? { kind: "self", primary: input.primary } : null;
}

/**
 * 按钮上那句话。
 *
 * 站主 2026-09-12 定的原文形状是「**使用 XX 登录**」，而 XX 取
 * 设置 → 统一身份中心 → 文本设置 → 显示名（`identity.branding.displayName`，
 * 默认 `"iCe ID"`）。
 *
 * ⚠️ 所以**名字不能写死**。那个设置项自己的说明就是「对外呈现的名字，**不一定
 * 叫「iCe ID」**」—— 写死的话，一个改了名字的站长会发现前台露着别人的品牌名。
 *
 * 名字为空时退回中性说法，而不是渲染成「使用  登录」（那看起来像坏了）。
 */
export function ssoButtonLabel(displayName: string): string {
  const name = displayName.trim();
  return name.length > 0 ? `使用 ${name} 登录` : "使用统一身份登录";
}

/**
 * 拼出带 `return_to` 的跳转地址。
 *
 * ⚠️ `returnTo` 在**服务端**还会再校验一遍（`federation/login/route.ts` 的
 * `safeReturnTo`：只接受站内相对路径）。这里不做校验 —— 这里做的是「别让
 * 客户端自己拼字符串」，校验仍然只有一处。
 */
export function ssoHref(returnTo: string): string {
  const url = new URL(SSO_LOGIN_PATH, "http://placeholder");
  url.searchParams.set("return_to", returnTo);
  return `${url.pathname}${url.search}`;
}
