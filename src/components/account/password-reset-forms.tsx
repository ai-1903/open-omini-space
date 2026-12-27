"use client";

import Link from "next/link";
import { useActionState } from "react";

import { CaptchaField } from "@/components/security/captcha-field";
import { useChallenge } from "@/components/security/use-challenge";
import type { ClientChallenge } from "@/lib/security/challenge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import {
  requestPasswordResetAction,
  resetPasswordWithTokenAction,
} from "@/lib/actions/password-reset";

/**
 * 找回密码这条链路上的两张表单。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么两张放在一个文件里
 * ══════════════════════════════════════════════════════════════════════════
 * 它们是同一条链路的头和尾，中间隔着用户去收信的那几分钟。分开放的话，改口径时
 * 很容易只改一张 —— 而这两张必须说同样的话：申请那一页说「重置邮件已发送」，
 * 重置那一页说「密码已重置」，两句都成立才叫走通。
 *
 * ── 两张表单各自的人机验证 ──────────────────────────────────────────────
 * 服务端那两个 action 里各有一道 `screenAction("auth.passwordReset", formData)`，
 * 所以两张都要摆控件。这不是重复：两道之间隔着用户去收信的那几分钟，第一道挡不住
 * 「有人拿着一批令牌在批量试」。
 */

/** 申请：填用户名或邮箱。 */
export function RequestResetForm({
  challenge,
}: {
  challenge: ClientChallenge | null;
}) {
  const [state, submit, pending] = useActionState(
    requestPasswordResetAction,
    null,
  );

  const challengeState = useChallenge(
    challenge,
    state && !state.ok ? state.challenge : undefined,
  );

  /*
    ⚠️ 成功那一屏**不透露**这个账号在不在。

    服务端的 action 在这两种情形上返回值逐字相同（防枚举），所以这里也只能说同一句
    话。写成「已发送到你的邮箱」会在账号不存在时变成一句谎话，而写成「如果这个账号
    存在」又暗示了本站确实查过 —— 正确的做法是与登录那句「用户名或密码不正确」同一个
    口径：只说发生了什么，不说查到了什么。
  */
  if (state?.ok) {
    return (
      <Outcome
        title="重置邮件已发送"
        description="链接 30 分钟内有效。"

      />
    );
  }

  return (
    <Card className="w-full">
      <CardContent className="py-8">
        <form action={submit} className="space-y-4">
          {(() => {
            const identifierError = state && !state.ok ? state.fieldErrors?.identifier?.[0] : undefined;
            return (
              <FormField id="identifier" label="用户名或邮箱" error={identifierError}>
                <Input
                  id="identifier"
                  name="identifier"
                  autoComplete="username"
                  aria-invalid={identifierError ? true : undefined}
                  aria-describedby={identifierError ? "identifier-error" : undefined}
                />
              </FormField>
            );
          })()}

          <CaptchaField state={challengeState} />

          {state && !state.ok && state.message ? (
            <p className="text-sm text-destructive">{state.message}</p>
          ) : null}

          <Button type="submit" disabled={pending} className="w-full">
            {pending ? "正在发送…" : "发送重置邮件"}
          </Button>

          <p className="text-center text-sm text-muted-foreground">
            <Link href="/" className="underline-offset-4 hover:underline">
              返回首页
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

/** 重置密码。令牌从地址里来，藏在表单里往下传。 */
export function ResetPasswordForm({
  token,
  challenge,
}: {
  token: string;
  challenge: ClientChallenge | null;
}) {
  const [state, submit, pending] = useActionState(
    resetPasswordWithTokenAction,
    null,
  );

  const challengeState = useChallenge(
    challenge,
    state && !state.ok ? state.challenge : undefined,
  );

  /*
    ⚠️ 成功之后是**换一屏**，不是就地弹一句。

    重置密码这一步会把这个账号在两个 scope 上的所有会话都踢掉（服务端那一侧做的），
    所以用户下一步必然是去登录。停在一张还填着密码的表单上，他会以为没成功。
  */
  if (state?.ok) {
    return (
      <Outcome
        title="密码已重置"
        description="所有已登录的设备均已退出。请使用新密码重新登录。"
      />
    );
  }

  return (
    <Card className="w-full">
      <CardContent className="py-8">
        <form action={submit} className="space-y-4">
          {/* 令牌随表单走。它只在提交那一刻被核销。 */}
          <input type="hidden" name="token" value={token} />

          {(() => {
            const passwordError = state && !state.ok ? state.fieldErrors?.password?.[0] : undefined;
            return (
              <FormField id="password" label="新密码" error={passwordError}>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  aria-invalid={passwordError ? true : undefined}
                  aria-describedby={passwordError ? "password-error" : undefined}
                />
              </FormField>
            );
          })()}

          <CaptchaField state={challengeState} />

          {state && !state.ok && state.message ? (
            <p className="text-sm text-destructive">{state.message}</p>
          ) : null}

          <Button type="submit" disabled={pending} className="w-full">
            {pending ? "正在保存…" : "重置密码"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

/** 一句话的结果屏。与 `/verify-email` 那一页同一副样子。 */
function Outcome({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <Card className="w-full">
      <CardContent className="space-y-4 py-10 text-center">
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {description}
        </p>
        <div className="flex justify-center pt-2">
          <Button nativeButton={false} render={<Link href="/" />}>
            返回首页
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
