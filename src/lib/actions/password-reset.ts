"use server";

import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";

import { PASSWORD_MISMATCH_MESSAGE } from "@/lib/auth/password-constants";
import { revokeUserSessions } from "@/lib/auth/session";
import {
  PASSWORD_RESET_UNAVAILABLE_MESSAGE,
  RECOVERY_IDENTITY_KEY_UNAVAILABLE_MESSAGE,
  RECOVERY_RESEND_DISABLED_MESSAGE,
  getEmailVerificationPolicy,
  getPasswordRecoveryPolicy,
  isEmailVerificationAvailable,
  type PasswordRecoveryPolicy,
  type RecoveryVerifyMethod,
} from "@/lib/email/settings";
import {
  checkRecoveryCode,
  consumeRecoveryTicket,
  createRecoveryCode,
  createRecoveryTicket,
  prepareRecoveryCodeResend,
  type RecoveryCodeResend,
} from "@/lib/email/recovery";
import {
  buildRecoveryCodeEmail,
  buildVerificationEmail,
  sendEmail,
} from "@/lib/email/send";
import {
  consumeVerification,
  createVerification,
} from "@/lib/email/verification";
import { fail, ok, type ActionResult, type FieldErrors } from "@/lib/errors";
import {
  finishRecoveryIdentityKey,
  readRelyingParty,
  startRecoveryIdentityKeyFor,
} from "@/lib/identity/mfa";
import { screenAction } from "@/lib/security/challenge-runner";
import { findUserByLogin, setPasswordBySelf } from "@/lib/services/users";
import { getSiteConfig } from "@/lib/site-settings";
import { emailSchema, passwordSchema, usernameSchema } from "@/lib/validation/auth";
import { z } from "zod";

/**
 * 找回密码 —— 这条链路唯一一处没有会话的地方。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它的形状与别的入口都不同，三处
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**没有 `requireUser()`。** 来找回密码的人正是登不进来的人。所以他身上唯一的
 *     凭据是「能收到那个邮箱的信」—— 这条链路上所有安全的重量都压在那一点上。
 *
 * 二、**走两道动作，而不是一道。** 申请那一下只发信（`requestPasswordResetAction`），
 *     真正改口令发生在 `resetPasswordWithTokenAction` 里，而那一步要**再带一次**
 *     人机验证 —— 两处之间隔着用户去收信的那几分钟，中间那次会话状态不该被信任。
 *
 * 三、**令牌在提交新口令时才核销。** 这一条是 `/verify-email` 那个页面不能用在这里
 *     的原因：它在 GET 的时候写库，而邮件扫描器与链接预取会先 GET 一下 ——
 *     那样令牌就烧掉了，用户点开自己的邮件会看到「这个链接已经用过了」。
 *     所以 reset 的信指向 `/reset-password`，那一页在 GET 时只渲染表单。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 申请那一步**不告诉**你这个账号在不在
 * ══════════════════════════════════════════════════════════════════════════
 * 找不到人时返回值与找到时逐字相同。分开的话，这个动作就成了一个「这个邮箱注册过
 * 没有」的查询接口 —— 与登录那句为了防枚举必须保持通用的「用户名或密码不正确」
 * 是同一条理由。
 *
 * 代价是用户填错地址时不会当场知道。那是可接受的：他会收不到信，而那与他填对了
 * 但邮件被拦是同一件需要他改做的事（换一个地址再试）。
 */

/**
 * 第一步：申请一封重置邮件。
 *
 * 表单只要一个字段 `identifier`（用户名或邮箱，与登录页同一个口径）。
 *
 * 无可用发信配置时不提供此路径。
 * 判据是两条一起成立：`security.email.verifyOnReset` 开着，并且发信服务器配得齐
 * （见 `isEmailVerificationAvailable()`）。出厂状态下两条都不成立，因此该动作一律拒绝。
 *
 * 只看开关不够：开关写着「已启用」而 SMTP 一项也未配置时，界面照常渲染、用户每一步
 * 都能点，而信一封也发不出去 —— 「界面能正常交互、邮件实际发不出去」正是要避免的形态。
 * 缺少邮箱验证就无法证明「邮箱属于该账号」，而该路径的可信依据只有邮箱验证 ——
 * 宁可无此路径，也不能有一条谁都能改别人口令的路。
 *
 * ⚠️ 这一条在**服务端**判，不能靠前台藏入口：界面当然也要读同一个策略决定渲不渲染
 * 那个链接，但构造一次请求就能绕开界面。
 */
