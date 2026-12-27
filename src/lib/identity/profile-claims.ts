/**
 * `profile` scope 下面那几个 claim —— **一处实现，两个端点共用**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么必须是一处
 * ══════════════════════════════════════════════════════════════════════════
 * userinfo 端点与 ID Token 的签发**逐字是同一条规矩**（那个端点的注释里写着一句
 * 「字段跟着 scope 走，多给一个就是权限提升」）。两份各写一遍的话，它们会在某一天
 * 分叉 —— 而分叉的表现是「同一个应用从 ID Token 里读到的资料与从 userinfo 读到的
 * 不一致」，那件事没有任何报错，只是两边说的不是同一个人。
 *
 * 所以这里把「一个人 → 几个 claim」这段映射收成一份纯函数。它不是服务层（不查库、
 * 不碰请求），两个端点各自把自己手上的 `IdentityProfile` 喂进来。
 *
 * ⚠️ 它是一个**纯函数**，所以「保密那一档发不发 claim」这类判据能被探针喂任意输入地
 * 验 —— 那是这个文件存在的第二个理由。
 */

/** 一个人在这几个 claim 上的取值。键名是 OIDC 定死的，不随本站的叫法变。 */
export type ProfileClaims = {
  name?: string;
  preferred_username?: string;
  picture?: string;
  gender?: string;
  website?: string;
  /** 资料最后更新时间，Unix 秒。OIDC Core 5.1 的 `updated_at`。 */
  updated_at?: number;
};

/** `email` scope 下的两个 claim。 */
export type EmailClaims = {
  email: string;
  /** 邮箱是否已验证。未验证的邮箱不该被接入方当成已验证的用。 */
  email_verified: boolean;
};

/**
 * 组装 claim 时需要的外部信息。
 *
 * `issuer` 用来把站内相对地址补成绝对地址：OIDC 的 `picture` 与 `website` 都要求
 * 是接入方能解析的地址，而本站上传的头像在库里存的是 `/uploads/avatars/…`。
 */
export type DisclosableMembershipTierClaim = {
  slug: string;
  name: string;
  badge_label: string;
  expires_at: number | null;
};

export type ClaimAssemblyOptions = {
  membershipTiers?: readonly DisclosableMembershipTierClaim[];
  issuer: string | null;
};

/**
 * 站内相对地址转绝对地址。
 *
 * 已经是 http(s) 的原样返回；无 issuer 时也原样返回 —— 补不出来时保留相对值，
 * 比一条都不发要好：接入方至少还能猜出本站地址，而缺字段则无从下手。
 */
