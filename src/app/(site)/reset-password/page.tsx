import type { Metadata } from "next";

import { ResetPasswordForm } from "@/components/account/password-reset-forms";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import Link from "next/link";

/**
 * 邮件里那条重置链接落到的地方。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这一页在 GET 的时候**不写库**，与 `/verify-email` 正相反
 * ══════════════════════════════════════════════════════════════════════════
 * 那一页可以在渲染时核销令牌，因为它的动作是幂等的、点一下就好了。这里不行：
 * 这一页要带用户去一个重置密码的表单，如果令牌在 GET 那一刻就烧掉，用户点开
 * 自己的邮件会看到「这个链接已经用过了」。
 *
 * 而邮件扫描器与链接预取**会**先 GET 一下 —— 所以那不是理论风险，是会稳定复现的
 * 支持工单。令牌在用户按下提交的那一刻才由 `resetPasswordWithTokenAction` 核销。
 *
 * ── 没有令牌时不说「无效」 ──────────────────────────────────────────────
 * 直接访问这一页（不带查询参数）是一个很常见的动作：用户把它存进了书签，或者从
 * 别处猜到了地址。那时说「链接无效」是错的 —— 他还没有链接。所以这里指他去申请
 * 一封，而不是报一个他没犯的错。
 */
export const metadata: Metadata = { title: "重置密码" };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = params.token;
  const token = typeof raw === "string" ? raw : "";

  const challenge = await resolveClientChallenge("auth.passwordReset");

  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-md items-center px-4">
      {token === "" ? (
        <Card className="w-full">
          <CardContent className="space-y-4 py-10 text-center">
            <h1 className="text-lg font-semibold tracking-tight">
              重置密码
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              请查看邮件并点击其中的链接以完成重置密码。
            </p>
            <div className="flex justify-center pt-2">
              <Button
                nativeButton={false}
                render={<Link href="/forgot-password" />}
              >
                重置密码
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <ResetPasswordForm token={token} challenge={challenge} />
      )}
    </div>
  );
}
