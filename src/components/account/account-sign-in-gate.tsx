import { AccountSignIn } from "@/components/account/account-sign-in";
import { resolveLoginEntry } from "@/lib/auth/login-entry";
import { getEmailVerificationPolicy } from "@/lib/email/settings";
import { getRegistrationPolicy } from "@/lib/registration";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { getSecurityPolicy } from "@/lib/security/policy";

/**
 * 「你还不是登录状态」时给的那一屏。
 *
 * ⚠️ 抽出来是因为它现在有三个入口（`/account`、用户中心、用户中心的账户设置），
 * 而它要的三样东西（注册开关、两次人机验证挑战）**每一次都要重新解析** ——
 * 三处各写一遍的话，漏掉人机验证那一处的症状是「这一页的登录框不弹验证」，
 * 那要靠对比两个页面才看得出来。
 */
export async function AccountSignInGate() {
  const [
    registration,
    emailPolicy,
    loginChallenge,
    registerChallenge,
    security,
    loginEntry,
  ] = await Promise.all([
    getRegistrationPolicy(),
    getEmailVerificationPolicy(),
    resolveClientChallenge("auth.login"),
    resolveClientChallenge("auth.register"),
    /*
      人机验证总开关。上方两次挑战解析读的是同一份已缓存策略，不多一次查询；
      该开关决定登录窗中该格「本次无需验证时显示安全状态条，还是完全不显示」。
    */
    getSecurityPolicy(),
    /*
      站内入口的登录形态：关闭登录窗时，本屏按钮改为跳独立登录页。
    */
    resolveLoginEntry("inline"),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-5xl items-center justify-center px-4 py-20">
      <AccountSignIn
        loginEntry={loginEntry}
        loginChallenge={loginChallenge}
        captchaEnabled={security.captchaEnabled}
        allowPasswordReset={emailPolicy.onReset}
        registerChallenge={registerChallenge}
        allowRegistration={registration.allowed}
      />
    </div>
  );
}