export async function requestPasswordResetAction(
  _prev: ActionResult<{ sent: true }> | null,
  formData: FormData,
): Promise<ActionResult<{ sent: true }>> {
  const policy = await getEmailVerificationPolicy();

  if (!(await isEmailVerificationAvailable(policy.onReset))) {
    return fail("FORBIDDEN", PASSWORD_RESET_UNAVAILABLE_MESSAGE);
  }

  const gate = await screenAction("auth.passwordReset", formData);
  if (!gate.ok) return gate.failure;

  const identifier = String(formData.get("identifier") ?? "").trim();

  /*
    ⚠️ 从这里往下，**返回值与「这个人存不存在」无关**。

    所以每一处提前返回都要走同一个出口 —— 见这个函数结尾那段注释。
  */
  const user = identifier === "" ? null : await findUserByLogin(identifier);

  if (user) {
    const created = await createVerification({
      userId: user.id,
      email: user.email,
      purpose: "reset",
    });

    /*
      限流失败（60 秒冷却、每日 5 封）时**不告诉用户是哪一种**。

      说「刚发过，请等 60 秒」的话，一个知道对方邮箱的人就能靠它判断「这封信
      刚刚被发出过」—— 而那说明账号主正站在重置页上。这不是一条需要堵的大口子，
      但也没有理由开它：一律回同一个成功。
    */
    if (created.ok) {
      const site = await getSiteConfig();
      const mail = buildVerificationEmail({
        siteName: site.title,
        url: `${site.url}/reset-password?token=${encodeURIComponent(created.data.token)}`,
        purpose: "reset",
      });

      /*
        发信失败也吞掉。

        用户看到的那句话是「如果这个邮箱是一个账号的地址，我们已经发了一封信过去
        请注意查收」—— 那句话在发信失败时**不成立**，但把失败暴露出来同样会泄露
        「这个账号存在」（同一个 identifier 换个不存在的地址就不会有那条错误）。
        排查这一类失败看服务端日志，不看用户的界面。
      */
      await sendEmail({
        to: user.email,
        subject: mail.subject,
        text: mail.text,
      });
    }
  }

  /*
    ⚠️ 唯一的出口，而且它与上面那些分支没有关系。

    任何一条提前返回（人机验证失败那一条除外，它本身就是一道公开的门）都会让它
    变成一个探测接口。所以这里只有一句 `ok`。
  */
  return ok({ sent: true });
}

/**
 * 第二步：拿那枚令牌提交新口令。
 *
 * 表单要两个字段：`token`（从地址栏读出来交给表单）与 `password`。
 *
 * ── 口令改完之后**撤掉那个人的全部会话** ────────────────────────────────
 * 与管理员重置口令那一条逐字同一条理由：改了口令就断掉所有设备、两个 scope 上的
 * 登录。这既是标准做法，也是用户来重置口令时通常期待发生的事。
 *
 * ⚠️ 这一下在 **action 层**，不在服务层 —— `lib/services/users.ts` 一旦 import
 * `lib/auth/session.ts` 就会形成循环依赖，那条理由写在 `setPasswordByAdmin` 尾部。
 *
 * ── `userId` 只能来自令牌 ───────────────────────────────────────────────
 * 表单里没有、也不该有这个字段。这一条链路上没有任何会话可以证明「你是你」，
 * 所以身份**只能**来自那枚被核销的令牌的返回值 —— 这与 `actions/account.ts` 里
 * 「userId 取自会话，不从参数来」是同一条判据。
 */
