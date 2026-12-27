"use client";

import { MailCheckIcon, MailWarningIcon } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/feedback/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestEmailChangeAction, resendEmailVerificationAction } from "@/lib/actions/email";

/**
 * 邮箱那一行的状态与重发。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 两种「空」不是一回事
 * ══════════════════════════════════════════════════════════════════════════
 *  · 邮箱**本身**为空 —— 联邦登录建出来的账号没有本地邮箱。那一行要说的是
 *    「这个账号没有邮箱」，而不是「邮箱没验证」。混成一句的话，从统一身份进来的
 *    人会去找一个根本不存在的验证按钮。
 *  · 邮箱有值、`emailVerifiedAt` 为空 —— 才是「未验证」。这时才给重发。
 *
 * ── 为什么没有「验证」按钮 ────────────────────────────────────────────────
 * 验证是**从邮件里点链接回来**完成的，落到 `/verify-email?token=…` 那一页自己核销。
 * 这里能做、也只该做的，是**重发**一封。
 *
 * ⚠️ 所以这一块没有「输入验证码」那一套 —— 服务端就没有那样一条路。
 * 摆一个输码框出来，等于让人等着一个永远不会来的码。
 *
 * ── 更改邮箱为什么在这一块里，而不是另一块 ──────────────────────────────
 * 它与验证是同一件事的两半：改邮箱**就是**「发一封信到新地址、点开它、这才生效」。
 * 分成两块的话，用户要跑两个地方才知道「我改了没有」。
 *
 * ⚠️ 而「改完之后邮箱是什么」有一个不好懂的中间态：信发出去了、人还没点，账号上
 * 仍是**旧地址**，旧地址仍然能登录。所以改完之后那句话必须说出来，不能让用户以为
 * 点一下保存就换了 —— 他会拿新地址去登录，然后登不进来。
 */
export function EmailVerificationPanel({
  email,
  verifiedAt,
  allowChange = false,
}: {
  email: string | null;
  /** 验证时刻（ISO）。`null` 是没验过。 */
  verifiedAt: string | null;
  /**
   * 要不要摆「更改邮箱」那个入口。
   *
   * ⚠️ 判据是服务端的 `security.email.verifyOnChange`（`getEmailVerificationPolicy()`
   * 的 `onChange`）。关着时那条路被 `requestEmailChangeAction` 一律拒绝，所以摆一个
   * 点进去只会看到「此功能当前未启用」的入口，比不摆更差。
   */
  allowChange?: boolean;
}) {
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [sent, setSent] = React.useState(false);

  const [changing, setChanging] = React.useState(false);
  const [nextEmail, setNextEmail] = React.useState("");
  const [changeMessage, setChangeMessage] = React.useState<string | null>(null);
  const [changeSent, setChangeSent] = React.useState(false);
  const [changeErrors, setChangeErrors] = React.useState<string[]>([]);

  async function changeEmail(): Promise<void> {
    setBusy(true);
    setChangeMessage(null);
    setChangeErrors([]);

    const result = await requestEmailChangeAction({ email: nextEmail });

    setBusy(false);

    if (!result.ok) {
      setChangeMessage(result.message);
      setChangeErrors(result.fieldErrors?.email ?? []);
      return;
    }

    /*
      成功之后**只**说「信已发出」，不说「邮箱已改成 X」。

      那一刻账号上仍然是旧地址（见文件头那段），说成「已改成 X」会让用户直接拿
      新地址去登录，然后登不进来 —— 而他会以为自己被锁了。
    */
    setChangeSent(true);
  }

  function closeChange(): void {
    setChanging(false);
    setNextEmail("");
    setChangeMessage(null);
    setChangeErrors([]);
    setChangeSent(false);
  }

  async function resend(): Promise<void> {
    setBusy(true);
    setMessage(null);

    const result = await resendEmailVerificationAction();

    setBusy(false);

    if (!result.ok) {
      /*
        ⚠️ **原样显示服务端那句话**，不在这里拼一句自己的。

        限流那两条（冷却期没到 / 今天发满了）是两句不同的话，指向两个不同的动作 ——
        抹成一句「发送失败」的话，第二种人会一直点下去。
      */
      setMessage(result.message);
      return;
    }

    setSent(true);
  }

  return (
    <div className="space-y-3 rounded-xl border border-border/70 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">邮箱</span>

        {email === null ? null : verifiedAt === null ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <MailWarningIcon aria-hidden className="size-3.5" />
            未验证
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <MailCheckIcon aria-hidden className="size-3.5" />
            已验证
          </span>
        )}
      </div>

      {email === null ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          这个账号没有可验证的邮箱地址。
        </p>
      ) : (
        <>
          <p className="text-sm">{email}</p>

          {verifiedAt === null ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              未收到验证邮件时，可在此重新发送。
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {verifiedAt === null ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void resend()}
              >
                {busy ? "正在发送…" : "重新发送验证邮件"}
              </Button>
            ) : null}

            {allowChange ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setChanging(true)}
              >
                更改邮箱
              </Button>
            ) : null}
          </div>

          {sent ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              验证邮件已发送。请查收并点击其中的链接。
            </p>
          ) : null}
        </>
      )}

      {message !== null ? (
        <p className="text-xs leading-relaxed text-destructive">{message}</p>
      ) : null}

      <Drawer
        open={changing}
        onOpenChange={(next) => {
          if (!next) closeChange();
        }}
        title="更改邮箱"
        description="iCerya 需要进行安全验证，你将会收到一封安全验证邮件，然后你可以继续操作。"
        width="sm"
      >
        {changeSent ? (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed">
              我们向你发送了一封邮件以确保安全。请检查你的收件箱或垃圾邮件，按照邮件提示
              继续操作。
            </p>
            <Button onClick={closeChange}>知道了</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="nextEmail">新邮箱地址</Label>
              <Input
                id="nextEmail"
                type="email"
                autoComplete="email"
                value={nextEmail}
                onChange={(event) => setNextEmail(event.target.value)}
              />
              {changeErrors[0] ? (
                <p className="text-xs text-destructive">{changeErrors[0]}</p>
              ) : null}
            </div>

            {changeMessage !== null ? (
              <p className="text-sm text-destructive">{changeMessage}</p>
            ) : null}

            <div className="flex gap-2 pt-1">
              <Button disabled={busy} onClick={() => void changeEmail()}>
                {busy ? "正在发送…" : "发送验证邮件"}
              </Button>
              <Button variant="ghost" onClick={closeChange}>
                取消
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
