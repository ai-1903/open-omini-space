import Link from "next/link";
import { Suspense } from "react";

import { UserMenu } from "@/components/auth/user-menu";
import { SiteIcon } from "@/components/site-icon";
import { mediaUrl } from "@/lib/media/url";
import { SiteLink } from "@/components/site-link";
import { SiteMobileNav } from "@/components/site-mobile-nav";
import { SiteNavBehavior } from "@/components/site-nav-behavior";
import { SiteSearch } from "@/components/site-search";
import { SocialLink } from "@/components/social-links";
import { ThemeToggle } from "@/components/theme-toggle";
import { SiteWeatherBadge } from "@/components/weather/site-weather-badge";
import { getAppearance } from "@/lib/appearance";
import { themeSupportsCustomSurface } from "@/lib/theme/presets";
import { getCurrentUser } from "@/lib/auth/session";
import { getUserActiveMembershipBadge } from "@/lib/modules/commerce-core-seam";
import { resolveSsoEntry } from "@/lib/identity/sso-entry";
import { resolveLoginEntry } from "@/lib/auth/login-entry";
import { loginChecklistItems } from "@/lib/settings/login-screen";
import { parseLoginScreen } from "@/lib/validation/login-screen";
import { getRegistrationPolicy } from "@/lib/registration";
import { getEmailVerificationPolicy } from "@/lib/email/settings";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { getSecurityPolicy } from "@/lib/security/policy";
import { findSocial } from "@/lib/settings/chrome";
import { subNavEnabled } from "@/lib/settings/sub-nav";
import {
  DEFAULT_SEARCH_DISPLAY,
  DEFAULT_SEARCH_PLACEHOLDER,
  expandSearchText,
} from "@/lib/settings/search";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { toPublicUser } from "@/lib/services/users";
import {
  getNav,
  getSiteConfig,
  getSiteIcons,
  getSocial,
} from "@/lib/site-settings";

/**
 * 公开站点顶栏。
 *
 * 链接、滚动行为、以及右侧那个社交入口都来自「外观 → 显示布局 → 导航栏」。
 *
 * 原先硬编码的 GitHub 按钮不再是写死的了：它的地址作为一项存进了社交列表，而
 * `headerSocial` 默认为 `null` —— 也就是说升级之后顶栏默认**不显示**任何社交入口，
 * 要显示得去后台挑一个。这是刻意的，「顶栏摆哪个图标」本来就该是设置而不是代码。
 */
