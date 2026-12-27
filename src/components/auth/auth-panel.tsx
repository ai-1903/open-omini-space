"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import {
  FingerprintIcon,
  Loader2Icon,
  LogInIcon,
  UserPlusIcon,
} from "lucide-react";
import * as React from "react";
import Link from "next/link";
import { useActionState, type ReactNode } from "react";

import { SsoButton } from "@/components/auth/sso-button";
import { loginSummary } from "@/lib/settings/login-screen";
import { announceAuthChange } from "@/lib/auth/broadcast";
import { CaptchaField } from "@/components/security/captcha-field";
import { useChallenge } from "@/components/security/use-challenge";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  cancelMfaLoginAction,
  completeMfaLoginAction,
  loginAction,
  registerAction,
} from "@/lib/actions/auth";
import { finishLoginPasskey, startLoginPasskey } from "@/lib/account/mfa-api";
import type { ClientChallenge } from "@/lib/security/challenge";
import type { SsoEntry } from "@/lib/sso-entry";
import { joinWithSmartSpacing } from "@/lib/text-spacing";
import { MAX_NICKNAME_LENGTH } from "@/lib/validation/auth";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password-constants";

/**
 * 登录与注册的表单主体。
 *
 * 对话框（`auth-dialog.tsx`）与独立登录页（`/login`）共用该组件：前者把内容装进
 * Base UI 的 Dialog，后者把内容装进一块卡片。字段、动作与二次验证的判据只写一份，
 * 两处因此不会各自漂移。
 *
 * 标题与说明由调用方决定怎么渲染：对话框用 `Dialog.Title` 与 `Dialog.Description`
 * 声明无障碍名称，页面直接用标题元素。
 */

export type AuthTab = "login" | "register";

