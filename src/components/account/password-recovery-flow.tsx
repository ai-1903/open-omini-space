"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { useActionState } from "react";

import { CaptchaField } from "@/components/security/captcha-field";
import { useChallenge } from "@/components/security/use-challenge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  completePasswordRecoveryAction,
  requestRecoveryCodeAction,
  resendRecoveryCodeAction,
  startRecoveryIdentityKeyAction,
  verifyRecoveryCodeAction,
} from "@/lib/actions/password-reset";
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MISMATCH_MESSAGE,
} from "@/lib/auth/password-constants";
import type { ChallengeDirective, ClientChallenge } from "@/lib/security/challenge";
import { cn } from "@/lib/utils";

/**
 * 自助找回密码的三步流程。
 *
 * 第二步的验证方式按站点策略列成可选卡片：邮箱验证码恒有，通用身份密钥在服务端
 * 策略列出该方式时才渲染。信息辅助验证同为一张卡，本轮不接入真实校验，点选后
 * 呈现明确的失败提示与返回入口。
 *
 * 步骤由动作结果推导，不额外存一份状态：申请成功即进入验证一步，验证成功即进入设置
 * 新密码一步，设置成功即进入完成一步。如此不会出现「状态已在第三步、而凭据尚未拿到」
 * 的分支。
 */

/**
 * 第二步的验证方式。取值与服务端的 `RecoveryVerifyMethod` 一致；此处单独声明，
 * 因为 `@/lib/email/settings` 是 server-only，客户端组件不能 import。
 */
type RecoveryMethod = "email_code" | "identity_key";

