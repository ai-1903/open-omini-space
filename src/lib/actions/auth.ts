"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";

import { EMAIL_VERIFICATION_PATH } from "@/lib/auth/email-gate";
import { requireEditor } from "@/lib/auth/guard";
import { checkUpdatesIfStale } from "@/lib/update/feed";
import { guardLocalProfileWrite } from "@/lib/identity/profile-entry";
import {
  abandonMfaLogin,
  beginLogin,
  completeMfaLogin,
  createSession,
  destroySession,
  getCurrentSessionMfaSatisfied,
  getCurrentUser,
  requiresReverificationForElevation,
} from "@/lib/auth/session";
import {
  buildVerificationEmail,
  sendEmail,
} from "@/lib/email/send";
import { getEmailVerificationPolicy, isEmailVerificationAvailable } from "@/lib/email/settings";
import { createVerification } from "@/lib/email/verification";
import { getActiveSecondFactors } from "@/lib/identity/mfa/features";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { logSystem } from "@/lib/logs/write";
import {
  recordSecurityEvent,
  screenAction,
} from "@/lib/security/challenge-runner";
import { removeAvatarFile, saveAvatar } from "@/lib/services/avatars";
import { mediaUrlForSite } from "@/lib/media/url.server";
import { recordEvent } from "@/lib/services/security-events";
import { getRegistrationPolicy } from "@/lib/registration";
import { getSiteConfig } from "@/lib/site-settings";
import {
  authenticate,
  getPrimaryAdmin,
  registerUser,
  setAvatar,
  toPublicUser,
  type AuthFailureReason,
} from "@/lib/services/users";
import type { UserContract } from "@/lib/data/collections";
import {
  avatarFileSchema,
  loginSchema,
  registerFormSchema,
} from "@/lib/validation/auth";

/**
 * 认证相关的 Server Actions。
 *
 * 每个写操作都先鉴权再落库；从表单来的数据一律先过 Zod，不直接信任。
 */

export type AuthFormState = ActionResult<UserContract> | null;

/**
 * 登录那一步的结果 —— 它**可能是「还没登录」**。
 *
 * ⚠️ 与 `AuthFormState` 分开，是因为前台登录多了一条中间态：密码对了，但这个人
 * 开了第二因素，所以此刻**还没有会话**。把它塞进 `AuthFormState` 的话，
 * `ActionResult<UserContract>` 里的 `data` 就会变成「一个用户，但他还没登录」——
 * 而那正是读代码的人会看错的地方。
 *
 * 注册与后台登录仍然用 `AuthFormState`：站主定的口径是**后台只验密码**，
 * 所以那两条路没有中间态。
 */
export type LoginOutcome =
  | { kind: "signed-in"; user: UserContract }
  /**
   * 密码对了，还没进去。`factors` 说清**他能用哪几种**第二步。
   *
   * ⚠️ 界面**必须**按它画入口。少了它，界面只知道「要问第二步」而不知道问哪一步 ——
   * 于是一个只配了 Passkey 的人会看到一个验证码输入框，而他没有验证器。见
   * `LoginStart` 那段。
   */
  | { kind: "mfa-required"; factors: { totp: boolean; passkey: boolean } };

export type LoginFormState = ActionResult<LoginOutcome> | null;

/*
  三个认证入口共用的一小段：读身份 → 过安全校验。

  它原来是本文件里一个私有的 `screenAuth`，而评论那边有一个几乎相同的
  `screenSubmission` —— 同一件事抄了两遍，加瞬息评论时本来会变成三遍。2026-09-11 收敛成
  `lib/security/challenge-runner.ts` 里导出的 `screenAction`。

  `scope` 那个参数不是花样：前台（`site`）与后台（`admin`）是**两枚独立的 cookie、两条
  独立的会话行**，所以后台登录必须按 `admin` 读 —— 读错会把前台登录者的身份当成后台那个
  人的，风险评分也跟着把两件不相干的事混在一起。
*/

/**
 * 注册并自动登录。
 *
 * 开放注册的开关在**服务端**这里把关，而不是靠前端隐藏注册标签页 ——
 * 前端那点拦截拦不住任何人，Server Action 是一个独立入口。
 *
 * 注意初始化向导（`initializeAction`）不走这里，它直接调 `registerUser`。
 * 关掉注册并不会把自己锁在门外。
 */