export async function SiteHeader() {
  const [
    config,
    nav,
    social,
    icons,
    user,
    registration,
    loginChallenge,
    registerChallenge,
    security,
    emailPolicy,
    ssoEntry,
    identityName,
    searchDisplay,
    searchPlaceholderText,
    subNav,
    loginEntry,
    rawLoginScreen,
  ] = await Promise.all([
    getSiteConfig(),
    getNav(),
    getSocial(),
    getSiteIcons(),
    // 在服务端读取会话，用户菜单因此是首屏就正确的 —— 不会先渲染成「未登录」再闪
    // 一下变成已登录。
    getCurrentUser("site"),
    // 注册开关同一次请求里一起读，好让注册入口在首屏就是对的。真正的把关在
    // `registerAction` 里，这里只是不摆出一个必然失败的入口。
    getRegistrationPolicy(),
    /*
      登录 / 注册对话框里那一格人机验证。

      ── 为什么是两次调用而不是一次 ────────────────────────────────────────────
      它们是两个**不同的受保护入口**（`auth.login` / `auth.register`），在后台各有自己
      的开关与阈值。合成一次的话，站主只给注册开验证、不给登录开时，登录框也会跟着冒出
      一个控件。

      ── 它贵吗 ──────────────────────────────────────────────────────────────
      不贵，而且**默认（人机验证关着）几乎是免费的**：函数先读安全策略（`cache()` 过的，
      一次请求只读一次），总开关关着就立刻返回 `null`，**连公钥都不去查**。开着的时候
      也只是一次按提供方去重的公钥查询（见 `providerCredentials`）。

      ── 为什么在顶栏算，而不是让对话框自己去问 ────────────────────────────────
      站主在「隐私与安全性」里把某一家设成首选，客户端就得照办 —— 这是**服务端**的决定。
      让浏览器自己挑一家的话，攻击者屏蔽掉某家的脚本就能把验证逼到他最好破的那一家上去
      （完整论证见 `lib/security/challenge.ts`）。
    */
    resolveClientChallenge("auth.login"),
    resolveClientChallenge("auth.register"),
    /*
      人机验证总开关。上方两次挑战解析读的是同一份已缓存安全策略，此处只多取一个
      字段，不多一次查询。该开关决定登录窗中该格「本次无需验证时显示安全状态条，
      还是完全不显示」；客户端组件读不到设置，必须在服务端读好传入。
    */
    getSecurityPolicy(),
    /*
      找回密码那个链接要不要摆。

      ⚠️ 与上面两份人机验证同一条理由：判据是服务端的设置
      （`security.email.verifyOnReset`，默认关），而顶栏里的登录框是客户端组件。
      关着时那条链路会被服务端一律拒绝，摆一个点进去只看得到「此功能当前未启用」的
      链接比不摆更差。
    */
    getEmailVerificationPolicy(),
    /*
      统一身份登录那一个按钮。

      ── 为什么也在顶栏算 ──────────────────────────────────────────────────
      与上面两份人机验证**完全同一条理由**：判定要读库（运行模式、联邦配置、
      自调用三件套），而顶栏里的用户入口是客户端组件。让浏览器自己去问，
      等于让客户端决定「该信任哪台身份中心」—— 那是服务端的决定。

      ── 它贵吗 ────────────────────────────────────────────────────────────
      身份中心**关着**时几乎是免费的：`committedIdentityMode()` 先读那个开关，
      关着就直接 `null`，连联邦与自调用那两次查询都不去发。
      这与 `resolveClientChallenge` 在总开关关着时不查公钥是同一条形状。

      ── 为什么不复用下面那个 UserMenu 的 props 名 ─────────────────────────
      它就叫 `ssoEntry`，与 `lib/sso-entry.ts` 里那个类型同名 —— 因为这个值
      一路传下去（`SiteHeader` → `UserMenu` → `AuthDialog` → `SsoButton`）
      都不是「某个界面要的话」，而是**同一个判定结果**。
    */
    resolveSsoEntry(),
    /*
      身份中心的显示名 —— 按钮上那个 XX。

      ⚠️ 读**已发布版本**（`getCommittedSettingValue`）。理由与运行模式那条
      一样：前台看到的东西不该被后台一份还没「应用」的草稿改掉。
      读不到时给 `"iCe ID"` —— 那正是这个设置项在注册表里的默认值。
    */
    getCommittedSettingValue<string>("identity.branding.displayName", "iCe ID"),
    /*
      菜单栏搜索入口的形态与提示文字。

      ⚠️ 与上面那一条同理，读**已发布版本** —— 前台看到的东西不该被后台一份还没
      「应用」的草稿改掉。

      两项分开读，因为它们现在是两个设置项（`search.display` / `search.placeholder`），
      各自可以在后台单独改。它们曾在同一个 JSON 值里，那个形状是为了让一个专门的
      编辑器一次提交整个对象 —— 而现在两项都由通用控件渲染，不再需要那层包装。
    */
    getCommittedSettingValue("search.display", DEFAULT_SEARCH_DISPLAY),
    getCommittedSettingValue(
      "search.placeholder",
      DEFAULT_SEARCH_PLACEHOLDER,
    ),
    /*
      二级导航栏的总闸，交给客户端壳。

      读的是一份全局开关，不掺路径。页头所在的布局会被 Next 在客户端导航时复用，
      掺了路径就会答上一页的题。现象与判据写在 `site-nav-behavior.tsx`。带路径的
      一半判断在客户端做，本层只把总闸交下去。
    */
    subNavEnabled(),
    /*
      站内入口的登录形态。开关关着时，页头两枚按钮改为跳独立登录页。
    */
    resolveLoginEntry("inline"),
    /*
      打勾列表的条目。登录对话框的说明按该数组生成，与独立登录页的列表同源；
      本页是服务端组件，设置由此处读好再交给客户端。
    */
    getCommittedSettingValue<unknown>("appearance.loginScreen", null),
  ]);

  /*
    尘世主题的导航栏背景图。外观读取经 `cache()`，与前台外壳共用同一次读库结果。
  */
  const appearance = await getAppearance();
  const navStyle = themeSupportsCustomSurface(appearance.tint.presetId)
    ? appearance.navStyle
    : null;

  // 引用的平台可能已经不在社交列表里了（那一项被删掉或改了平台）。`findSocial`
  // 在那种情况下返回 null，顶栏退化成不显示，而不是崩掉或渲染一个空按钮。
  const headerSocial = findSocial(social, nav.headerSocial);

  /*
    提示文字里的 `{site.domain}` 在这里展开 —— 交给客户端组件的是一个已经把占位符
    换好的字符串。

    在服务端做，是因为展开要读 `site.url`：客户端组件去读要么多一次请求，要么把
    整份配置搬进客户端产物。展开结果作为文本节点交给 React，会被自动转义。
  */
  const searchPlaceholder = expandSearchText(searchPlaceholderText, {
    title: config.title,
    url: config.url,
  });

  /*
    页头右侧该三个控件，抽成一份节点：桌面右侧与移动菜单底部各渲染一次。

     两份实例是有意的。让同一份 DOM 在两处「搬家」需要按视口做 JS 分支，
    而该会破坏服务端渲染的一致性（见 `site-mobile-nav.tsx` 该条约定）。代价是天气
    读数在服务端渲染两次 —— 该读的是按十五分钟窗口缓存的同一份，不是两次外部请求。
  */
  const membershipBadge = user
    ? await getUserActiveMembershipBadge(user.id)
    : null;

  /* 用户入口：桌面固定在导航栏最右侧，移动端在菜单底部的最右。 */
  const userMenu = (
    <UserMenu
      user={user ? toPublicUser(user) : null}
      membershipBadge={membershipBadge}
      loginEntry={loginEntry}
      checklist={loginChecklistItems(parseLoginScreen(rawLoginScreen))}
      allowRegistration={registration.allowed}
      captchaEnabled={security.captchaEnabled}
      loginChallenge={loginChallenge}
      allowPasswordReset={emailPolicy.onReset}
      registerChallenge={registerChallenge}
      ssoEntry={ssoEntry}
      identityName={identityName}
    />
  );

  const headerControls = (
    <>
      <Suspense fallback={null}>
        <SiteWeatherBadge />
      </Suspense>

      <ThemeToggle />

      {userMenu}
    </>
  );

  /*
    菜单底部该排：天气在最左，深浅色与用户靠右。

    与桌面该排的排布相同，只是该里无「右侧还有别的控件」可言，所以用 `ml-auto`
    把后两项推到右边 —— 否则该批会紧贴在天气后面，右半屏空着。
  */
  const mobileFooter = (
    <>
      <Suspense fallback={null}>
        <SiteWeatherBadge />
      </Suspense>

      <div className="ml-auto flex items-center gap-1">
        <ThemeToggle />
        {userMenu}
      </div>
    </>
  );

  return (
    <SiteNavBehavior behavior={nav.behavior} subNavEnabled={subNav}>
      <Link
        href="/"
        className="flex items-center gap-2 text-sm font-medium tracking-tight"
      >
        {/* 站点图标来自「通用 → 站点图标」。没配的话退回那个用 CSS 画的小方块 ——
            它的尺寸与圆角原本就写在这里，现在搬到 `SiteIcon` 的入参上。 */}
        <SiteIcon
          icons={icons}
          slot="header"
          baseUrl={config.url}
          className="size-6"
          markClassName="size-6 rounded-md"
          dotClassName="size-2 rounded-[3px]"
        />
        <span className="truncate">{config.title}</span>
      </Link>

      {/* 桌面导航。与移动端那一份同时渲染，靠断点切换 —— 理由见
          `site-mobile-nav.tsx`。 */}
      <nav className="hidden items-center gap-1 md:flex">
        {nav.links.map((link) => (
          <SiteLink
            key={`${link.label}-${link.href}`}
            href={link.href}
            className="rounded-md px-2.5 py-1.5 text-sm text-foreground transition-colors duration-(--duration-fast) hover:bg-(--nav-hover) focus-visible:outline-2 focus-visible:outline-ring"
          >
            {link.label}
          </SiteLink>
        ))}
      </nav>

      {/*
        导航栏背景图：占据导航链接与右侧控件之间的可伸缩空白（搜索入口左侧）。
        宽度随视口变化，透明度由 `--site-nav-image-opacity` 给出，见 `styles/mortal.css`。
      */}
      {navStyle?.image ? (
        <div data-nav-image aria-hidden className="hidden md:block">
          {/* eslint-disable-next-line @next/next/no-img-element -- 地址由站主在设置中填写，可能是任意上传源。 */}
          <img src={mediaUrl(navStyle.image, config.url)} alt="" />
        </div>
      ) : null}

      {/*
         小屏上右侧只剩两个图标：搜索、汉堡。

        天气、深浅色、用户三个人口搬进了菜单底部（见 `site-mobile-nav.tsx`）。
        此前该批在该么窄的一行里排队，320px 时六个 32px 控件把站名压成一截，而该行
        本身已经无任何可读的东西。搬走之后页头只剩「站名 + 两个图标」，菜单展开时
        该批贴在屏幕底部 —— 位置变了，但「抬手就能够到」该点没变。

        桌面该份照旧（顺序：社交、搜索、天气、显示模式、我的），由 `hidden md:flex`
        切换。两份同时渲染、不用媒体查询做 JS 分支，理由见 `site-mobile-nav.tsx` 与
        `sidebar-nav.tsx`：该会让服务端渲染出桌面结构、客户端首帧换成移动结构。
      */}
      <div className="ml-auto flex items-center gap-1">
        {headerSocial ? (
          <div className="hidden items-center md:flex">
            <SocialLink
              entry={headerSocial}
              className="grid size-8 place-items-center rounded-md text-foreground transition-colors duration-(--duration-fast) hover:bg-(--nav-hover) focus-visible:outline-2 focus-visible:outline-ring"
              iconClassName="size-4"
            />
          </div>
        ) : null}

        <SiteSearch
          display={searchDisplay}
          placeholder={searchPlaceholder}
        />

        <div className="hidden items-center gap-1 md:flex">{headerControls}</div>

        <SiteMobileNav links={nav.links} footer={mobileFooter} />
      </div>
    </SiteNavBehavior>
  );
}