export async function resetPasswordWithTokenAction(
  _prev: ActionResult<undefined> | null,
  formData: FormData,
): Promise<ActionResult<undefined>> {
  const token = String(formData.get("token") ?? "").trim();

  if (token === "") {
    return fail("VALIDATION", "这个链接不完整。请重新申请一封重置邮件。");
  }

  /*
    人机验证也在这里做一遍。

    第一步已经做过一次，但那时与现在之间隔着用户去收信的几分钟。令牌本身是 32 字节
    随机的、猜不出来，所以这一道不是防猜，是给「有人拿着一张令牌列表在批量试」
    这件事留一个限速的地方。
  */
  const gate = await screenAction("auth.passwordReset", formData);
  if (!gate.ok) return gate.failure;

  const password = passwordSchema.safeParse(String(formData.get("password") ?? ""));

  if (!password.success) {
    return fail("VALIDATION", "请修正标出的字段。", {
      password: [password.error.issues[0]?.message ?? "口令不符合要求。"],
    });
  }

  /*
    ⚠️ **核销发生在这里，而且只发生一次。**

    `consumeVerification()` 用一条带条件的 UPDATE 抢占（`consumed_at IS NULL`），
    所以并发提交两次时只有一次能改成功 —— 那种「两个标签页各提交一次」的情形
    不会让口令被改写两遍。
  */
  const consumed = await consumeVerification(token);

  if (!consumed.ok) {
    return fail(
      "FORBIDDEN",
      consumed.reason === "expired"
        ? "这个链接已经过期了。请重新申请一封重置邮件。"
        : consumed.reason === "used"
          ? "这个链接已经用过了。请重新申请一封重置邮件。"
          : "这个链接无效。请重新申请一封重置邮件。",
    );
  }

  /*
    ⚠️ 用途要**核对**。

    一枚注册用的令牌不能拿来改口令 —— 那两种令牌长得一模一样、存在同一张表里，
    唯一的区别就是这一列。少了这一句，任何能拿到「别人注册时那封信」的人就都能
    改他的口令（而那封信可能被转存过、被同步过、留在他不再控制的邮箱里）。
  */
  if (consumed.purpose !== "reset") {
    return fail("FORBIDDEN", "这个链接无效。请重新申请一封重置邮件。");
  }

  const result = await setPasswordBySelf({
    userId: consumed.userId,
    password: password.data,
  });

  if (!result.ok) return result;

  await revokeUserSessions(consumed.userId);

  return ok(undefined);
}

/**
 * 自助找回密码：申请验证码、身份验证、设置新密码三步。
 *
 * 与邮件链接重置的关系：链接方式保留给「管理员手动帮用户重置」的场景，自助流程由
 * 用户在登不进来的状态下走完。两者共用同一张凭据表与同一套限流，靠散列前缀分开
 * （见 `lib/email/recovery.ts`）。
 *
 * 三个动作的第一步都是同一道判据：策略不可用时一律拒绝，而不是走完流程再报错。
 * 判据是 `getPasswordRecoveryPolicy().enabled`，即「开关开着 且 发信服务器配得齐」。
 *
 * 申请一步的返回值与账号是否存在无关：地址与 iCerya ID 两样都对得上才发信，而无论
 * 发没发，回执逐字相同。分开的话，该动作就成了一个「某个 iCerya ID 绑的是哪个邮箱」
 * 的探测接口。
 */

/** 身份验证与设置新密码两句共用的失败文案，写在类型旁边，免得两处措辞不一致。 */
const RECOVERY_CODE_REJECTED = "验证码不正确或已过期。";
const RECOVERY_TICKET_REJECTED = "验证已过期，请重新申请验证码。";

/** 把 zod 的字段错误转成 ActionResult 的形状，跳过无消息的字段。 */
function fieldErrorsOf(error: z.ZodError): FieldErrors {
  const flattened = z.flattenError(error);
  const result: FieldErrors = {};

  for (const [key, messages] of Object.entries(flattened.fieldErrors)) {
    if (Array.isArray(messages) && messages.length > 0) {
      result[key] = messages.map(String);
    }
  }

  return result;
}

/** 验证码是定长数字，长度由设置项决定，所以校验规则每次现拼。 */
function recoveryCodeSchema(length: number) {
  return z
    .string()
    .trim()
    .regex(
      new RegExp(`^\\d{${length}}$`),
      `请输入邮件中的 ${length} 位验证码。`,
    );
}

export type RecoveryCodeRequest = {
  sent: true;
  /** 验证码位数，供界面渲染对应长度的输入框。 */
  codeLength: number;
  expiresInSeconds: number;
};

/**
 * 第一步：把验证码发到账号的邮箱。
 *
 * 表单字段：`email` 与 `username`（iCerya ID）。
 */
