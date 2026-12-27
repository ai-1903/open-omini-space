import type { Metadata } from "next";

import { MailWarningIcon } from "lucide-react";
import { redirect } from "next/navigation";

import { Card, CardContent } from "@/components/ui/card";
import { emailActivationRequiredFor } from "@/lib/auth/email-gate";
import { getCurrentUser } from "@/lib/auth/session";
import { getUserById } from "@/lib/services/users";

import { EmailPendingActions } from "./pending-actions";

/**
 * 「等邮箱验证」该页。
 *
 *
 * 为何是一个独立地址，而不是一段内嵌提示
 *
 * 「注册时强制验证」开着时，未激活的人会被前台布局送到此处。做成一个独立页面
 * 而不是在每个页面顶上设一条横幅，理由有两个：
 *
 * 1. 横幅可以被忽略。而此事不是「提示」，是「账号功能此刻不可用」—— 把人
 *      留在首页看一条横幅，他会继续点每一篇能点的地方，然后在每个写操作上撞一次
 *      FORBIDDEN；
 * 2. 此处只有两件事可做：重发验证信、退出登录。页面因此能给出一个明确的
 *      下一步，而不是十几个看得见摸不着的功能入口。
 *
 * ── 其自身不做任何写操作
 * 重发与退出都在客户端组件（`pending-actions.tsx`）里走 Server Action。该页
 * 只读会话与用户行 —— 与 `/verify-email` 该页（在 GET 时核销令牌）正好相反：
 * 另一端的写操作是幂等的核销，此端无任何可以幂等的写入。
 *
 * ── 两种「不该在此处」的处理
 * · 未登录：去看 `/login`（该页要显示「验证信发到哪个地址」，无身份就说不出来）；
 *   · 不需要验证（策略关着、已验证、或是管理员）：回首页 —— 让人停在一个已经
 * 不成立的等待页上，比不显示其更困惑。
 */
export const metadata: Metadata = { title: "等待邮箱验证" };

/**
 * 遮蔽邮箱地址：保留首字符与完整域名。
 *
 * 目的不是保密（此为用户自身的邮箱），而是别让完全地址占据页面的视觉重心 ——
 * 该页最该被看见的是「还差一步」与两个按钮。域名完全保留，因为看错域名
 * （`qq.com` / `qq.con`）是此类注册最实际的错误，而首字符足以让人对上号。
 */
function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");

  if (at <= 0) return "***";

  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const head = local.slice(0, 1);

  return `${head}${"***"}@${domain}`;
}

export default async function EmailPendingPage(
  props: PageProps<"/verify-email/pending">,
) {
  const sent = (await props.searchParams).sent;
  const sendState = sent === "ok" || sent === "failed" ? sent : null;
  const sendFailed = sendState === "failed";

  const sessionUser = await getCurrentUser();

  if (sessionUser === null) redirect("/login");

  /*
 用其而不是直接展示 `sessionUser.email`：`getCurrentUser()` 取的是全行原始
 数据，而用户中心该条读路径（`getUserById()`）负责把受保护字段解开。今天邮箱
 的明文列还在双写，直接读也能用 —— 但等到旧列停写，该页会显示一串 `enc:v2:`，
 而该类错误只有在有人真的走到该页时才会被发现。
  */
  const user = await getUserById(sessionUser.id);
  if (user === null) redirect("/login");

 // 策略可能在页面开着的期间被关闭，或者用户在另一个标签页里验证完成了。
  if (!(await emailActivationRequiredFor(user))) redirect("/");

  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-md items-center px-4">
      <Card className="w-full">
        <CardContent className="space-y-5 py-10 text-center">
          <div className="mx-auto grid size-11 place-items-center rounded-full bg-muted">
            <MailWarningIcon aria-hidden className="size-5" />
          </div>

          <div className="space-y-2">
            <h1 className="text-lg font-semibold tracking-tight">
              {sendFailed ? "验证邮件未能发送" : "请先验证邮箱"}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {sendFailed ? "账号已创建，但验证邮件没能发送至 " : null}
              {sendFailed ? (
                <span className="text-foreground">{maskEmail(user.email)}</span>
              ) : null}
              {sendFailed
                ? "。点击下方「重新发送」再试一次；若仍失败，请联系站点管理员。"
                : null}
              {sendState === "ok" ? "验证邮件已发送至 " : null}
              {sendState === "ok" ? (
                <span className="text-foreground">{maskEmail(user.email)}</span>
              ) : null}
              {sendState === "ok"
                ? "。点击邮件中的链接完成验证后，账号功能恢复使用。"
                : null}
              {sendState === null ? "请查收发送至 " : null}
              {sendState === null ? (
                <span className="text-foreground">{maskEmail(user.email)}</span>
              ) : null}
              {sendState === null
                ? " 的验证邮件，并点击其中的链接完成验证。"
                : null}
            </p>
          </div>

          <p className="text-xs leading-relaxed text-muted-foreground">
            {sendFailed
              ? "验证链接 30 分钟内有效。请先重新发送一封验证邮件。"
              : "验证链接 30 分钟内有效。未收到邮件时可以重新发送一封。"}
          </p>

          <EmailPendingActions />
        </CardContent>
      </Card>
    </div>
  );
}