export function PasswordRecoveryFlow({
  challenge,
  codeLength,
  availableMethods,
  assistMessage,
  resend,
}: {
  challenge: ClientChallenge | null;
  /** 验证码位数，来自服务端策略。 */
  codeLength: number;
  /** 站点当前支持的验证方式，来自服务端策略。 */
  availableMethods: readonly RecoveryMethod[];
  /**
   * 「信息辅助验证」失败后的提示语。
   *
   * 由页面读设置后传入，站主在后台改动的句子因此直接生效；组件侧不写第二份，
   * 否则改口径时只会改到一处。
   */
  assistMessage: string;
  /** 验证码重发的设置，来自服务端策略。`enabled` 为假时不渲染入口。 */
  resend: { enabled: boolean; intervalSeconds: number };
}) {
  const [email, setEmail] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [assistMode, setAssistMode] = React.useState(false);
  const [method, setMethod] = React.useState<RecoveryMethod>("email_code");
  const [mismatch, setMismatch] = React.useState(false);

  /*
    身份密钥两趟往返的状态。

    `identityKeyState` 收第一趟的回执（挑战、或「不可用」），`identityKeyMessage` 收
    对应的服务端文案，界面不另写一句。第二趟复用邮箱一侧的 `verifyState`。
  */
  const [identityKeyState, setIdentityKeyState] = React.useState<Awaited<
    ReturnType<typeof startRecoveryIdentityKeyAction>
  > | null>(null);
  const [identityKeyBusy, setIdentityKeyBusy] = React.useState(false);
  const [identityKeyMessage, setIdentityKeyMessage] = React.useState<{
    text: string;
    tone: "warning" | "error";
  } | null>(null);
  const identityKeyFormRef = React.useRef<HTMLFormElement>(null);
  const verifyFormRef = React.useRef<HTMLFormElement>(null);

  /*
    重发一格的状态：倒计时剩余秒数、当日剩余次数，以及需要显示的服务端文案。
    倒计时只决定按钮能否点；到点不会自动发信，免得用户没动手却收到一封信。
  */
  const [resendSecondsLeft, setResendSecondsLeft] = React.useState(0);
  const [remainingToday, setRemainingToday] = React.useState<number | null>(null);
  const [resendNotice, setResendNotice] = React.useState<{
    text: string;
    tone: "warning" | "error";
  } | null>(null);

  const [requestState, requestSubmit, requestPending] = useActionState(
    requestRecoveryCodeAction,
    null,
  );
  const [verifyState, verifySubmit, verifyPending] = useActionState(
    verifyRecoveryCodeAction,
    null,
  );
  const [resendState, resendSubmit, resendPending] = useActionState(
    resendRecoveryCodeAction,
    null,
  );
  const [completeState, completeSubmit, completePending] = useActionState(
    completePasswordRecoveryAction,
    null,
  );

  const requestChallengeState = useChallenge(
    challenge,
    requestState && !requestState.ok ? requestState.challenge : undefined,
  );

  /*
    验证码表单里的人机验证格。

    两处失败都可能带回指令：验证本身，以及重新发送。控件只有一格，所以取最近一次
    带回指令的一条。收拢写成渲染期的守卫（与 `useChallenge` 同一做法）：放进 effect
    会让控件晚一帧才重置，而该格正是「上一枚 token 失效」时唯一能救场的地方。
  */
  const [verifyDirective, setVerifyDirective] = React.useState<
    ChallengeDirective | undefined
  >(undefined);
  const [seenVerifyState, setSeenVerifyState] = React.useState(verifyState);
  const [seenResendState, setSeenResendState] = React.useState(resendState);

  if (verifyState !== seenVerifyState) {
    setSeenVerifyState(verifyState);

    if (verifyState && !verifyState.ok && verifyState.challenge) {
      setVerifyDirective(verifyState.challenge);
    }
  }

  if (resendState !== seenResendState) {
    setSeenResendState(resendState);

    if (resendState && !resendState.ok && resendState.challenge) {
      setVerifyDirective(resendState.challenge);
    }

    /*
      倒计时与当日剩余次数照单收下。当日上限用尽时显示服务端文案；冷却时不另显
      文案 —— 倒计时已经把「还要等多久」说清，再叠一句等于同一件事说两遍。
    */
    if (resendState && !resendState.ok) {
      setResendNotice({ text: resendState.message, tone: "error" });
    } else if (resendState) {
      setResendSecondsLeft(Math.ceil(resendState.data.retryAfterMs / 1000));
      setRemainingToday(resendState.data.remainingToday);
      setResendNotice(
        !resendState.data.sent && resendState.data.reason === "daily_limit"
          ? { text: resendState.data.message, tone: "warning" }
          : null,
      );
    }
  }

  const verifyChallengeState = useChallenge(challenge, verifyDirective);
  const completeChallengeState = useChallenge(
    challenge,
    completeState && !completeState.ok ? completeState.challenge : undefined,
  );

  /* 秒级倒计时。到 0 只把按钮解禁，不自动重发。 */
  React.useEffect(() => {
    if (resendSecondsLeft <= 0) return;

    const timer = window.setTimeout(() => {
      setResendSecondsLeft((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [resendSecondsLeft]);

  /*
    身份密钥面板里的人机验证格。

    两趟都可能带回指令：第一趟为「尚未拿到 token / 换一家」，第二趟为重交时的结果。
    控件只有一格，所以合成一条交给同一个 hook，两次指令都不会落空。
  */
  const identityKeyChallengeState = useChallenge(
    challenge,
    identityKeyState && !identityKeyState.ok && identityKeyState.challenge
      ? identityKeyState.challenge
      : verifyState && !verifyState.ok
        ? verifyState.challenge
        : undefined,
  );

  const completed = completeState?.ok === true;
  const verified = verifyState?.ok === true;

  const step = completed ? 3 : verified ? 2 : requestState?.ok ? 1 : 0;
  const ticket = verifyState?.ok ? verifyState.data.ticket : "";
  const identityKeyWorking = identityKeyBusy || verifyPending;

  /*
    首发之后开始倒计时。起点取设置里的间隔：验证码是上一步刚发出的，服务端真正拦
    重复发信的一侧按同一个数计算；本地只是把等待画出来。守卫与上面同一做法。
  */
  const [seenStep, setSeenStep] = React.useState(step);

  if (step !== seenStep) {
    setSeenStep(step);

    if (step === 1 && resend.enabled) {
      setResendSecondsLeft(resend.intervalSeconds);
    }
  }

  const resendExhausted = remainingToday === 0;
  const resendDisabled =
    resendPending || verifyPending || resendSecondsLeft > 0 || resendExhausted;

  /**
   * 重新发送：锚点与首发相同（邮箱 + iCerya ID），人机验证字段取自验证码所在的表单。
   *
   * 倒计时与当日剩余次数以服务端回执为准：本地倒计时把等待画出来，真正拦下重复
   * 发信的是服务端。
   */
  function resendCode(): void {
    const form = verifyFormRef.current;
    if (!form) return;

    setResendNotice(null);
    resendSubmit(new FormData(form));
  }

  /**
   * 通用身份密钥的路径：第一趟取挑战，浏览器完成断言，第二趟交响应。
   *
   * 两趟为何连在同一个处理函数里：断言必须在用户手势的近旁发起，中间不能插入一次
   * 「先报错、再重试」。所以顺序是「先取挑战、再立刻断言、最后交响应」，与登录
   * 第二步的 Passkey 路径同一判据。
   *
   * 第二趟复用 `verifyRecoveryCodeAction`，成功形状与邮箱验证码一侧逐字相同，因此
   * 步骤推导不必知道走的是哪一条。失败一律显示服务端 message，界面不另写一句。
   */
  async function verifyWithIdentityKey(): Promise<void> {
    const form = identityKeyFormRef.current;
    if (!form) return;

    setIdentityKeyBusy(true);
    setIdentityKeyMessage(null);

    const started = await startRecoveryIdentityKeyAction(null, new FormData(form));
    setIdentityKeyState(started);

    if (!started.ok) {
      setIdentityKeyMessage({ text: started.message, tone: "error" });
      setIdentityKeyBusy(false);
      return;
    }

    if (!started.data.available) {
      /*
        账号不存在、地址与 iCerya ID 对不上、账号尚无已登记的凭据 —— 服务端把三种
        情形做成同形，界面因此无需预判账号是否持有凭据，也就不会泄露该事实。
        就地切回邮箱验证码，提示留在上方。
      */
      setIdentityKeyMessage({ text: started.data.message, tone: "warning" });
      setMethod("email_code");
      setIdentityKeyBusy(false);
      return;
    }

    let assertion: Awaited<ReturnType<typeof startAuthentication>>;
    try {
      assertion = await startAuthentication({
        optionsJSON: started.data.options,
      });
    } catch {
      /* 用户取消，或设备上无可用凭据。取消是用户的选择，不报成错误。 */
      setIdentityKeyBusy(false);
      return;
    }

    const formData = new FormData(form);
    formData.set("method", "identity_key");
    formData.set(
      "identityKey",
      JSON.stringify({ challenge: started.data.challenge, response: assertion }),
    );

    setIdentityKeyBusy(false);
    verifySubmit(formData);
  }

  if (step === 3) {
    return (
      <Card className="w-full">
        <CardContent className="space-y-4 py-10 text-center">
          <CircleCheckIcon className="mx-auto size-10 text-success" />
          <h1 className="text-lg font-semibold tracking-tight">密码已重置</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            所有已登录的设备均已退出。请使用新密码重新登录。
          </p>
          <div className="flex justify-center pt-2">
            <Button nativeButton={false} render={<Link href="/login" />}>
              返回登录
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full">
      <CardContent className="space-y-6 py-8">
        <StepProgress current={step} />

        {step === 0 ? (
          <form action={requestSubmit} className="space-y-4">
            <p className="text-sm text-muted-foreground">
              填写账号的邮箱与 iCerya ID，下一步验证身份。
            </p>

            <div className="space-y-1.5">
              <Label htmlFor="recovery-email">邮箱</Label>
              <Input
                id="recovery-email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <FieldError state={requestState} name="email" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="recovery-username">iCerya ID</Label>
              <Input
                id="recovery-username"
                name="username"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
              <FieldError state={requestState} name="username" />
            </div>

            <CaptchaField state={requestChallengeState} />

            <FormMessage state={requestState} />

            <Button type="submit" className="w-full" disabled={requestPending}>
              {requestPending ? "正在发送…" : "发送验证码"}
            </Button>

            <BackHome />
          </form>
        ) : null}

        {step === 1 ? (
          <div className="space-y-4">
            {/*
              中性提示：账号是否存在不影响回执，因此不写「已发送到某某邮箱」。
            */}
            <p className="rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              如果该邮箱与 iCerya ID 匹配，验证码已发出。
            </p>

            {identityKeyMessage ? (
              <p
                role="alert"
                className={cn(
                  "rounded-lg border px-3 py-2 text-xs leading-relaxed",
                  identityKeyMessage.tone === "error"
                    ? "border-destructive/30 bg-destructive/10 text-destructive"
                    : "border-warning/40 bg-warning/10 text-foreground",
                )}
              >
                {identityKeyMessage.text}
              </p>
            ) : null}

            {assistMode ? (
              <div className="space-y-4 rounded-lg border border-warning/40 bg-warning/10 px-4 py-4">
                <div className="flex items-start gap-2.5">
                  <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" />
                  <p className="text-sm leading-relaxed text-foreground">
                    {assistMessage}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => setAssistMode(false)}
                >
                  返回
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <MethodCard
                  title="邮箱验证码"
                  description={`邮件中的 ${codeLength} 位数字，有效期有限。`}
                  selected={method === "email_code"}
                  onSelect={() => setMethod("email_code")}
                />

                {availableMethods.includes("identity_key") ? (
                  <MethodCard
                    title="通用身份密钥"
                    description="使用设备上已登记的凭据完成验证。"
                    selected={method === "identity_key"}
                    onSelect={() => setMethod("identity_key")}
                  />
                ) : null}

                <MethodCard
                  title="信息辅助验证"
                  description="由服务端结合账号信息判断。"
                  selected={false}
                  onSelect={() => setAssistMode(true)}
                />
              </div>
            )}

            {/*
              辅助验证这条路本轮走不通，因此不渲染验证表单：表单若留在 DOM 里，
              用户会在读到失败提示的同时仍能提交一份验证码。切回来时状态还在，
              原因是没有清 `verifyState`，草稿字段也由组件状态保留。
            */}
            {assistMode ? null : method === "identity_key" ? (
              /*
                身份密钥走两趟，两趟都要人机验证字段，所以控件摆在面板里，与邮箱
                验证码一侧同源。第一趟的按钮兼作取挑战 —— 断言必须紧跟一次用户
                手势之后发起。
              */
              <form
                ref={identityKeyFormRef}
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void verifyWithIdentityKey();
                }}
              >
                <input type="hidden" name="email" value={email} />
                <input type="hidden" name="username" value={username} />

                <p className="text-xs leading-relaxed text-muted-foreground">
                  在设备上完成一次身份密钥验证，通过即进入下一步。
                </p>

                <CaptchaField state={identityKeyChallengeState} />

                <FormMessage state={verifyState} />

                <Button
                  type="submit"
                  className="w-full"
                  disabled={identityKeyWorking}
                >
                  {identityKeyWorking ? "正在验证…" : "使用通用身份密钥验证"}
                </Button>
              </form>
            ) : (
              <form ref={verifyFormRef} action={verifySubmit} className="space-y-4">
                <input type="hidden" name="method" value={method} />
                <input type="hidden" name="email" value={email} />
                <input type="hidden" name="username" value={username} />

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="recovery-code">验证码</Label>
                    {resend.enabled ? (
                      <button
                        type="button"
                        onClick={resendCode}
                        disabled={resendDisabled}
                        className="text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60"
                      >
                        {resendPending
                          ? "正在发送…"
                          : resendSecondsLeft > 0
                            ? `重新发送（${resendSecondsLeft} 秒）`
                            : "重新发送验证码"}
                      </button>
                    ) : null}
                  </div>
                  <Input
                    id="recovery-code"
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={codeLength}
                  />
                  <FieldError state={verifyState} name="code" />
                </div>

                {resendNotice ? (
                  <p
                    role="alert"
                    className={cn(
                      "rounded-lg border px-3 py-2 text-xs leading-relaxed",
                      resendNotice.tone === "error"
                        ? "border-destructive/30 bg-destructive/10 text-destructive"
                        : "border-warning/40 bg-warning/10 text-foreground",
                    )}
                  >
                    {resendNotice.text}
                  </p>
                ) : null}

                <CaptchaField state={verifyChallengeState} />

                <FormMessage state={verifyState} />

                <Button
                  type="submit"
                  className="w-full"
                  disabled={verifyPending}
                >
                  {verifyPending ? "正在验证…" : "验证"}
                </Button>
              </form>
            )}
          </div>
        ) : null}

        {step === 2 ? (
          <form
            action={completeSubmit}
            className="space-y-4"
            onSubmit={(event) => {
              const data = new FormData(event.currentTarget);
              const password = String(data.get("password") ?? "");
              const confirmPassword = String(data.get("confirmPassword") ?? "");

              if (password !== confirmPassword) {
                event.preventDefault();
                setMismatch(true);
                return;
              }

              setMismatch(false);
            }}
          >
            <input type="hidden" name="ticket" value={ticket} />

            <div className="space-y-1.5">
              <Label htmlFor="recovery-password">新密码</Label>
              <Input
                id="recovery-password"
                name="password"
                type="password"
                autoComplete="new-password"
                onChange={() => setMismatch(false)}
              />
              <p className="text-xs text-muted-foreground">
                至少 {PASSWORD_MIN_LENGTH} 位。
              </p>
              <FieldError state={completeState} name="password" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="recovery-confirm">确认新密码</Label>
              <Input
                id="recovery-confirm"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                onChange={() => setMismatch(false)}
              />
              {mismatch ? (
                <p className="text-xs text-destructive" role="alert">
                  {PASSWORD_MISMATCH_MESSAGE}
                </p>
              ) : null}
              <FieldError state={completeState} name="confirmPassword" />
            </div>

            <CaptchaField state={completeChallengeState} />

            <FormMessage state={completeState} />

            <Button type="submit" className="w-full" disabled={completePending}>
              {completePending ? "正在保存…" : "重置密码"}
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * 验证方式的一张可选卡片。
 *
 * 选中态与未选中态共用同一套版式，只改边框与底色：方式多于一项时，用户要能一眼
 * 看出当前走的是哪一种。
 */
function MethodCard({
  title,
  description,
  selected,
  onSelect,
}: {
  title: string;
  description: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "w-full rounded-lg border px-4 py-3 text-left transition-colors",
        selected
          ? "border-primary/60 bg-primary/5"
          : "border-border/70 hover:bg-muted",
      )}
    >
      <span className="block text-sm font-medium">{title}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground">
        {description}
      </span>
    </button>
  );
}

/** 三步进度条。`current` 是 0 起的步骤序号。 */
function StepProgress({ current }: { current: number }) {
  const steps = ["验证身份", "设置新密码", "完成"];

  return (
    <ol className="flex items-center gap-2">
      {steps.map((label, index) => (
        <li key={label} className="flex flex-1 items-center gap-2">
          <span
            aria-current={index === current ? "step" : undefined}
            className={cn(
              "grid size-6 shrink-0 place-items-center rounded-full border text-[11px] font-medium",
              index <= current
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground",
            )}
          >
            {index + 1}
          </span>
          <span
            className={cn(
              "truncate text-xs",
              index === current ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {label}
          </span>
          {index < steps.length - 1 ? (
            <span
              aria-hidden
              className={cn(
                "h-px flex-1",
                index < current ? "bg-primary" : "bg-border",
              )}
            />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

type AnyState =
  | { ok: true; data: unknown }
  | { ok: false; message: string; fieldErrors?: Record<string, string[]> }
  | null;

function FieldError({ state, name }: { state: AnyState; name: string }) {
  if (!state || state.ok) return null;

  const message = state.fieldErrors?.[name]?.[0];
  if (!message) return null;

  return (
    <p className="text-xs text-destructive" role="alert">
      {message}
    </p>
  );
}

/** 只显示未被任何字段承载的整体错误，避免同一句话出现两次。 */
function FormMessage({ state }: { state: AnyState }) {
  if (!state || state.ok) return null;

  if (Object.keys(state.fieldErrors ?? {}).length > 0) return null;

  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      {state.message}
    </p>
  );
}

function BackHome() {
  return (
    <p className="text-center text-sm text-muted-foreground">
      <Link href="/login" className="underline-offset-4 hover:underline">
        返回登录
      </Link>
    </p>
  );
}