export async function registerAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const policy = await getRegistrationPolicy();

  if (!policy.allowed) {
    return fail("FORBIDDEN", "本站当前未开放注册。");
  }

  /*
    安全校验放在「开不开放」之后：一个已经因为「未开放注册」被拒的请求，不该再消耗
    一次验证请求，更不该往行为日志里写东西。
  */
  const gate = await screenAction("auth.register", formData);
  if (!gate.ok) return gate.failure;

  /*
 邮箱策略在建号之前读：其同时决定两件事 ——

      1. 新账号的初始状态（`requireOnRegister` 为真时是 `pending`）；
      2. 验证信发不发（读取侧已经把 require 并进 onRegister）。

 放在建号之后读的话，`registerUser()` 拿不到该判据，只能建出 `active` 账号 ——
    而一个「需要验证」的账号被建成 `active`，前台布局的邮箱门就不会拦他（门的判据
    是 emailVerifiedAt，与 status 无关；status 只是他登录之后的状态标签）。两处
    都要对，所以判据只读一次、两处用同一个值。
  */
  const emailPolicy = await getEmailVerificationPolicy();

  /*
    强制验证时先确认发信能力。此前直接建号，SMTP 未配好时账号从 pending 开始，
    而验证信一封也发不出去 —— 用户只看到「已发送」，账号却永远激活不了，只能找管理员。
    普通「注册时验证」不拦：账号本来可用，信失败不致命。
  */
  if (
    emailPolicy.requireOnRegister &&
    !(await isEmailVerificationAvailable(emailPolicy.onRegister))
  ) {
    return fail(
      "UNKNOWN",
      "邮箱验证暂时不可用，无法完成注册。请稍后再试或联系站点管理员。",
    );
  }

  /*
    表单层先验一遍确认密码。

    校验放在动作用例而非 `registerUser()` 里：该服务既供注册表单使用，也供后台建号
    使用，而后台建号无确认框。`registerFormSchema` 校验完会把确认字段丢掉，交下去的
    数据与改写前逐字相同。
  */
  const form = registerFormSchema.safeParse({
    username: formData.get("username"),
    email: formData.get("email"),
    nickname: formData.get("nickname"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!form.success) {
    const { fieldErrors } = z.flattenError(form.error);
    return fail(
      "VALIDATION",
      "请检查已填写的内容。",
      fieldErrors as Record<string, string[]>,
    );
  }

  const result = await registerUser(form.data, {
    role: policy.defaultRole,
    /*
      开启「注册时强制验证」时，账号从 `pending` 开始。

 该列与邮箱门的关系：门只看 `emailVerifiedAt`（见 `email-gate.ts`），
 `pending` 是账号生命周期的标记 —— 其让后台列表、后续的清理与统计
 知道「该账号尚未走完注册」。两者一起写，是因为注册时两件事同时成立。
    */
    status: emailPolicy.requireOnRegister ? "pending" : undefined,
  });

  if (!result.ok) return result;

  // 注册成功直接登录，省掉一次多余的输入。
  await createSession(result.data.id, "site");

  await recordSecurityEvent(gate.identity, "auth.registerSucceeded", {
    feature: "auth.register",
  });

  /*
    注册之后发一封验证信。发信失败不阻断注册，但不能把失败说成成功：
    等待页会按实际结果展示「已发送 / 未能发送」，并提供重发入口。

    地址取自表单解析后的规范值，而不是 formData 原文：账号入库用的是
    `form.data.email`（校验时已统一小写与去空白），发信与验证令牌必须用同一份，
    否则「库里是该地址、信却发往另一个大小写形态」会变成只在部分邮箱服务上复现的
    静默故障。
  */
  let verificationSent: "ok" | "failed" | "skipped" = "skipped";

  if (emailPolicy.onRegister) {
    const email = form.data.email;

    const created = await createVerification({
      userId: result.data.id,
      email,
      purpose: "register",
    });

    if (!created.ok) {
      verificationSent = "failed";
      await logSystem({
        level: "warning",
        event: "email.verificationCreateFailed",
        message: "注册验证信未能创建令牌。",
        detail: { code: created.code },
      });
    } else {
      const site = await getSiteConfig();
      const mail = buildVerificationEmail({
        siteName: site.title,
        url: `${site.url}/verify-email?token=${encodeURIComponent(created.data.token)}`,
        purpose: "register",
      });

      const sent = await sendEmail({
        to: email,
        subject: mail.subject,
        text: mail.text,
      });

      verificationSent = sent.ok ? "ok" : "failed";

      if (!sent.ok) {
        await logSystem({
          level: "warning",
          event: "email.verificationSendFailed",
          message: "注册验证信发送失败。",
          detail: { reason: sent.reason },
        });
      }
    }
  }

  revalidatePath("/", "layout");

  /*
    强制验证开着时，注册成功的落点是等待页而不是「回首页/回登录前的页面」。

 redirect 放在发信之后：先跳走的话该段异步发信要交给谁就说不清了
 （Server Action 的响应已经发出去）。顺序必须是「建号、签会话、发信、
 跳等待页」，如此用户到的第一个页面里，该封信用的是刚刚建好的令牌。

 发信失败也照样跳：他到了等待页可以自身重发，而留在注册页的话，
    表单状态已经重置、账号却已经建出来了 —— 他会以为注册失败，再注册一次
    会撞「用户名已被占用」。
  */
  if (emailPolicy.requireOnRegister) {
    redirect(`${EMAIL_VERIFICATION_PATH}?sent=${verificationSent}`);
  }

  return result;
}

/** 登录并签发前台会话。 */
export async function loginAction(
  _prevState: LoginFormState,
  formData: FormData,
): Promise<LoginFormState> {
  const parsed = loginSchema.safeParse({
    identifier: formData.get("identifier"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    const { fieldErrors } = z.flattenError(parsed.error);
    return fail(
      "VALIDATION",
      "请填写完整的登录信息。",
      fieldErrors as Record<string, string[]>,
    );
  }

  const gate = await screenAction("auth.login", formData);
  if (!gate.ok) return gate.failure;

  /* 失败原因由服务层通过回调给出，只进日志。见 services/users.ts 的 AuthFailureReason。 */
  let failureReason: AuthFailureReason | null = null;

  const result = await authenticate(
    parsed.data.identifier,
    parsed.data.password,
    (reason) => {
      failureReason = reason;
    },
  );

  if (!result.ok) {
    /*
      登录失败记一条 —— 这是**撞库**唯一能被看见的地方。

      攻击者能通过人机验证（他当然能：那是给机器人设的门槛，而他可以人工过），然后
      一直试密码。不记这一条的话，评分对这件事一分不掉。

       分档放在 metadata 里，不进给用户的响应：防账号枚举的判据要求两种失败共用
      枚举的判据强制的，而日志侧要分得清撞库与被停用账号的重试。
    */
    await recordSecurityEvent(
      gate.identity,
      failureReason === "disabled"
        ? "auth.loginFailedDisabled"
        : "auth.loginFailed",
      { feature: "auth.login", metadata: { reason: failureReason } },
    );

    return result;
  }

  /*
    ⚠️ **不是 `createSession`，是 `beginLogin`。**

    这个人可能开了第二因素 —— 那样的话这一步只发一枚半会话，**还没有会话**。
    判据跟着那个名字走，不藏进 `createSession`（它现在仍然是一句实话：
    「给这个人签一个会话」）。
  */
  const start = await beginLogin(result.data.id, "site");

  if (start.kind === "mfa-required") {
    /*
      密码对了，但**还没进去** —— 所以**不记** `auth.loginSucceeded`。
      记了的话，评分与「近 7 天登录」会把一次没有完成的登录算成成功，
      而那是这个指标唯一要回答的问题。
    */
    return ok({ kind: "mfa-required", factors: start.factors });
  }

  await recordSecurityEvent(gate.identity, "auth.loginSucceeded", {
    feature: "auth.login",
  });

  revalidatePath("/", "layout");
  return ok({ kind: "signed-in", user: result.data });
}

/**
 * 第二步：填验证码，把半会话换成正式会话。
 *
 * ⚠️ 它**不做人机验证**，也不重新问密码 —— 能做这一支的前提是上一步已经过了
 * `auth.login` 那道闸，而且手里有一枚有效的半会话（5 分钟、最多 5 次）。
 * 在这里再跑一遍 captcha 是让用户在同一个动作里被问两遍。
 */
export async function completeMfaLoginAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const code = String(formData.get("code") ?? "").trim();

  if (code === "") {
    return fail("VALIDATION", "请填写验证码。", {
      code: ["请填写验证码。"],
    });
  }

  const outcome = await completeMfaLogin(code);

  switch (outcome.kind) {
    case "ok": {
      /*
        这一条用低层的 `recordEvent` 而不是 `recordSecurityEvent`：
        后者要一份 `VisitorIdentity`（风险评分那套的东西），而它是**上一步**算出来的，
        这一支手里没有。为一个已经过闸的动作重新跑一遍风控，只会把同一件事算两次。
      */
      await recordEvent({
        type: "auth.loginSucceeded",
        userId: outcome.user.id,
      });

      revalidatePath("/", "layout");
      return ok(toPublicUser(outcome.user));
    }

    case "invalid":
      return fail("VALIDATION", "验证码不正确。", {
        code: ["验证码不正确。也可以用一枚恢复码。"],
      });

    case "exhausted":
      return fail(
        "FORBIDDEN",
        "试错次数太多了，这一枚已经作废。请重新登录。",
      );

    case "expired":
      /*
        `FORBIDDEN` 而不是一个「未授权」码 —— `ActionErrorCode` 是一个封闭集合，
        里面没有那个档。语义上这里也确实是「这个动作不成立了」：半会话没了、
        或者压根没有过，用户该做的是**回去重新登录**，不是改输入。
      */
      return fail("FORBIDDEN", "这一步已经过期了，请重新登录。");
  }
}

/** 放弃第二因素那一步（关掉对话框、或者点「退回」）。 */
export async function cancelMfaLoginAction(): Promise<ActionResult<undefined>> {
  await abandonMfaLogin();

  return ok(undefined);
}

/** 退出前台登录。 */
export async function logoutAction(): Promise<ActionResult<undefined>> {
  await destroySession("site");
  revalidatePath("/", "layout");
  return { ok: true, data: undefined };
}

/**
 * 后台登录。
 *
 * 与前台分开的作用域：后台会话只保存在 `space_admin` 这枚 Cookie 里，
 * 有效期也更短。
 */
export async function adminLoginAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const password = formData.get("password");

  // 后台登录页只有一个密码框（见 admin-login.tsx），因此用户名从服务端取：
  // 登录的是第一个管理员。这样页面上不必暴露"谁才是管理员"，也就不构成
  // 账号枚举的入口。
  const admin = await getPrimaryAdmin();

  if (!admin) {
    return fail("NOT_FOUND", "系统中还没有管理员账号，请先完成初始化。");
  }

  /*
    后台登录走 `admin` 作用域读身份。

    它与前台是**两枚独立的 cookie、两条独立的会话行**，所以这里读 `site` 会读到另一个人
    （或者什么都没有）—— 那会让评分把两件事混在一起。
  */
  const gate = await screenAction("auth.adminLogin", formData, "admin");
  if (!gate.ok) return gate.failure;

  let failureReason: AuthFailureReason | null = null;

  const result = await authenticate(admin.username, String(password ?? ""), (reason) => {
    failureReason = reason;
  });

  if (!result.ok) {
    await recordSecurityEvent(
      gate.identity,
      failureReason === "disabled"
        ? "auth.loginFailedDisabled"
        : "auth.loginFailed",
      { feature: "auth.adminLogin", metadata: { reason: failureReason } },
    );

    return result;
  }

  if (result.data.role !== "admin") {
    return fail("FORBIDDEN", "该账号不是管理员。");
  }

  await createSession(result.data.id, "admin");

  await recordSecurityEvent(gate.identity, "auth.loginSucceeded", {
    feature: "auth.adminLogin",
  });

  revalidatePath("/dashboard", "layout");

  /*
    登录是三种允许的检查触发之一；放到响应之后执行，避免登录页为了等更新
    服务器而多停几秒。是否真的出网由 `checkUpdatesIfStale` 按 24h 与限流退避判断。
  */
  after(() => checkUpdatesIfStale());

  return result;
}

/** 退出后台登录。 */
export async function adminLogoutAction(): Promise<ActionResult<undefined>> {
  await destroySession("admin");
  revalidatePath("/dashboard", "layout");
  return { ok: true, data: undefined };
}

/**
 * 用当前前台会话登录后台。
 *
 * 免去重复输入密码：前台的登录本身就验证过身份。能这样做的前提是用户已经
 * 主动登录过，且该账号具备管理权限。
 *
 * 名字刻意不带 `use` 前缀 —— 那会让 React 的 lint 规则把它当成 Hook，
 * 在事件处理器里调用就会报 "Hooks can only be called inside a component"。
 */
export async function signInWithSiteSession(): Promise<
  ActionResult<UserContract>
> {
  const siteUser = await getCurrentUser("site");

  if (!siteUser) {
    return fail("FORBIDDEN", "请先在前台登录。");
  }

  if (siteUser.role !== "admin") {
    return fail("FORBIDDEN", "此账号没有后台管理权限。");
  }

  /*
    ══════════════════════════════════════════════════════════════════════
      ⚠️ 这一道闸堵的是「2FA 开启**之前**建立的前台会话」（2026-09-13）
    ══════════════════════════════════════════════════════════════════════

    从前这个函数是**一条免密码的提权通道**：拿一条前台会话直接换一条后台会话。
    半会话进不了 `sessions`（那是另一张表），所以「能存在于前台」确实意味着
    「登录流程走完了」—— **但它走完的时候，这个人可能还没有开 2FA。**

    于是有这么一个窗口：今天登录（没开 2FA）→ 下午开了 2FA → 那条会话仍然有效，
    而且照样能换到后台。前台会话 TTL 是 30 天，所以窗口最长 30 天。

    ── 判据为什么是「这条会话当初验过没有」，而不是「他现在有没有开 2FA」──
    只看后者的话，一个今天刚开 2FA 的人会**当场被自己踢出提权通道**，
    而他唯一的出路是「退出登录再登一次」—— 那正是下面这句话要他做的事。
    所以两个条件都要：**他此刻有第二因素**，且**这条会话没验过**。

    ⚠️ 拒绝而不是「就地要求验一次」：项目里没有 step-up 那套流程，
    而临时造一个（弹窗收码 → 半会话）要比「重新登录」复杂得多，也很容易
    做成一个绕过口。重新登录走的是已经验过的那条路。
  */
  /*
    ⚠️ 这里也走 `getActiveSecondFactors`（已经算上全站的两个总开关）——
    全站关掉双重验证之后，提权还要求它就是在问一件**已经不再要求**的事。
    两处用同一个函数，是为了让「关掉就是真的关掉」没有第二个解释。
  */
  const [active, sessionMfaSatisfied] = await Promise.all([
    getActiveSecondFactors(siteUser.id),
    getCurrentSessionMfaSatisfied("site"),
  ]);

  if (
    requiresReverificationForElevation({
      hasSecondFactor: active.totp || active.passkey,
      sessionMfaSatisfied,
    })
  ) {
    return fail(
      "FORBIDDEN",
      "这条前台会话没有经过双重验证。请退出后重新登录，本次登录会要求验证第二因素。",
    );
  }

  await createSession(siteUser.id, "admin");

  revalidatePath("/dashboard", "layout");
  return { ok: true, data: toPublicUser(siteUser) };
}

/* -------------------------------------------------------------------------- */
/* 头像                                                                        */
/* -------------------------------------------------------------------------- */

/** 上传并保存当前用户的头像。 */
export async function uploadAvatarAction(
  formData: FormData,
): Promise<ActionResult<{ avatarUrl: string }>> {
  const auth = await requireEditor("site");
  if (!auth.ok) return auth;

  /*
    ⚠️ 从站上头像也归身份中心管。

    与那七个档案字段同一条判据：头像是个人资料的一部分，而身份中心那边有一个对应的
    claim（`picture`）。从站单方面换掉它，两边说的就不是同一个人了。

    闸在服务端这一层，不是靠界面藏掉那个按钮 —— 构造一次请求就能绕开界面。
  */
  const guard = await guardLocalProfileWrite();
  if (!guard.ok) return guard.result;

  const parsed = avatarFileSchema.safeParse(formData.get("avatar"));
  if (!parsed.success) {
    return fail("VALIDATION", parsed.error.issues[0]?.message ?? "请选择一张图片。");
  }

  const saved = await saveAvatar(auth.data.id, parsed.data);
  if (!saved.ok) return fail("VALIDATION", saved.message);

  // 先取出旧路径：换新头像后旧文件就没用了，删掉避免磁盘无限增长。
  const previous = (await getCurrentUser("site"))?.avatarUrl ?? null;

  const updated = await setAvatar(auth.data.id, saved.url);
  if (!updated.ok) return updated;

  /*
    ⚠️ 用带归属校验的那一个，不是 `removeObject()`。

    那一列如果真的存着别人的路径，直接删会删掉**别人**的头像文件，而受害者只会
    有一天发现自己的头像没了。见 `removeAvatarFile()` 上那一段。
  */
  await removeAvatarFile(auth.data.id, previous);

  revalidatePath("/", "layout");
  return { ok: true, data: { avatarUrl: await mediaUrlForSite(saved.url) } };
}

/** 移除当前用户的头像。 */
export async function removeAvatarAction(): Promise<
  ActionResult<{ avatarUrl: null }>
> {
  const auth = await requireEditor("site");
  if (!auth.ok) return auth;

  const guard = await guardLocalProfileWrite();
  if (!guard.ok) return guard.result;

  const user = await getCurrentUser("site");
  const previous = user?.avatarUrl ?? null;

  const updated = await setAvatar(auth.data.id, null);
  if (!updated.ok) return updated;

  /*
    ⚠️ 用带归属校验的那一个，不是 `removeObject()`。

    那一列如果真的存着别人的路径，直接删会删掉**别人**的头像文件，而受害者只会
    有一天发现自己的头像没了。见 `removeAvatarFile()` 上那一段。
  */
  await removeAvatarFile(auth.data.id, previous);

  revalidatePath("/", "layout");
  return { ok: true, data: { avatarUrl: null } };
}