export async function requestRecoveryCodeAction(
  _prev: ActionResult<RecoveryCodeRequest> | null,
  formData: FormData,
): Promise<ActionResult<RecoveryCodeRequest>> {
  const policy = await getPasswordRecoveryPolicy();

  if (!policy.enabled) {
    return fail("FORBIDDEN", PASSWORD_RESET_UNAVAILABLE_MESSAGE);
  }

  const gate = await screenAction("auth.passwordReset", formData);
  if (!gate.ok) return gate.failure;

  const parsed = z
    .object({ email: emailSchema, username: usernameSchema })
    .safeParse({
      email: String(formData.get("email") ?? ""),
      username: String(formData.get("username") ?? ""),
    });

  if (!parsed.success) {
    return fail("VALIDATION", "请修正标出的字段。", fieldErrorsOf(parsed.error));
  }

  const { email, username } = parsed.data;

  /*
    自此往下，返回值与账号是否存在无关 —— 每一处提前返回都要走同一个出口，也就是
    函数结尾的 ok。发信失败同样吞掉：把失败暴露出来会泄露账号是否存在（同一个
    iCerya ID 换一个不存在的地址就不会有该错误）。排查发信失败看服务端日志。
  */
  const user = await findUserByLogin(username);
  const matched = user && user.email.toLowerCase() === email ? user : null;

  if (matched) {
    const created = await createRecoveryCode({
      userId: matched.id,
      email,
      codeLength: policy.codeLength,
      ttlSeconds: policy.codeTtlSeconds,
    });

    if (created.ok) {
      const site = await getSiteConfig();
      const mail = buildRecoveryCodeEmail({
        siteName: site.title,
        code: created.data.code,
        ttlSeconds: policy.codeTtlSeconds,
      });

      await sendEmail({ to: email, subject: mail.subject, text: mail.text });
    }
  }

  return ok({
    sent: true,
    codeLength: policy.codeLength,
    expiresInSeconds: policy.codeTtlSeconds,
  });
}

/*
  重发回执的形状与构造点都在 `lib/email/recovery.ts`：回执由
  `recoveryCodeResendReceipt()` 一处构造，匹配与不匹配两条路共用同一构造点。
  此处只把类型再导出一次，界面侧的既有引用路径不变。
*/
export type { RecoveryCodeResend };

/**
 * 第二步的补充动作：重新发送验证码。
 *
 * 表单字段：`email`、`username`，以及与该流程其余动作同一套人机验证字段。
 * 人机验证 token 一次性，本次提交要带一套新控件（见 security/turnstile-widget.tsx）。
 *
 * 与首发的差别只有冷却
 *
 * 首发走 60 秒通用冷却。重发改用设置里的「邮箱验证码重发间隔」（出厂 30 秒）：
 *
 * - 取更严的一侧（即继续用 60 秒）的话，间隔设成 30 秒永远不生效，站主把间隔调到
 *   90 秒也不会有区别，该项就成了假开关。
 * - 取代之后，本链路上「两次发信之间等多久」只剩一个数：设置里的间隔。
 *   每日 5 封上限仍由 checkSendAllowed() 一处判，与链接链路共用同一张表的计数。
 *
 * 关闭「验证码重发限制」时不提供重发：界面不摆按钮，服务端回一句拒绝。
 *
 * 防枚举
 *
 * 账号不存在或地址对不上时不发信，但返回与发成功逐字相同的形状（含两个数字），
 * 因此响应里读不出账号是否存在。数字按「本次已发出」推算，真实计数以库为准；
 * 下一封是否真的发出，取决于该地址在库里的发送记录。
 */
export async function resendRecoveryCodeAction(
  _prev: ActionResult<RecoveryCodeResend> | null,
  formData: FormData,
): Promise<ActionResult<RecoveryCodeResend>> {
  const policy = await getPasswordRecoveryPolicy();

  if (!policy.enabled) {
    return fail("FORBIDDEN", PASSWORD_RESET_UNAVAILABLE_MESSAGE);
  }

  if (!policy.resend.enabled) {
    return fail("FORBIDDEN", RECOVERY_RESEND_DISABLED_MESSAGE);
  }

  const gate = await screenAction("auth.passwordReset", formData);
  if (!gate.ok) return gate.failure;

  const parsed = z
    .object({ email: emailSchema, username: usernameSchema })
    .safeParse({
      email: String(formData.get("email") ?? ""),
      username: String(formData.get("username") ?? ""),
    });

  if (!parsed.success) {
    return fail("VALIDATION", "请修正标出的字段。", fieldErrorsOf(parsed.error));
  }

  const { email, username } = parsed.data;

  const user = await findUserByLogin(username);
  const matched = user && user.email.toLowerCase() === email ? user : null;

  /*
    两条路都走同一个构造点：是否真的发一枚由 `matchedUserId` 决定，回执由
    `prepareRecoveryCodeResend()` 从同一个 gate 构造。账号定位不到时不写发送记录，
    回执与真发成功一支逐字相同，本动作因此不成「某地址是否注册过」的探测接口。
  */
  const prepared = await prepareRecoveryCodeResend({
    policy,
    email,
    matchedUserId: matched?.id ?? null,
  });

  if (prepared.code !== null) {
    const site = await getSiteConfig();
    const mail = buildRecoveryCodeEmail({
      siteName: site.title,
      code: prepared.code,
      ttlSeconds: policy.codeTtlSeconds,
    });

    await sendEmail({ to: email, subject: mail.subject, text: mail.text });
  }

  return ok(prepared.receipt);
}

