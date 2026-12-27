import { PROFILE_EDIT_PATH } from "@/lib/account-nav";

/*
  用户档案「在哪里改」—— 纯数据与判定。

  ══════════════════════════════════════════════════════════════════════════
  为什么它在 `lib/` 根下，不在 `lib/identity/` 里
  ══════════════════════════════════════════════════════════════════════════
  与 `lib/sso-entry.ts`、`lib/binding-prompt.ts` 同一条分工：`lib/identity/**` 是
  **服务层**（数据表、令牌、OIDC 端点），而这里放的是**判定与一句话**。没有一条
  来自数据库。

  ── 为什么必须是纯模块（不 import React、不 import drizzle）──────────────
  探针要读它。判定留在这里（纯的、可喂任意输入），读库留在
  `lib/identity/profile-entry.ts` —— 理由与 `sso-entry.ts` 那段逐字相同：
  一个「调它、看它返回什么」的探针只能断言「现在这个库状态对应的那个答案」，
  而那证明不了判定在别的状态上是对的。而三种状态（身份中心关着、本站是主站、
  本站是从站但没连上远端）恰恰是探针碰不到的那些。
*/

export type ProfileEntry =
  | { kind: "local" }
  | { kind: "remote"; url: string }
  | null;

/**
 * 判定本身 —— **纯函数**，两个已经读好的事实进，一个 `ProfileEntry` 出。
 *
 * ── 三条判据，逐条的理由 ────────────────────────────────────────────────
 * 1. **身份中心关着 → 本地可改。** 关着的时候这就是一个普通的本地站，档案在本地，
 *    没有「别处」。这一条不能漏：漏了的话，一个从没启用过身份中心的站，用户会
 *    被告诉「去身份中心改」，而那个中心根本不存在。
 * 2. **本站是身份源（主站）→ 本地可改。** 主站就是档案的来源。
 * 3. **从站 + 有远端 → 去远端。** 这是唯一一条会让用户离开本站的判定，所以它要求
 *    `remoteIssuer` 真的存在 —— 见上面关于 `null` 的那一段。
 */
export function decideProfileEdit(input: {
  /** 已发布版本的身份中心模式。`lib/identity/mode.ts` 的 `committedIdentityMode()`。 */
  mode: { enabled: boolean; role: "hub" | "spoke" };
  /** 当前生效的联邦配置里那台远端主站的 issuer。没连上时是 `null`。 */
  remoteIssuer: string | null;
}): ProfileEntry {
  if (!input.mode.enabled) return { kind: "local" };
  if (input.mode.role === "hub") return { kind: "local" };

  if (input.remoteIssuer === null) return null;

  /*
    ⚠️ 末尾斜杠要抹掉再拼。

    `identity_interkeys.remote_issuer` 的取值由站主在连接时填，而
    `https://id.example.com/` 与 `https://id.example.com` 都能存进去。不抹的话
    拼出来是 `https://id.example.com//account/...` —— 多数服务器会容忍那个双斜杠，
    但 OIDC 的 `iss` 比对是逐字符的，别的模块已经在按「无末尾斜杠」处理它
    （`FederationConfig.issuer` 的注释就是这么写的）。这里跟着同一条约定。
  */
  const origin = input.remoteIssuer.replace(/\/+$/, "");

  return { kind: "remote", url: `${origin}${PROFILE_EDIT_PATH}` };
}
