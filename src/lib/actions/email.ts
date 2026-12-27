"use server";

import { requireUser } from "@/lib/auth/guard";
import {
  EMAIL_CHANGE_UNAVAILABLE_MESSAGE,
  getEmailVerificationPolicy,
  isEmailVerificationAvailable,
} from "@/lib/email/settings";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { buildVerificationEmail, sendEmail } from "@/lib/email/send";
import { createVerification } from "@/lib/email/verification";
import { guardLocalProfileWrite } from "@/lib/identity/profile-entry";
import { getSiteConfig } from "@/lib/site-settings";
import { getUserById } from "@/lib/services/users";
import { emailSchema } from "@/lib/validation/auth";

/**
 * 重发一封验证邮件 —— 用户中心那个「重新发送」按钮。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它只做「注册时那个地址」这一种
 * ══════════════════════════════════════════════════════════════════════════
 * 「换邮箱」那一种要带一个新地址，所以它在下面那个 `requestEmailChangeAction` 里 ——
 * 那条流程的前半段就在这一个文件里。
 *
 * 「找回密码」那一种更不同：它发生在**未登录**的时候，走不了 `requireUser()`，
 * 也就需要另想一遍「凭什么允许他发」。那一条不在这一笔里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 发信失败时那枚令牌已经建了
 * ══════════════════════════════════════════════════════════════════════════
 * 顺序没法反过来（令牌要先有，才拼得出链接），所以一次失败会**消耗掉一次额度**，
 * 而 60 秒冷却会让用户等一会儿才能再试。
 *
 * 没有在失败时把那枚令牌删掉，理由是那会引入一个更隐蔽的形状：删了之后
 * 「库里有一枚没发出去的令牌」变成「什么都没有」，而两者在排查时是不同的话。
 * 冷却那 60 秒是可接受的代价 —— 它不是惩罚，只是让人别在服务器抽风时连点。
 *
 * ── 未激活的用户可以调其（`allowUnactivated`）
 * 「注册时强制验证」开着时，未验证邮箱的普通用户的其它写操作都被 `requireUser()`
 * 拒绝。而重发验证信必须是例外 —— 否则一个没收到信的人连「再发一封」都做不到，
 * 该条流程就只剩「找管理员改邮箱」一条路。此为全站唯一传给该口子的动作。
 */
export async function resendEmailVerificationAction(): Promise<
  ActionResult<{ expiresAt: string }>
> {
  const auth = await requireUser("site", { allowUnactivated: true });
  if (!auth.ok) return auth;

  const user = await getUserById(auth.data.id);
  if (!user) return fail("NOT_FOUND", "账号不存在。");

  const created = await createVerification({
    userId: user.id,
    email: user.email,
    purpose: "register",
  });

  if (!created.ok) return created;

  const site = await getSiteConfig();
  const mail = buildVerificationEmail({
    siteName: site.title,
    url: `${site.url}/verify-email?token=${encodeURIComponent(created.data.token)}`,
    purpose: "register",
  });

  const sent = await sendEmail({
    to: user.email,
    subject: mail.subject,
    text: mail.text,
  });

  if (!sent.ok) return fail("UNKNOWN", sent.message);

  return ok({ expiresAt: created.data.expiresAt.toISOString() });
}

/**
 * 申请更换邮箱：先填新地址，发一封确认信过去。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这封信要发往**新**地址，不是当前那个
 * ══════════════════════════════════════════════════════════════════════════
 * 这是这一条链路上最容易写错、而且写错了**不会报错**的一处：照抄上面那个重发
 * 动作的话，`to` 会是 `user.email`（旧地址），而那封信里的链接点一下就把账号的
 * 邮箱改成新地址 —— 等于**旧邮箱的持有人可以单方面把这个账号改走**。
 *
 * 它甚至会「看起来能用」：信发出去了、链接点得动、邮箱也真的换了。唯一的区别是
 * 收信的人不对。
 *
 * ── 此刻**不**写 `users.email` ───────────────────────────────────────────
 * 写入发生在用户点开那封信之后（`/verify-email` 的 change 分支，那里调
 * `setUserEmail()`，它会连带把 `emailVerifiedAt` 清回未验证）。
 * 所以在那之前，这个账号的邮箱仍然是旧的那个 —— 他能照常用它登录。
 *
 * ── 新地址被占了怎么办：不在这里查 ──────────────────────────────────────
 * 唯一约束会在验证页那一关报出来（那一页已经有「这个邮箱已经被使用了」的分支）。
 * 在请求这一侧查的话，这个动作就变成一个「这个邮箱注册过没有」的查询接口 ——
 * 与登录那句为了防枚举必须保持通用的错误是同一条理由。这里跟着项目既有的口径：
 * 让约束报错，而不是提前告诉谁哪个地址空着。
 */