export type RecoveryCodeVerification = {
  verified: true;
  /** 设置新密码一步的凭据。一次性，有效期见 `expiresInSeconds`。 */
  ticket: string;
  expiresInSeconds: number;
};

/**
 * 「通用身份密钥」路径的两种结果。
 *
 * `available: false` 一支在三种情形下逐字相同：账号不存在、邮箱与 iCerya ID
 * 对不上、账号存在但无已注册凭据。该支不带任何与凭据有关的内容（`options`、
 * `allowCredentials`、凭据条数皆无），因为此类内容一旦出现在「不可用」的
 * 响应里，本动作就成了「某账号有无 Passkey」的查询接口。
 *
 * 附带的提示句由服务端给出，界面照读照显：两处各写一句的话，改口径时只会改到
 * 一处。站点地址未配（Passkey 全局不可用）时回的也是同一支、同一句。
 */
export type RecoveryIdentityKeyChallenge =
  | {
      available: true;
      /** 交给浏览器 `navigator.credentials.get()` 的选项。 */
      options: PublicKeyCredentialRequestOptionsJSON;
      /** 签发下来的挑战（base64url）。第二趟在 `identityKey` 里原样交回。 */
      challenge: string;
      /** 挑战有效时长（秒）。 */
      expiresInSeconds: number;
    }
  | { available: false; message: string };

/** 不可用一支的唯一出口，免得两条分支各写一句。 */
function identityKeyUnavailable(): ActionResult<RecoveryIdentityKeyChallenge> {
  return ok({
    available: false,
    message: RECOVERY_IDENTITY_KEY_UNAVAILABLE_MESSAGE,
  });
}

/**
 * 第二步之一：为「通用身份密钥」路径签发一次断言挑战。
 *
 * 表单字段：`email` 与 `username`（iCerya ID），与邮箱验证码同属一个锚点。
 *
 * 为何是一条独立的动作
 *
 * WebAuthn 中间一步（`navigator.credentials.get()`）在浏览器里执行，服务端发不了，
 * 所以断言必须分两趟：本趟把选项发下去，`verifyRecoveryCodeAction()` 一趟
 * 把响应收上来。合成一条做不到：中间隔着用户的指纹或设备选择。
 *
 * 挑战绑在谁身上
 *
 * 绑在「邮箱 + iCerya ID」对上的账号身上。该账号与断言响应里凭据的主人必须是
 * 同一个人，判据在 `finishRecoveryIdentityKey()` 里（该处写清了缺此判断的后果）。
 *
 * 防枚举
 *
 * 找不到账号、地址对不上、账号无凭据，三件事回同一个 `available: false`。
 * 只有「定位到人、且该人确有可断言的凭据」才给选项。
 */
export async function startRecoveryIdentityKeyAction(
  _prev: ActionResult<RecoveryIdentityKeyChallenge> | null,
  formData: FormData,
): Promise<ActionResult<RecoveryIdentityKeyChallenge>> {
  const policy = await getPasswordRecoveryPolicy();

  if (!policy.enabled) {
    return fail("FORBIDDEN", PASSWORD_RESET_UNAVAILABLE_MESSAGE);
  }

  /*
    站点地址未配时该方式整条用不了。回的是「不可用」一支，而不是一句
    独有的错误：界面据此把方式切回邮箱验证码，与账号级不可用同一套处理。

    该条属于站点级事实（与是哪个账号无关），所以不构成任何泄露；
    放行只是省得界面为了同一件小事分两个分支。
  */
  if (!policy.methods.includes("identity_key")) return identityKeyUnavailable();

  const gate = await screenAction("auth.passwordReset", formData);
  if (!gate.ok) return gate.failure;

  const parsed = z
    .object({ email: emailSchema, username: usernameSchema })
    .safeParse({
      email: String(formData.get("email") ?? ""),
      username: String(formData.get("username") ?? ""),
    });

  if (!parsed.success) {
    return fail("VALIDATION", "请修正标出的字段。", fieldErrorsOf(parsed.error));
  }

  const { email, username } = parsed.data;

  /* 与邮箱验证码同一个定位判据：用户名对得上，且地址就是账号的地址。 */
  const user = await findUserByLogin(username);
  const matched = user && user.email.toLowerCase() === email ? user : null;

  /*
    不可用的四种情形只走 `identityKeyUnavailable()` 单一出口：
    账号不存在、地址与 iCerya ID 对不上、账号无已注册凭据、站点地址未配。
    形状逐字相同、且不带任何与凭据有关的内容。本动作因此不是
    「某账号有无 Passkey」的查询接口。判据在
    `startRecoveryIdentityKeyFor()` 一处，探针钉的正是该函数。
  */
  const started = await startRecoveryIdentityKeyFor({
    rp: await readRelyingParty(),
    matchedUserId: matched?.id ?? null,
  });

  if (!started.available) return identityKeyUnavailable();

  return ok(started);
}

