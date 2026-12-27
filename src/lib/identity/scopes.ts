import "server-only";

/*
  scope 的注册表。

  ══════════════════════════════════════════════════════════════════════════
  为什么它是一份代码，而不是一张表
  ══════════════════════════════════════════════════════════════════════════

  雪梨在控制台那条提议里倾向建 `identity_scopes` 表（迁移），理由是
  「要在 jsonb 里回答『这个 scope 有没人在用』很难写，而删除前必须能问」。
  那个顾虑本身是对的 —— 但它在**正确的形态**下不存在。

  **scope 的语义由服务端代码决定，不是一个字符串标签。**

  `openid` 意味着「给我一个身份标识」、`profile` 意味着「给我昵称头像」——
  那是**代码行为**，是端点真的会去读哪些字段。站长在后台建一个 `admin` scope，
  同意页会告诉用户「这个应用想要 admin 权限」，而**没有任何代码检查它** ——
  那是一个**空承诺**，比没有这个页面更坏：它让用户以为自己拒绝掉了什么。

  所以这里跟 `lib/settings/registry.ts` 是同一种东西：一份**代码里的**注册表，
  改它要动代码、要重新部署。

  ── 由此推出来的两件事 ────────────────────────────────────────────────────
  1. **没有 createScope / deleteScope。** 「删除前必须能问有没有人在用」这个问题
     不会出现 —— scope 不可删。
  2. 控制台那一页是**只读**的。它展示这个列表 + 每个 scope 被哪些应用在用
     （`scopeUsage()`），而不是一个可编辑的表单。

  ⚠️ 加一个 scope 时，**必须同时在端点里实现它的行为**。只加这一条的话，
  它会出现在同意页上、被写进令牌的 `scopes`，而没有任何一个端点会因为多了它
  而多给哪怕一个字段 —— 那就是上面说的空承诺。
*/

export type IdentityScopeDef = {
  /** 出现在 `scope` 参数里的那个标识。 */
  id: string;
  /** 同意页上给用户看的一句话。**用第二人称**（「你的昵称与头像」）。 */
  label: string;
  /** 展开说明。用户点「它到底要什么」时看到的东西。 */
  description: string;
  /** 同意页上默认勾选吗。 */
  defaultGranted: boolean;
  /** 敏感权限：同意页上换一种视觉，并且**不默认勾选**。 */
  sensitive: boolean;
  sortOrder: number;
};

/**
 * 支持的 scope。
 *
 * 对齐 OIDC 的标准四个，没有自定义 scope —— 自定义的那些要真的有用，
 * 得先有读取它们的端点，而那属于「将来」。
 */
export const IDENTITY_SCOPES = [
  {
    id: "openid",
    label: "验证你的身份",
    description:
      "让此应用知道你的身份。它将获取一个仅在本站有效的用户标识，不包含你的邮箱或昵称。",
    defaultGranted: true,
    sensitive: false,
    sortOrder: 1,
  },
  {
    id: "profile",
    /*
      ⚠️ 这个 scope 的**语义变宽了**（2026-09-19），文案必须跟着变。

      原来是「昵称与头像」，现在还会带上个人网站与性别 —— 那两个是 OIDC Core 5.4
      里 `profile` 本来就包含的标准 claim，所以是按标准用而不是自定义扩展。

      但同意页上那句话是**用户据以做决定的唯一依据**。scope 多给两样而文案不动，
      等于让他在不知情的情况下同意了更宽的一次授权 —— 那正是这个文件头部那段
      「一个空承诺比没有这个页面更坏」要防的形状，方向反过来而已。
    */
    label: "你的公开资料",
    description: "让此应用显示你的昵称、头像、个人网站、性别，以及资料最后更新的时间。",
    defaultGranted: true,
    sensitive: false,
    sortOrder: 2,
  },
  {
    id: "email",
    label: "你的 Email 地址",
    /*
      2026-10-15：本 scope 多给一个 email_verified（邮箱是否已验证）。取值来自
      `users.email_verified_at`，是 OIDC Core 5.4 里 `email` 本来就包含的标准 claim。
      同上一条：多给东西就要说，同意页该句话是用户做决定的唯一依据。
    */
    description:
      "让此应用获取到你的 Email 地址以及该地址是否验证过。此应用可能向该地址发送邮件。",
    defaultGranted: true,
    sensitive: false,
    sortOrder: 3,
  },
  {
    id: "offline_access",
    label: "在你离线时继续访问",
    description:
      "让此应用在你离开后仍能代表你访问。它将获取可长期续期的凭据，直至你在本站撤销授权。",
    defaultGranted: false,
    sensitive: true,
    sortOrder: 4,
  },
] as const satisfies readonly IdentityScopeDef[];

/** 按 `sortOrder` 排好的全部 scope。**这是唯一的读取入口。** */
export function listScopes(): readonly IdentityScopeDef[] {
  return IDENTITY_SCOPES;
}

export function scopeById(id: string): IdentityScopeDef | null {
  return IDENTITY_SCOPES.find((scope) => scope.id === id) ?? null;
}

/** 全部已知的 scope id。给「请求的 scope 都在支持范围内吗」这类判断用。 */
export function knownScopeIds(): readonly string[] {
  return IDENTITY_SCOPES.map((scope) => scope.id);
}

/**
 * 这些 scope id 里有没有**不认识的**。
 *
 * 与 `oauth/scope.ts` 的 `disallowedScopes` 是两件事，别混：
 *   - 那个问的是「这个应用被允许要这些吗」（按 client 的 `allowed_scopes`）
 *   - 这个问的是「本站支持这些吗」（按注册表）
 *
 * 两者都要过。只查前者的话，一个应用可以请求一个本站根本不支持的 scope，
 * 而它会**静默地什么都不做** —— 接入方以为自己拿到了，直到某个字段是 undefined。
 */
export function unknownScopeIds(requested: readonly string[]): string[] {
  const known = new Set(knownScopeIds());
  return requested.filter((id) => !known.has(id));
}

/** 同意页上默认勾选的那些。 */
export function defaultGrantedScopeIds(): string[] {
  return IDENTITY_SCOPES.filter((scope) => scope.defaultGranted).map(
    (scope) => scope.id,
  );
}