export function AuthPanel({
  defaultTab = "login",
  allowRegistration = true,
  captchaEnabled,
  loginChallenge = null,
  allowPasswordReset = false,
  registerChallenge = null,
  ssoEntry = null,
  identityName = "iCe ID",
  checklist = null,
  onSuccess,
  renderTitle,
  renderDescription,
}: {
  defaultTab?: AuthTab;
  /**
   * Hides the register tab when the site has registration closed. This is a
   * courtesy, not a boundary: `registerAction` refuses on the server no matter
   * what the dialog shows, because a client can post the form either way.
   */
  allowRegistration?: boolean;
  /**
   * 人机验证的总开关（`security.captcha.enabled`）。
   *
   * 用途只有一处：两个标签页各有一格验证控件，该格在本次无需验证时显示什么。
   * 关闭时为空白，开启时为一句安全状态条（见 `CaptchaField` 的 `enabled`）。
   * 控件是否摆放、摆哪一家仍由 `loginChallenge` / `registerChallenge` 决定。
   *
   * 由调用方的服务端组件读好传入（`/login` 页、`SiteHeader`、`AccountSignInGate`）。
   * 本组件为客户端组件，读不到设置，也不应决定安全状态的显示。
   */
  captchaEnabled: boolean;
  /**
   * 人机验证。
   *
   * 两个标签页各一份，不能合成一个：登录与注册是两个不同的受保护入口
   * （`auth.login` 与 `auth.register`），在后台各有独立的开关与阈值。合成一个的话，
   * 站主只给注册开验证、不给登录开时，登录框也会跟着冒出一个控件。
   *
   * 由服务端（`SiteHeader`）算好传下来 —— 与 `allowRegistration` 同一条穿法。
   * `null` 表示该格不用摆。
   */
  loginChallenge?: ClientChallenge | null;
  /**
   * 要不要显示「忘记密码」。
   *
   * 判据是服务端的 `security.email.verifyOnReset`（默认关）。关着时该链路
   * 被 `requestPasswordResetAction` 一律拒绝，所以摆一个点进去只会看到「此功能当前
   * 未启用」的链接，比不摆更差：访客会以为入口点错了。
   *
   * 由服务端算好传进来，不在本层读设置：此处已经是客户端组件，读不到。
   */
  allowPasswordReset?: boolean;
  registerChallenge?: ClientChallenge | null;
  /**
   * 统一身份登录入口。`null`（默认）= 本站无该功能，下方不渲染。
   *
   * 刻意是可选的：调用点有好几个（用户浮窗、同意页的
   * `ConsentSignIn`、后台登录），各自未必都在前台顶栏的数据链上。做成必填
   * 会逼着每个调用点都去算一遍，而各调用点算不出来（要读库）。
   */
  ssoEntry?: SsoEntry;
  /** 身份中心的显示名（设置 - 统一身份中心 - 文本设置），默认值是 iCe ID。 */
  identityName?: string;
  /**
   * 打勾列表的条目（外观 - 登录屏幕）。说明文案按该数组生成，两处因此同源。
   *
   * 由服务端读好传下来；不传时用一句通用说明 —— 本层是客户端组件，读不到设置。
   */
  checklist?: readonly string[] | null;
  /** 成功之后。对话框据此收起，页面据此跳转。 */
  onSuccess?: () => void;
  /** 标题的渲染方式。省略时使用标题元素。 */
  renderTitle?: (title: string) => ReactNode;
  /** 说明的渲染方式。省略时使用段落元素。 */
  renderDescription?: (description: string) => ReactNode;
}) {
  const toast = useToast();

  // 两个表单各自独立的状态。用两个 `useActionState` 而不是一个：两者的
  // 返回结构相同，但错误字段完全不同，混在一起会让"邮箱已注册"出现在
  // 登录表单里。
  const [loginState, loginSubmit, loginPending] = useActionState(
    loginAction,
    null,
  );
  const [registerState, registerSubmit, registerPending] = useActionState(
    registerAction,
    null,
  );

  /*
    两个标签页各一份验证状态，与上面两个 action state 一一对应。

    `state && !state.ok ? state.challenge : undefined` —— 只有失败的分支才可能带
    指令（`ActionResult` 的成功分支不含该字段）。成功时不带指令，于是此处什么也不做。
  */
  const loginChallengeState = useChallenge(
    loginChallenge,
    loginState && !loginState.ok ? loginState.challenge : undefined,
  );
  const registerChallengeState = useChallenge(
    registerChallenge,
    registerState && !registerState.ok ? registerState.challenge : undefined,
  );

  // 成功即关闭。用 ref 保证每个状态只处理一次，否则重渲染会重复弹 Toast。
  /*
    第二因素阶段

    密码对了、但用户开了 2FA 时，上一步未签任何会话（`beginLogin` 只发了一枚
    5 分钟的半会话）。所以此处换一张面孔继续问，而不是收起对话框。
  */
  const [mfaState, mfaSubmit, mfaPending] = useActionState(
    completeMfaLoginAction,
    null,
  );

  /*
    「现在该问密码还是该问验证码」是算出来的，不是一个 state。

    该判断曾经是一个 `useState`，在两个 effect 里 `setMfaStep(...)` ——
    此种写法属于「用副作用同步派生值」：本项目 lint 直接禁止（`set-state-in-effect`），
    理由也对：多一个能独立走到不一致的状态，就多一类只在某个时序下才出现的 bug。

    算出来的判据只有三条：
      1. 密码阶段回了「需要第二因素」；
      2. 用户未主动退回；
      3. 该枚半会话尚未换成正式会话。
  */
  const [mfaCancelled, setMfaCancelled] = React.useState(false);
  const [passkeyBusy, setPasskeyBusy] = React.useState(false);

  const mfaStep =
    !mfaCancelled &&
    loginState?.ok === true &&
    loginState.data.kind === "mfa-required" &&
    mfaState?.ok !== true;

  /**
   * 他能用哪几种第二步。
   *
   * 界面必须按可用因子绘制，不能假定「第二步 = 验证码」。
   *
   * 该判据来自一次登录锁死故障：`beginLogin` 判的是「有 totp 或 passkey 就要第二步」，
   * 而此处此前一律绘制验证码输入框。于是只配了 Passkey、未配双重验证的人在登录时
   * 被要求填一个永远不会出现的码，而 Passkey 路径在界面上无入口。
   */
  const factors =
    mfaStep && loginState?.ok === true && loginState.data.kind === "mfa-required"
      ? loginState.data.factors
      : null;

  /**
   * 用 Passkey 走完第二步。
   *
   * 取挑战与调 `startAuthentication` 必须在同一个用户手势里完成 ——
   * 浏览器要求断言与用户手势有直接关系，中间隔一次网络往返就会失败。所以顺序
   * 顺序是「先取挑战、再立刻断言」，不能先报错再重试。与 `passkey-section.tsx` 的
   * step-up 同一条（该文件也有一段注释说明原委）。
   */
  async function verifyWithPasskey() {
    setPasskeyBusy(true);

    const started = await startLoginPasskey();

    if (!started.ok) {
      /*
        「半会话没了」要退回密码步骤，而不是让用户再点一次。

        半会话是 5 分钟、5 次的。停留一段时间再点，或者试错到顶，都会落到此处 ——
        此后重试同一个按钮永远不会成功，而用户不知道原因。
      */
      if (started.failure.status === 401) setMfaCancelled(true);
      toast.error(started.failure.message);
      setPasskeyBusy(false);
      return;
    }

    let assertion;
    try {
      assertion = await startAuthentication({
        optionsJSON: started.data.options,
      });
    } catch {
      /*
        用户取消、或者设备上无可用凭据 —— 两种情形在此处同一个样子。
        不报成错误：取消是用户的选择。
      */
      setPasskeyBusy(false);
      return;
    }

    const done = await finishLoginPasskey({
      challenge: started.data.challenge,
      response: assertion,
    });

    setPasskeyBusy(false);

    if (!done.ok) {
      toast.error(done.failure.message);
      return;
    }

    toast.success("登录成功", `欢迎回来，${done.data.nickname}。`);
    onSuccess?.();
    // 与验证码路径同一条理由：会话换了，但别的标签页还不知道。
    announceAuthChange();
  }

  const handledLogin = React.useRef(loginState);
  React.useEffect(() => {
    if (loginState === handledLogin.current) return;
    handledLogin.current = loginState;
    if (loginState?.ok) {
      // 该分支不是登录成功 —— 只是密码阶段通过，尚未建立会话。
      if (loginState.data.kind === "mfa-required") return;

      toast.success("登录成功", `欢迎回来，${loginState.data.user.nickname}。`);
      onSuccess?.();
      /*
        通知别的标签页。

        当前页面的刷新靠 `router.refresh()`，发生在 `AuthDialog` 的外层
        （`UserMenu` 里的 `onOpenChange`），因为「刷新」是打开对话框的人该
        做的事，与对话框本身无关。而别的标签页收不到该信号，仍停在「登录 /
        注册」的样子上。

        只用整页跳转（OAuth 回调路径）时不需要该通知：浏览器换了地址，
        每个标签页各走各的。
      */
      announceAuthChange();
    }
  }, [loginState, toast, onSuccess]);

  const handledMfa = React.useRef(mfaState);
  React.useEffect(() => {
    if (mfaState === handledMfa.current) return;
    handledMfa.current = mfaState;
    if (mfaState?.ok) {
      toast.success("登录成功", `欢迎回来，${mfaState.data.nickname}。`);
      onSuccess?.();
      // 与上面同一条理由 —— 二次验证只是多问了一步，登录本身是一样的。
      announceAuthChange();
    }
  }, [mfaState, toast, onSuccess]);

  /** 退回密码步骤，同时让半会话失效，否则该枚半会话会保留到 5 分钟到期。 */
  function backToPassword() {
    setMfaCancelled(true);
    void cancelMfaLoginAction();
  }

  const handledRegister = React.useRef(registerState);
  React.useEffect(() => {
    if (registerState === handledRegister.current) return;
    handledRegister.current = registerState;
    if (registerState?.ok) {
      toast.success("注册成功", `欢迎，${registerState.data.nickname}。`);
      onSuccess?.();
      // 注册即登录，所以同样要通知别的标签页。
      announceAuthChange();
    }
  }, [registerState, toast, onSuccess]);

  /*
    内联模式

    站主选了「登录窗本身就是身份中心的表单」时，窗子的说法要换掉：
    该窗子不再叫「账号」（听起来像本站的账号体系），而是身份中心的登录 /
    注册表单本身。

    下方表单一个字都不用改。身份中心读的就是同一张 `users` 表、
    同一套口令校验（`lib/identity/directory.ts` 头一段写明了此项），所以
    「本地登录」与「身份中心登录」本来就是同一件事 —— 变的只是窗子
    怎么称呼，以及多余按钮的消失。

    为什么不拿 `ssoEntry !== null` 凑出该判据：`"self"` 与
    `"inline"` 是两种不同的呈现，而 `"remote"`（从站）下窗子照旧是本站的
    账号表单，身份中心的按钮留在底下 —— 凭据在远端，本地表单替代不了。
  */
  const inline = ssoEntry?.kind === "inline";

  /*
    说明文案与打勾列表同源：站主改了条目，该句跟着变；条目被清空时退回默认条目 ——
    该句说的是账号能做什么，与列表显不显示无关。
  */
  const summary = loginSummary(checklist);

  const panelTitle = inline ? identityName : "账号";
  const panelDescription = inline
    ? `${joinWithSmartSpacing("本站使用", identityName)}。${summary}`
    : summary;

  return (
    <div className="p-6">
      {/*
        两套标题，按内联模式二选一。

        两者说的不是同一件事：一套是「本站的账号」，另一套是「站点
        作为身份源，用户正在登入其中」。后者的措辞里必须出现身份中心
        的名字 —— 这正是该开关存在的理由（让用户明白自己在登什么），
        把名字写死成「iCerya ID」会在站长改过显示名之后变成别人的品牌。
      */}
      {renderTitle ? (
        renderTitle(panelTitle)
      ) : (
        <h2 className="text-base font-semibold tracking-tight">
          {panelTitle}
        </h2>
      )}
      {renderDescription ? (
        renderDescription(panelDescription)
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">
          {panelDescription}
        </p>
      )}

      {/*
        `defaultTab` is forced back to "login" when registration is
        closed, and the register trigger is not rendered at all — the
        panel below stays in the tree but can never be selected, since
        Base UI only shows the active panel and "register" is
        unreachable without a trigger.
      */}
      {/*
        ⚠️ 站主把身份中心设成了主要登录方式时，**先把那一个按钮给他**。

        本地表单仍在下面，但它退成次要那条路 —— 与 Apple 自家应用里
        「用 Apple ID 继续」压在上面是同一个意思。做成这一格而不是把
        表单删掉：站主自己的管理员账号就建在本地，删了谁也进不去。

        关着这个开关时这里是空的，与原来完全一样。
      */}
      {/*
        ⚠️ `!inline` 这一半是 2026-09-18 合 `feat/essay` 时补的：
        主站上站主把这个开关打开时，窗子**本身就是**身份表单
        （`decideSsoEntry` 直接回 `kind: "inline"`），此时这一格
        与底下那块按钮都多余 —— 表单已经是它了。
        从站不受影响：那边 `kind` 是 `"remote"`，`inline` 为假，
        这一格照旧出来。
      */}
      {ssoEntry?.primary && !inline ? (
        <div className="mb-5 space-y-4">
          <SsoButton entry={ssoEntry} displayName={identityName} />
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            或使用本站账号
            <span className="h-px flex-1 bg-border" />
          </div>
        </div>
      ) : null}

      <Tabs
        defaultValue={allowRegistration ? defaultTab : "login"}
        className="mt-5"
      >
        <TabsList className="w-full">
          <TabsTrigger
            value="login"
            className={allowRegistration ? "flex-1" : "w-full"}
          >
            <LogInIcon className="size-3.5" />
            登录
          </TabsTrigger>
          {allowRegistration ? (
            <TabsTrigger value="register" className="flex-1">
              <UserPlusIcon className="size-3.5" />
              注册
            </TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="login" className="mt-4">
          {/*
            ⚠️ 这一支**不是「登录后的第二步确认」** —— 上一步根本没有登录。

            `beginLogin` 在 2FA 开着时只发一枚 5 分钟的半会话，**没签任何会话**。
            所以这里换一张面孔继续问，而不是「已登录但要求再确认一次」。
          */}
          {mfaStep ? (
            <div className="space-y-4">
              {/*
                ⚠️ 两条路，**按他能用的那几种画**。

                此前的写法是「第二步 = 一个验证码输入框」，而判定那边是
                「有 totp 或 passkey 就要第二步」—— 两句话对不上，于是只配了
                Passkey 的人被要求填一个他永远不会有的码，而 Passkey 那条路
                在界面上没有入口。他怎么试都进不去。
              */}
              {factors?.passkey ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    {factors.totp
                      ? "使用 Passkey 或验证码完成验证。"
                      : "使用 Passkey 完成验证。"}
                  </p>

                  <Button
                    type="button"
                    variant={factors.totp ? "outline" : "default"}
                    className="w-full"
                    disabled={passkeyBusy}
                    onClick={() => void verifyWithPasskey()}
                  >
                    {passkeyBusy ? (
                      <Loader2Icon
                        data-icon="inline-start"
                        className="animate-spin"
                      />
                    ) : (
                      <FingerprintIcon data-icon="inline-start" />
                    )}
                    {passkeyBusy ? "验证中…" : "用 Passkey 验证"}
                  </Button>
                </div>
              ) : null}

              {factors?.passkey && factors.totp ? (
                <div className="flex items-center gap-3">
                  <span className="h-px flex-1 bg-border" />
                  <span className="text-xs text-muted-foreground">或者</span>
                  <span className="h-px flex-1 bg-border" />
                </div>
              ) : null}

              {factors?.totp ? (
                <form action={mfaSubmit} className="space-y-4">
                  <Field
                    name="code"
                    label="验证码或恢复码"
                    autoComplete="one-time-code"
                    autoFocus
                    errors={fieldErrors(mfaState, "code")}
                  />

                  {formMessage(mfaState)}

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={mfaPending}
                  >
                    {mfaPending ? (
                      <Loader2Icon
                        data-icon="inline-start"
                        className="animate-spin"
                      />
                    ) : null}
                    {mfaPending ? "验证中…" : "继续"}
                  </Button>
                </form>
              ) : null}

              <button
                type="button"
                onClick={backToPassword}
                className="w-full text-center text-xs text-muted-foreground underline underline-offset-2 hover:no-underline"
              >
                返回，使用其他账号登录
              </button>

              {/*
                严格模式（站主定）下这一句必须写出来：第二因素全都用不了的人
                进不来，而唯一的退路是站长用宿主机脚本重置 ——
                那不是用户自己能走的路，所以他得知道去找谁。

                ⚠️ 两种人丢的东西不一样，所以那句话跟着能用的因子分岔：只有
                Passkey 的人看到「验证器丢失」是无从下手的。
              */}
              <p className="text-center text-xs leading-relaxed text-muted-foreground">
                {factors?.totp
                  ? "无法使用验证器时，请联系站长重置。"
                  : "无法使用 Passkey 时，请联系站长重置。"}
              </p>
            </div>
          ) : (
            <form
              action={loginSubmit}
              // 再登一次就把「退回过」的状态清掉：该选择属于上一次会话。
              onSubmit={() => setMfaCancelled(false)}
              className="space-y-4"
            >
              <Field
                name="identifier"
                label="用户名或邮箱"
                autoComplete="username"
                autoFocus
                errors={fieldErrors(loginState, "identifier")}
              />

              <Field
                name="password"
                label="密码"
                type="password"
                autoComplete="current-password"
                errors={fieldErrors(loginState, "password")}
              />

              {formMessage(loginState)}

              <CaptchaField
                state={loginChallengeState}
                enabled={captchaEnabled}
              />

              <Button
                type="submit"
                className="w-full"
                disabled={loginPending}
              >
                {loginPending ? (
                  <Loader2Icon
                    data-icon="inline-start"
                    className="animate-spin"
                  />
                ) : null}
                {loginPending ? "登录中…" : "登录"}
              </Button>

              {/*
                ⚠️ 这个入口的显示与否**由服务端判**，见下面那段注释。
              */}
              {allowPasswordReset ? (
                <p className="text-center text-sm">
                  <Link
                    href="/forgot-password"
                    className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    忘记密码
                  </Link>
                </p>
              ) : null}
            </form>
          )}
        </TabsContent>

        <TabsContent value="register" className="mt-4">
          <form action={registerSubmit} className="space-y-4">
            <Field
              name="username"
              label="用户名"
              autoComplete="username"
              description="登录用，仅限字母、数字、下划线和连字符。"
              errors={fieldErrors(registerState, "username")}
            />

            <Field
              name="nickname"
              label="昵称"
              autoComplete="nickname"
              maxLength={MAX_NICKNAME_LENGTH}
              description="对外显示的名字。"
              errors={fieldErrors(registerState, "nickname")}
            />

            <Field
              name="email"
              label="邮箱"
              type="email"
              autoComplete="email"
              errors={fieldErrors(registerState, "email")}
            />

            <Field
              name="password"
              label="密码"
              type="password"
              autoComplete="new-password"
              description={`至少 ${PASSWORD_MIN_LENGTH} 位。`}
              errors={fieldErrors(registerState, "password")}
            />

            <Field
              name="confirmPassword"
              label="确认密码"
              type="password"
              autoComplete="new-password"
              errors={fieldErrors(registerState, "confirmPassword")}
            />

            {formMessage(registerState)}

            <CaptchaField
              state={registerChallengeState}
              enabled={captchaEnabled}
            />

            <Button
              type="submit"
              className="w-full"
              disabled={registerPending}
            >
              {registerPending ? (
                <Loader2Icon
                  data-icon="inline-start"
                  className="animate-spin"
                />
              ) : null}
              {registerPending ? "注册中…" : "创建账号"}
            </Button>
          </form>
        </TabsContent>
      </Tabs>

      {/*
        统一身份登录 —— 与用户浮窗里那个是**同一个组件**（`SsoButton`）。
        两处各写一份的话，改文案时漏一处不会有任何报错，只会让某处的
        名字与设置里那个对不上。

        ⚠️ 整块按 `ssoEntry` 决定渲染与否，理由同 `user-menu.tsx`：
        不能让按钮自己返回 `null` 而外面那圈分隔线照留。

        📌 所以判据里必须有 `!inline` 这一半：内联模式下 `SsoButton`
        自己会返回 `null`（那里写明了理由），而**这一块的外框不会** ——
        只判 `ssoEntry` 的话，窗子底下会留下一道分隔线和一片空白。

        📌 而 `!ssoEntry.primary` 是另外半条（2026-09-18 合 `feat/design`
        时并进来的）：站主把身份中心设成主要登录方式、而这一条是
        从站时，按钮已经浮在上面那一格里了，这里再来一个是重复。
        两半的理由各自独立，所以是「与」不是「或」。
      */}
      {ssoEntry && !inline && !ssoEntry.primary ? (
        <div className="mt-5 border-t border-border/60 pt-4">
          <SsoButton entry={ssoEntry} displayName={identityName} />
        </div>
      ) : null}
    </div>
  );
}

/* 下面两个帮助函数。 */

type AnyState =
  | { ok: true; data: unknown }
  | { ok: false; message: string; fieldErrors?: Record<string, string[]> }
  | null;

function fieldErrors(state: AnyState, name: string): string[] | undefined {
  if (!state || state.ok) return undefined;
  return state.fieldErrors?.[name];
}

/** 只显示未被任何字段承载的整体错误，避免同一句话出现两次。 */
function formMessage(state: AnyState) {
  if (!state || state.ok) return null;

  const hasFieldErrors = Object.keys(state.fieldErrors ?? {}).length > 0;
  if (hasFieldErrors) return null;

  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      {state.message}
    </p>
  );
}

function Field({
  name,
  label,
  type = "text",
  description,
  errors,
  ...props
}: React.ComponentProps<typeof Input> & {
  name: string;
  label: string;
  description?: string;
  errors?: string[];
}) {
  const id = `auth-${name}`;

  return (
    <FormField id={id} label={label} description={description} error={errors?.[0]}>
      <Input
        id={id}
        name={name}
        type={type}
        aria-invalid={Boolean(errors?.length)}
        aria-describedby={[description && `${id}-description`, errors?.[0] && `${id}-error`].filter(Boolean).join(" ") || undefined}
        required
        {...props}
      />
    </FormField>
  );
}