/**
 * 第二趟还要不要再做人机验证。
 *
 * 身份密钥一趟不做，邮箱验证码一趟照旧过门。放宽只此一处，理由如下。
 *
 * 为什么身份密钥一趟不做
 *
 * 人机验证 token 是一次性的（见 components/security/turnstile-widget.tsx 文件头）。
 * 断言路径分两趟，两趟之间用户要完成设备手势，可能几十秒到几分钟；第二趟再要
 * 一枚 token 的话，站点开了人机验证时该流程走不完：第一趟已把 token 用掉，第二趟
 * 带同一枚会被判 CHALLENGE_FAILED，而该失败不带指令，控件也不会重置。
 *
 * 放宽站得住，是因为两趟各自挡的东西不同：
 *
 * - 第一趟（startRecoveryIdentityKeyAction）过门，挡的是「向任意邮箱 + ID
 *   组合索取挑战」此类滥用。门在挑战签发之前。
 * - 第二趟真正的证明是断言本身：挑战一次性、五分钟即废，且凭据的 userId 必须
 *   等于「邮箱 + ID」定位到的账号（见 recovery-assertion.ts 的判据二）。断言通过
 *   即证明账号控制权，与人机验证要挡的东西不重叠。
 *
 * 邮箱验证码一趟无第二重证明，门挡的正是验证码穷举，因此照旧。
 *
 * 不留例外的理由
 *
 * 曾考虑按风险评分决定第二趟要不要过门，结论是不加。该入口无会话可评分：用户正
 * 处在「忘了密码」的状态，拿不到可信身份信号，评分在此外无输入；而第二趟真正的
 * 证明是断言本身（挑战一次性、过期即废、凭据 userId 必须等于定位到的账号），外加
 * 用户此刻在场完成设备手势。留空的例外比一个无输入的判断更诚实。
 */
function secondTripNeedsChallenge(method: RecoveryVerifyMethod): boolean {
  return method !== "identity_key";
}

/**
 * 第二步：校验身份。
 *
 * 表单字段：`email`、`username`、`method`、`code`、`identityKey`。
 *
 * `method` 取 `"email_code"`（读 `code`）或 `"identity_key"`（读 `identityKey`）。
 * 两条路径都收敛到同一张 ticket、同一句拒绝文案。
 *
 * 人机验证要不要做见 `secondTripNeedsChallenge()`：身份密钥一趟由断言本身承担
 * 证明，邮箱验证码一趟照旧过门。
 */