export async function requestEmailChangeAction(input: {
  email: string;
}): Promise<ActionResult<{ email: string; expiresAt: string }>> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  /*
    更改邮箱在无可用发信配置时不提供，而不是「改了但不发验证信」。

    改邮箱是账号接管最常用的第一步：换成攻击者的地址，再走找回密码把账号拿走。
    没有验证的邮箱变更，给了任何一条被盗会话一个永久接管账号的方法。所以关着时
    唯一诚实的语义是「没有这条路」，而不是「有路但少一道闸」。

    判据是两条一起成立：`security.email.verifyOnChange` 开着，并且发信服务器
    配得齐（见 `isEmailVerificationAvailable()`）。只看开关的话，SMTP 一项也没配时
    该动作会走到发信一步才失败，而用户已经点过一次按钮、界面上无任何变化 ——
    与「此功能当前未启用」相比，该形态更难归因。

    这一条与前台是同一条口径：前台读同一个 policy 决定渲不渲染那个入口，而这里
    是第二道 —— 构造一次请求就能绕开界面。
  */
  const policy = await getEmailVerificationPolicy();

  if (!(await isEmailVerificationAvailable(policy.onChange))) {
    return fail("FORBIDDEN", EMAIL_CHANGE_UNAVAILABLE_MESSAGE);
  }

  /*
    ⚠️ 从站上这条路也关掉。

    邮箱在从站是**身份中心下发的标识**的一部分（JIT 建号时从远端带过来），本地单方面
    改掉它会让两边说的不是同一个地址 —— 而同一条判据对档案那几个字段也成立。

    如果站长认为从站在本地管理自己的邮箱是有意义的，去掉这三行即可；那是一个可以
    单独决定的事，不是这个功能的前提。
  */
  const guard = await guardLocalProfileWrite();
  if (!guard.ok) return guard.result;

  const parsed = emailSchema.safeParse(input.email);
  if (!parsed.success) {
    return fail("VALIDATION", "请修正标出的字段。", {
      email: [parsed.error.issues[0]?.message ?? "邮箱格式不正确。"],
    });
  }

  const nextEmail = parsed.data;
  const user = await getUserById(auth.data.id);
  if (!user) return fail("NOT_FOUND", "账号不存在。");

  /*
    与当前地址相同：直接回成功，不发信。

    幂等是次要的，主要是省一封信与一次额度 —— 那个每日上限是按邮箱计的，用户
    在同一个地址上反复点「发送确认信」会把额度耗在一个什么都不会发生的动作上。
  */
  if (nextEmail === user.email.toLowerCase()) {
    return ok({ email: user.email, expiresAt: new Date().toISOString() });
  }

  const created = await createVerification({
    userId: user.id,
    email: nextEmail,
    purpose: "change",
  });

  if (!created.ok) return created;

  const site = await getSiteConfig();
  const mail = buildVerificationEmail({
    siteName: site.title,
    url: `${site.url}/verify-email?token=${encodeURIComponent(created.data.token)}`,
    purpose: "change",
  });

  const sent = await sendEmail({
    to: nextEmail,
    subject: mail.subject,
    text: mail.text,
  });

  if (!sent.ok) return fail("UNKNOWN", sent.message);

  return ok({
    email: nextEmail,
    expiresAt: created.data.expiresAt.toISOString(),
  });
}
