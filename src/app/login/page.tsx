import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { LoginPanel } from "@/components/auth/login-panel";
import {
  AuthScreen,
  type AuthScreenLayout,
} from "@/components/identity/auth-screen";
import { LOGIN_NEXT_PARAM, safeNextPath } from "@/lib/auth/login-next";
import { getCurrentUser } from "@/lib/auth/session";
import {
  getEmailVerificationPolicy,
  isEmailVerificationAvailable,
} from "@/lib/email/settings";
import { resolveSsoEntry } from "@/lib/identity/sso-entry";
import { getRegistrationPolicy } from "@/lib/registration";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { getSecurityPolicy } from "@/lib/security/policy";
import { expandFooterText, type SiteIcons } from "@/lib/settings/chrome";
import {
  loginChecklistFor,
  loginChecklistItems,
  type LoginScreen,
} from "@/lib/settings/login-screen";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { getSiteConfig, getSiteIcons } from "@/lib/site-settings";
import { parseLoginScreen } from "@/lib/validation/login-screen";

/**
 * 独立登录页。
 *
 * 该页不在 `(site)` 路由组里：登录页自带排版、图标与背景，站点页头页脚会与登录页重复。
 * 页面本体由 `AuthScreen` 承担，表单由 `AuthPanel` 承担，与顶栏登录窗共用同一份
 * 表单实现。
 *
 * 何时进入该页由服务端判（见 `users.loginDialogEnabled`）：该开关关着时，站内的
 * 登录与注册都落到此处。
 */
export const metadata: Metadata = { title: "登录" };

/** 横版图标：浅色与深色两个上传位，留空的位置回退站点图标的对应位置。 */
function wideIconSet(icons: SiteIcons, screen: LoginScreen): SiteIcons {
  return {
    light: {
      ...icons.light,
      header: screen.wideIconLight || icons.light.header,
    },
    dark: {
      ...icons.dark,
      header: screen.wideIconDark || icons.dark.header,
    },
    darkFollowsLight: icons.darkFollowsLight,
  };
}

export default async function LoginPage(props: PageProps<"/login">) {
  const params = await props.searchParams;
  const rawNext = params[LOGIN_NEXT_PARAM];
  const redirectTo =
    safeNextPath(typeof rawNext === "string" ? rawNext : null) ?? "/";

  const [
    config,
    icons,
    user,
    registration,
    emailPolicy,
    loginChallenge,
    registerChallenge,
    security,
    ssoEntry,
    identityName,
    rawScreen,
  ] = await Promise.all([
    getSiteConfig(),
    getSiteIcons(),
    getCurrentUser("site"),
    getRegistrationPolicy(),
    getEmailVerificationPolicy(),
    resolveClientChallenge("auth.login"),
    resolveClientChallenge("auth.register"),
    /*
      人机验证总开关。上方两格挑战本就会读同一份已缓存的安全策略，故此处只多取
      一个字段，不多一次查询。该开关决定「本次无需验证时该格显示安全状态条，还是
      完全不显示」；必须在服务端读好传入，客户端组件读不到设置。
    */
    getSecurityPolicy(),
    resolveSsoEntry(),
    getCommittedSettingValue<string>("identity.branding.displayName", "iCe ID"),
    getCommittedSettingValue<unknown>("appearance.loginScreen", null),
  ]);

  /*
    已登录的人不需要登录页，但要回到他原本要去的地方。

    此前恒回 `/`：未登录的人从授权页进登录入口、登录完成后再回到登录页时，
    授权上下文被全部丢掉，落点是站点首页，OAuth 再也不会回调（管理员 2026-10-14
    报的正是该步；直接打开授权地址时因为已登录，同意屏正常出现，所以看过去像
    「刷新一下就好了」）。
    `redirectTo` 已经过 `safeNextPath` 校验（见上面），回该值不会开出站外的口子。
  */
  if (user) redirect(redirectTo);

  /*
    自助找回链路的可用性：开关开着，而且发信服务器配得齐。与 `/forgot-password`
    页判同一条，两处因此不会一处摆入口、一处给 404。
  */
  const recoveryAvailable = await isEmailVerificationAvailable(
    emailPolicy.onReset,
  );

  const screen = parseLoginScreen(rawScreen);

  const layout: AuthScreenLayout = {
    mode: screen.layout,
    title: config.title,
    icons,
    wideIcons: screen.wideIcon ? wideIconSet(icons, screen) : null,
    hideTitle: screen.hideTitle,
    /* 中心布局不显示打勾列表；该规则的判据在纯数据模块里，探针直接判。 */
    checklist: loginChecklistFor(screen),
    footerText: screen.standaloneFooter
      ? expandFooterText(screen.footerText, {
          year: new Date().getFullYear(),
          siteName: config.title,
        })
      : null,
  };

  return (
    <AuthScreen
      background={screen.background}
      screen={layout}
      footerSignature={identityName}
    >
      <LoginPanel
        redirectTo={redirectTo}
        checklist={loginChecklistItems(screen)}
        allowRegistration={registration.allowed}
        allowPasswordReset={recoveryAvailable}
        captchaEnabled={security.captchaEnabled}
        loginChallenge={loginChallenge}
        registerChallenge={registerChallenge}
        ssoEntry={ssoEntry}
        identityName={identityName}
      />
    </AuthScreen>
  );
}