export async function verifyRecoveryCodeAction(
  _prev: ActionResult<RecoveryCodeVerification> | null,
  formData: FormData,
): Promise<ActionResult<RecoveryCodeVerification>> {
  const policy = await getPasswordRecoveryPolicy();

  if (!policy.enabled) {
    return fail("FORBIDDEN", PASSWORD_RESET_UNAVAILABLE_MESSAGE);
  }

  const method = String(formData.get("method") ?? "email_code");

  if (!policy.methods.includes(method as RecoveryVerifyMethod)) {
    return fail("FORBIDDEN", "请使用邮箱验证码完成验证。");
  }

  if (secondTripNeedsChallenge(method as RecoveryVerifyMethod)) {
    const gate = await screenAction("auth.passwordReset", formData);
    if (!gate.ok) return gate.failure;
  }

  if (method === "identity_key") {
    return verifyIdentityKey(formData, policy);
  }

  const parsed = z
    .object({
      email: emailSchema,
      username: usernameSchema,
      code: recoveryCodeSchema(policy.codeLength),
    })
    .safeParse({
      email: String(formData.get("email") ?? ""),
      username: String(formData.get("username") ?? ""),
      code: String(formData.get("code") ?? ""),
    });

  if (!parsed.success) {
    return fail("VALIDATION", "请修正标出的字段。", fieldErrorsOf(parsed.error));
  }

  const { email, username, code } = parsed.data;

  /*
    账号不存在、地址与 iCerya ID 对不上、验证码不对 —— 三种情形回同一句话，
    与第一步同一条防枚举的理由。
  */
  const user = await findUserByLogin(username);
  const matched = user && user.email.toLowerCase() === email ? user : null;

  if (!matched) return fail("FORBIDDEN", RECOVERY_CODE_REJECTED);

  const checked = await checkRecoveryCode({
    email,
    code,
    maxAttempts: policy.maxAttempts,
  });

  /*
    `userId` 也要比一次：验证码按地址找行，行归属的账号必须与「邮箱 + iCerya ID」
    定位到的账号是同一个 —— 该判断兜住地址在多账号之间不唯一的情形。
  */
  if (!checked.ok || checked.userId !== matched.id) {
    return fail("FORBIDDEN", RECOVERY_CODE_REJECTED);
  }

  return issueRecoveryTicket({ userId: matched.id, email, policy });
}

/** `identityKey` 字段解出来的形状。见 `verifyIdentityKey()` 的说明。 */
const identityKeySchema = z.object({
  /** 第一趟签发的挑战（base64url）。 */
  challenge: z.string().trim().min(1),
  /** 验证器交出来的断言响应，原样。 */
  response: z.record(z.string(), z.unknown()),
});

/**
 * 解析 `identityKey` 字段。
 *
 * 该字段是一个 JSON 字符串，形状 `{"challenge":"…","response":{…}}`。
 * 把对象整体塞进一个 `FormData` 字段，原因是本路径的两种输入（挑战与响应）
 * 天然是一对，分成两个字段会让「一个有、一个缺」成为一种要额外判的状态。
 *
 * 解析不出来就返回 `null`：属于请求本身不完整（界面写错了），不是账号级事实，
 * 所以调用方可以回一句字段错误，不必套用统一的拒绝句。
 */
function parseIdentityKey(
  raw: string,
): { challenge: string; response: AuthenticationResponseJSON } | null {
  let decoded: unknown;

  try {
    decoded = JSON.parse(raw);
  } catch {
    return null;
  }

  const parsed = identityKeySchema.safeParse(decoded);

  if (!parsed.success) return null;

  /*
    此处是一次形状断言，不是信任：库拿到的任何不合规响应都会让
    `verifyAuthenticationResponse()` 抛，而该异常被 `finishRecoveryIdentityKey()`
    收敛成同一句拒绝。类型上没法证明「该对象一定是 AuthenticationResponseJSON」，
    因为该对象属于客户端自述，所以此处收下、由校验一侧证伪。
  */
  return {
    challenge: parsed.data.challenge,
    response: parsed.data.response as unknown as AuthenticationResponseJSON,
  };
}

/**
 * 「通用身份密钥」一支：校验断言，再发与验证码路径同一张 ticket。
 *
 * 顺序：先定位账号，再动断言
 *
 * 账号不存在或地址对不上时根本不触及 WebAuthn，直接回统一拒绝文案。
 * 反过来先验断言再定位的话，一个不存在账号的请求会走到身份层并留下不同的痕迹。
 *
 * 为何 `userId` 要再比一次
 *
 * `finishRecoveryIdentityKey()` 已经比过「凭据主人 == 定位到的账号」，此处
 * 拿回来的是比过之后的结论，只用于发 ticket。判据只在前者一处，不重复实现。
 *
 * 三种失败回同一句话
 *
 * 无凭据、凭据不属于该账号、断言验不过（含挑战过期与重放），与验证码不对共用
 * `RECOVERY_CODE_REJECTED`。区分不同原因等于给本步装一个「该账号有无 Passkey」
 * 的读表器，而该能力与第一步防枚举冲突。
 */
