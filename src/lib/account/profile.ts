import "server-only";

import { getCurrentUser } from "@/lib/auth/session";
import {
  getProfileVisibilityByUid,
  getUserByUid,
  type ProfileVisibility,
} from "@/lib/services/users";
import type { UserGender, UserRole } from "@/lib/db/schema";

/*
  用户中心与「用户模块」之间的那道口子。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 为什么页面不直接吃 `getUserByUid()` 的返回值
  ══════════════════════════════════════════════════════════════════════════
  那个函数返回的是 **`users` 表的原始行** —— 里面有 `passwordHash`、`email`、
  `ssoId`、`status`、`bindingDeadline`…… 而用户中心的页面真正要用的只有几个字段。

  直接吃原始行有两个后果，都不是今天会疼、但都会在某一天疼：

  1. **用户的内部结构一改，我的页面就塌。** 站主给的口径是「用户模块内部怎么改
     不能影响外部怎么调用」—— 而「外部直接读内部的行」正是让那句话失效的写法。
  2. **敏感字段会顺着 props 往外走。** 今天都在服务端、没漏；但一个 `<Client>`
     组件多接一个 prop，`passwordHash` 就跟着过去了，而**没有任何东西会报错**。

  所以这里把「用户中心需要什么」写成一个**窄接口**：`AccountProfile`。
  它是这一层与用户模块之间的**唯一接缝** —— 那边改结构，坏也只坏在这个文件里。

  📌 这不是「再包一层服务」。它是**一个投影 + 一个判据**，几十行。
  用户中心要的要是再多几样，往 `AccountProfile` 上加字段，而不是去 import `User`。
*/

/** 用户中心渲染一个人时**真正需要的**那几个字段。 */
export type AccountProfile = {
  /** 对外编号 —— 地址里那个数字。 */
  uid: number;
  /**
   * iCerya ID，也就是登录用的那个 `username`。
   *
   * ⚠️ 它可以改（每 12 个月一次），所以**不要拿它当键** —— 主页的地址用的是
   * `uid`。这一条在 `schema.ts` 的 `ssoId` 那段注释里写着，这里再提一次是因为
   * 前台很容易顺手拿 `username` 去拼一个链接，而那种链接会在用户改名之后失效。
   */
  username: string;
  /** 上一次改 iCerya ID 的时刻。`null` = 没改过，随时可以改。 */
  usernameChangedAt: Date | null;
  nickname: string;
  avatarUrl: string | null;
  role: UserRole;
  createdAt: Date;

  /*
    公开档案那七个字段。

    ⚠️ 它们跟着**公开**档案一起出，所以调用方拿到 `AccountProfile` 时就已经能画
    那张主页了 —— 不必再为它们开一条取数。而这也是为什么 `getOwnAccountDetails()`
    里没有它们：那一份只放「只有本人能看」的东西（邮箱与验证状态），两处的边界
    不是「谁用」，是「谁能看」。
  */
  signature: string | null;
  gender: UserGender;
  genderCustom: string | null;
  websiteName: string | null;
  websiteUrl: string | null;
  githubUsername: string | null;
  discordId: string | null;
  /**
   * 他主页上那两块公不公开。
   *
   * ⚠️ **它不是一条保密承诺。** 关掉之后那些评论仍然在各自的文章页上公开可读
   * —— 变的只是主页上要不要把它们列出来。所以它跟着公开档案一起取，不必单独
   * 加一道判据。见 `schema.ts` 里那两列的注释。
   */
  visibility: ProfileVisibility;
};

/**
 * 看这个页面的人是谁 —— **只取判断「能不能看私密项」要用的两个字段**。
 *
 * `null` = 未登录。公开档案页对未登录者是开放的，所以这个类型必须允许 null，
 * 不能拿 `requireUser()` 顶替（那个会把人挡在门外）。
 */
export type AccountViewer = {
  uid: number;
  role: UserRole;
} | null;

export async function getAccountProfile(
  uid: number,
): Promise<AccountProfile | null> {
  const user = await getUserByUid(uid);

  if (!user) return null;

  /*
    ⚠️ 两个开关与档案**分开取**，虽然它们在同一张表上。

    `getUserByUid` 返回的是整行，直接用 `user.showCommentsOnProfile` 也行 ——
    但那样这一页就与「那一行有哪些列」绑在一起了，而 `AccountProfile` 存在的全部
    意义正是**不**绑。走那个按 uid 取的读函数，将来开关挪到别处（比如一张用户偏好表）
    时，这一页一个字都不用改。
  */
  const visibility = await getProfileVisibilityByUid(uid);

  return {
    uid: user.uid,
    username: user.username,
    usernameChangedAt: user.usernameChangedAt,
    nickname: user.nickname,
    avatarUrl: user.avatarUrl,
    role: user.role,
    createdAt: user.createdAt,
    signature: user.signature,
    gender: user.gender,
    genderCustom: user.genderCustom,
    websiteName: user.websiteName,
    websiteUrl: user.websiteUrl,
    githubUsername: user.githubUsername,
    discordId: user.discordId,
    visibility: visibility ?? { comments: true, likes: true },
  };
}

export async function getAccountViewer(): Promise<AccountViewer> {
  const user = await getCurrentUser("site");

  if (!user) return null;

  return { uid: user.uid, role: user.role };
}

/**
 * 只有本人能看到的那几样。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 它**不收 uid** —— 这是这一份数据的全部要点
 * ══════════════════════════════════════════════════════════════════════════
 * `email` 与 `email_verified_at` 只有本人该看到。而「只有本人」不靠调用方记得传对自己
 * 的 id：那个函数**在结构上做不到**读别人，它的身份只能来自会话。
 *
 * 与 `AccountProfile` 分开、而不是往那个类型上加两个字段：那份投影是公开主页与
 * 设置页**共用**的（`getAccountProfile(uid)` 收一个任意的 uid），把邮箱塞进去，
 * 等于给一个可以按 uid 取的东西顺手加上「也能读到别人的邮箱」。
 *
 * 邮箱可以是 `null` —— 联邦登录建出来的账号没有本地邮箱。
 */
export type OwnAccountDetails = {
  email: string | null;
  /** `null` = 没验过。见 `schema.ts` 那一列上「为什么存时刻而不是布尔」那段。 */
  emailVerifiedAt: Date | null;
};

export async function getOwnAccountDetails(): Promise<OwnAccountDetails | null> {
  const user = await getCurrentUser("site");

  if (!user) return null;

  return { email: user.email, emailVerifiedAt: user.emailVerifiedAt };
}
