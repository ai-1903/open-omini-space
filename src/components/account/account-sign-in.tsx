"use client";

import Link from "next/link";
import { useState } from "react";

import { AuthDialog } from "@/components/auth/auth-dialog";
import { loginPageHref } from "@/lib/auth/login-next";

/*
  `/account` 的「还没登录」态。

  ── 为什么就地弹登录框，而不是把人送回首页 ──────────────────────────────
  与 `consent-sign-in.tsx` 逐字同一条理由：把人送去别处再指望他自己找回来，
  多半就回不来了。这里就地开框，`AuthDialog` 登录成功后会 `router.refresh()`，
  而这个页面是 Server Component —— 刷新之后就渲染成「跳去自己的用户中心」。

  ⚠️ 人机验证那两项由**服务端**算好传进来（`resolveClientChallenge`），
  客户端不自己挑提供方 —— 完整论证见 `lib/security/challenge.ts`。
*/

type AuthDialogProps = React.ComponentProps<typeof AuthDialog>;

export function AccountSignIn({
  loginChallenge,
  registerChallenge,
  captchaEnabled,
  allowRegistration,
  allowPasswordReset,
  loginEntry = "dialog",
}: {
  loginChallenge: AuthDialogProps["loginChallenge"];
  registerChallenge: AuthDialogProps["registerChallenge"];
  /**
   * 人机验证总开关（`security.captcha.enabled`），由 `AccountSignInGate` 在服务端读好
   * 传入。此处仅转发给登录窗：该开关决定「本次无需验证时该格显示安全状态条，还是
   * 完全不显示」。
   */
  captchaEnabled: AuthDialogProps["captchaEnabled"];
  /** 站主关掉注册时**不摆**那个必然失败的入口（真正的把关在 `registerAction`）。 */
  allowRegistration: boolean;
  /** 同上，但判的是找回密码那条链路（`security.email.verifyOnReset`）。 */
  allowPasswordReset?: AuthDialogProps["allowPasswordReset"];
  /** 站内入口的登录形态，取自服务端 `resolveLoginEntry()`。 */
  loginEntry?: "dialog" | "page";
}) {
  const [open, setOpen] = useState(false);
  const toPage = loginEntry === "page";

  return (
    <>
      <div className="mx-auto w-full max-w-sm rounded-2xl border border-border/70 bg-background p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold tracking-tight">请先登录</h1>

        <p className="mt-2 text-sm text-muted-foreground">
          登录之后你会回到这里。
        </p>

        {toPage ? (
          <Link
            href={loginPageHref()}
            className="mt-6 block w-full rounded-lg bg-primary px-4 py-2 text-center text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            登录
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="mt-6 w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            登录
          </button>
        )}
      </div>

      {toPage ? null : (
        <AuthDialog
          open={open}
          onOpenChange={setOpen}
          defaultTab="login"
          allowRegistration={allowRegistration}
          allowPasswordReset={allowPasswordReset}
          captchaEnabled={captchaEnabled}
          loginChallenge={loginChallenge}
          registerChallenge={registerChallenge}
        />
      )}
    </>
  );
}