async function verifyIdentityKey(
  formData: FormData,
  policy: PasswordRecoveryPolicy,
): Promise<ActionResult<RecoveryCodeVerification>> {
  const parsed = z
    .object({ email: emailSchema, username: usernameSchema })
    .safeParse({
      email: String(formData.get("email") ?? ""),
      username: String(formData.get("username") ?? ""),
    });

  if (!parsed.success) {
    return fail("VALIDATION", "请修正标出的字段。", fieldErrorsOf(parsed.error));
  }

  const identityKey = parseIdentityKey(String(formData.get("identityKey") ?? ""));

  if (!identityKey) {
    return fail("VALIDATION", "请修正标出的字段。", {
      identityKey: ["身份密钥的断言不完整，请重新发起一次验证。"],
    });
  }

  const { email, username } = parsed.data;

  const user = await findUserByLogin(username);
  const matched = user && user.email.toLowerCase() === email ? user : null;

  if (!matched) return fail("FORBIDDEN", RECOVERY_CODE_REJECTED);

  /*
    站点地址读取失败时回统一拒绝文案，而不是抛 `relying_party_unconfigured`：
    抛出去会变成一个 500 的 HTML 页，而用户该做的事是「改用邮箱验证码」。
    该支在正常配置下走不到：`policy.methods` 里不含 `identity_key` 时，
    上一道判据已把请求挡在外面。
  */
  const rp = await readRelyingParty();

  if (!rp) return fail("FORBIDDEN", RECOVERY_CODE_REJECTED);

  const outcome = await finishRecoveryIdentityKey({
    rp,
    challenge: identityKey.challenge,
    response: identityKey.response,
    expectedUserId: matched.id,
  });

  if (!outcome.ok) return fail("FORBIDDEN", RECOVERY_CODE_REJECTED);

  return issueRecoveryTicket({ userId: matched.id, email, policy });
}

/**
 * 发一张设置新密码用的凭据。两条身份验证方式共用的出口。
 *
 * 抽出来是因为 ticket 的形状与有效期只有一处口径：多加一条验证方式时
 * 复制一遍相关行，迟早会有一处把有效期写错。
 */
async function issueRecoveryTicket(input: {
  userId: string;
  email: string;
  policy: PasswordRecoveryPolicy;
}): Promise<ActionResult<RecoveryCodeVerification>> {
  const issued = await createRecoveryTicket({
    userId: input.userId,
    email: input.email,
    ttlSeconds: input.policy.ticketTtlSeconds,
  });

  if (!issued.ok) return issued;

  return ok({
    verified: true,
    ticket: issued.data.ticket,
    expiresInSeconds: input.policy.ticketTtlSeconds,
  });
}

/**
 * 第三步：设置新密码。
 *
 * 表单字段：`ticket`、`password`、`confirmPassword`。
 *
 * `ticket` 是第二步发下的凭据，`userId` 只从核销结果里取，表单里无该字段 —— 与
 * `resetPasswordWithTokenAction` 同一条判据。
 */
export async function completePasswordRecoveryAction(
  _prev: ActionResult<undefined> | null,
  formData: FormData,
): Promise<ActionResult<undefined>> {
  const policy = await getPasswordRecoveryPolicy();

  if (!policy.enabled) {
    return fail("FORBIDDEN", PASSWORD_RESET_UNAVAILABLE_MESSAGE);
  }

  const gate = await screenAction("auth.passwordReset", formData);
  if (!gate.ok) return gate.failure;

  const ticket = String(formData.get("ticket") ?? "").trim();

  if (ticket === "") return fail("FORBIDDEN", RECOVERY_TICKET_REJECTED);

  const password = passwordSchema.safeParse(String(formData.get("password") ?? ""));

  if (!password.success) {
    return fail("VALIDATION", "请修正标出的字段。", {
      password: [password.error.issues[0]?.message ?? "密码不符合要求。"],
    });
  }

  if (password.data !== String(formData.get("confirmPassword") ?? "")) {
    return fail("VALIDATION", "请修正标出的字段。", {
      confirmPassword: [PASSWORD_MISMATCH_MESSAGE],
    });
  }

  /*
    先校验两次输入，再核销凭据 —— 顺序反过来会让一次写错的确认框白白烧掉凭据，
    用户得从第一步重来。
  */
  const consumed = await consumeRecoveryTicket(ticket);

  if (!consumed.ok) return fail("FORBIDDEN", RECOVERY_TICKET_REJECTED);

  const result = await setPasswordBySelf({
    userId: consumed.userId,
    password: password.data,
  });

  if (!result.ok) return result;

  await revokeUserSessions(consumed.userId);

  return ok(undefined);
}
