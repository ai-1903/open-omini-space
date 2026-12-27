import type { Metadata } from "next";
import Link from "next/link";

import { PasswordRecoveryFlow } from "@/components/account/password-recovery-flow";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  PASSWORD_RESET_UNAVAILABLE_MESSAGE,
  getPasswordRecoveryPolicy,
} from "@/lib/email/settings";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { getAssistVerifyFailureMessage } from "@/lib/settings/assist-verify-value";

/**
 * 重置密码。
 *
 * 自助链路分三步：填写邮箱与 iCerya ID、完成身份验证、设置两次新密码。邮件里链接指向
 * 的 `/reset-password` 是另一条路（站长协助重置），两者共用同一张凭据表。
 *
 * 自助链路不可用时呈现拒绝态，文案用服务端常量：不摆一张必然失败的表单。
 *
 * 「信息辅助验证」的失败提示由站主在设置里改，因此在页面（服务端）读出来，以 prop
 * 交给流程组件：客户端组件 import 不了 `server-only` 的读取函数。
 */
export const metadata: Metadata = { title: "重置密码" };

export default async function ForgotPasswordPage() {
  const policy = await getPasswordRecoveryPolicy();

  if (!policy.enabled) {
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-md items-center px-4">
        <Card className="w-full">
          <CardContent className="space-y-4 py-10 text-center">
            <h1 className="text-lg font-semibold tracking-tight">重置密码</h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {PASSWORD_RESET_UNAVAILABLE_MESSAGE}
            </p>
            <div className="flex justify-center pt-2">
              <Button nativeButton={false} render={<Link href="/login" />}>
                返回登录
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const [challenge, assistMessage] = await Promise.all([
    resolveClientChallenge("auth.passwordReset"),
    getAssistVerifyFailureMessage(),
  ]);

  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-md items-center px-4">
      <PasswordRecoveryFlow
        challenge={challenge}
        codeLength={policy.codeLength}
        availableMethods={policy.methods}
        assistMessage={assistMessage}
        resend={policy.resend}
      />
    </div>
  );
}