export function absoluteClaimUrl(value: string, issuer: string | null): string {
  if (/^https?:\/\//i.test(value)) return value;
  if (issuer === null) return value;

  try {
    return new URL(value, issuer).href;
  } catch {
    // issuer 本身不成形时保留原值，不为一个补不上的前缀让端点整体失败。
    return value;
  }
}

/**
 * 性别：本站的四个取值 → OIDC 的 `gender`。
 *
 * ⚠️ **「保密」映射成 `undefined`，也就是整个键都不出现**，而不是发 `"undisclosed"`。
 *
 * OIDC 里 claim 缺席就是「没有这个信息」，而**发出去的任何值都会被接入方当成一个
 * 真值渲染出来** —— 一个照着 `gender` 画图标的应用会把「保密」画成第三种类别，
 * 而那与本人选择不说是两回事。
 *
 * 「自我性别认同」映射成 `"other"`：那是 OIDC Core 5.4 给的档位（不在 female 与
 * male 之内），而用户自己写的那段文本**不发** —— 它没有标准 claim 名，而且它是本人
 * 的一句话，不是要交给每个接入方去解析的枚举值。
 */
function genderClaim(gender: string): string | undefined {
  switch (gender) {
    case "male":
      return "male";
    case "female":
      return "female";
    case "self_described":
      return "other";
    default:
      // `undisclosed`，以及任何将来加的档 —— 认不出的档一律不发，那是保守的方向。
      return undefined;
  }
}

export function profileClaimsOf(
  profile: {
    nickname: string;
    username: string;
    avatarUrl: string | null;
    gender: string;
    websiteUrl: string | null;
    updatedAt: Date;
  },
  options: ClaimAssemblyOptions,
): ProfileClaims {
  return {
    /*
      ⚠️ `preferred_username` 现在**会变**了（iCerya ID 每 12 个月可以改一次）。

      标准里它是「这个人在本站最常用的名字」，而 OIDC 明确要求**认人用 `sub`**。
      这一条本来就在 `userinfo` 端点文件头写着（`sub` 取 `sso_id` 而不是 uid 或
      username），这里再提一次是因为它从「一直不变」变成了「会变」—— 拿它当键的
      接入方会在某一次改名之后把同一个人认成两个人。
    */
    name: profile.nickname,
    preferred_username: profile.username,
    /*
      picture 与 website 都过 absoluteClaimUrl：库里存的是站内路径，而 OIDC 要求
      claim 值是可解析地址。2026-10-15 之前此处原样发相对路径，第三方客户端拿到的
      是一个以 /uploads/ 开头的串 —— 客户端按自身站点去解析，自然取不到图。

      另一种同样常见的情形：`users.avatar_url` 为 null 时 picture 一条都不发
      （见下面的三元）。接入方不要把该字段当成一定存在 —— 缺席的语义是「此人未设
      头像」，不是「本站不传头像」；而「取不到图」与「头像缺席」在界面上长得
      一样，排查时先确认该列是否有值。
    */
    ...(profile.avatarUrl !== null
      ? { picture: absoluteClaimUrl(profile.avatarUrl, options.issuer) }
      : {}),
    ...(genderClaim(profile.gender) !== undefined
      ? { gender: genderClaim(profile.gender) }
      : {}),
    ...(profile.websiteUrl !== null
      ? { website: absoluteClaimUrl(profile.websiteUrl, options.issuer) }
      : {}),
    updated_at: Math.floor(profile.updatedAt.getTime() / 1000),
  };
}

/**
 * `email` scope 的两个 claim —— 与 `profileClaimsOf` 同一套分工，一处实现两端点共用。
 *
 * `email_verified` 从 `users.email_verified_at` 来。接入方拿未验证的邮箱当已验证的用，
 * 是一次真实的接管面（他人可先注册一个别人的邮箱，再用该邮箱走找回密码）。
 */
export function emailClaimsOf(profile: {
  email: string;
  emailVerifiedAt: Date | null;
}): EmailClaims {
  return {
    email: profile.email,
    email_verified: profile.emailVerifiedAt !== null,
  };
}

/**
 * 按 scope 组装两个端点共用的 claim。
 *
 *
 *  为何 sub 也在该函数里
 *
 * sub 取 sso_id，而 userinfo 与 ID Token 必须给出同一个值，否则资源服务器
 * 没法把两边对到同一个人身上。把 scope 判断与 `sub` 收在同一个函数里，「哪个 scope
 * 给哪些字段」就只有一处 —— 端点各自只负责把手上已备的 profile 与 scope 递进来。
 *
 * 端点侧不要再各自写一遍 scopes.includes(...)：两份判据会分叉，而分叉的
 * 表现是权限提升或字段不一致，两种都不报错。
 */
export function claimsForScopes(
  profile: {
    ssoId: string;
    nickname: string;
    username: string;
    avatarUrl: string | null;
    gender: string;
    websiteUrl: string | null;
    updatedAt: Date;
    email: string;
    emailVerifiedAt: Date | null;
  },
  scopes: readonly string[],
  options: ClaimAssemblyOptions,
): { sub: string } & Record<string, unknown> {
  const claims: Record<string, unknown> = { sub: profile.ssoId };

  if (scopes.includes("profile")) {
    Object.assign(claims, profileClaimsOf(profile, options));
  }

  if (scopes.includes("email")) {
    Object.assign(claims, emailClaimsOf(profile));
  }

  return claims as { sub: string } & Record<string, unknown>;
}
