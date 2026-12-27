import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { UserMenu } from "@/components/auth/user-menu";
import { SiteFooter } from "@/components/site-footer";
import { SiteIcon } from "@/components/site-icon";
import { RandomPickButton } from "@/components/site/random-pick-button";
import { SearchNavMenu } from "@/components/site/search-nav-menu";
import { SearchField } from "@/components/site/search-field";
import { SearchHistory } from "@/components/site/search-history";
import { SearchHitList } from "@/components/site/search-hit-list";
import { SearchRateNotice } from "@/components/site/search-rate-notice";
import { hasWriteRole } from "@/lib/auth/roles";
import { resolveLoginEntry } from "@/lib/auth/login-entry";
import { getCurrentUser } from "@/lib/auth/session";
import { getUserActiveMembershipBadge } from "@/lib/modules/commerce-core-seam";
import { getEmailVerificationPolicy } from "@/lib/email/settings";
import { resolveSsoEntry } from "@/lib/identity/sso-entry";
import { getRegistrationPolicy } from "@/lib/registration";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { getSecurityPolicy } from "@/lib/security/policy";
import { loginChecklistItems } from "@/lib/settings/login-screen";
import { parseLoginScreen } from "@/lib/validation/login-screen";
import { searchHref } from "@/lib/search/href";
import { SEARCH_KIND_ORDER, normalizeKind } from "@/lib/search/kinds";
import { labelOfKind } from "@/lib/search/labels";
import { search } from "@/lib/search/query";
import { consumeSearchRate } from "@/lib/search/rate-limit";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { toPublicUser } from "@/lib/services/users";
import {
  DEFAULT_SEARCH_PLACEHOLDER,
  SEARCH_PAGE_SIZE_MAX,
  domainOf,
  expandSearchText,
  historyLimitOf,
  pageSizeOf,
} from "@/lib/settings/search";
import { getNav, getSiteConfig, getSiteIcons } from "@/lib/site-settings";

/**
 * 搜索结果与搜索首页。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一个地址，两种形态；两种形态都不是站点的常规形态
 * ══════════════════════════════════════════════════════════════════════════
 * 有 `q` 是结果页，没有是那个居中的首页。两者都**没有常规页头** —— 这个路由组的
 * 布局传的是 `chrome={false}`，见 `(search)/layout.tsx`。
 *
 *   · 首页：整屏只有站点标识、搜索框与「随便看看」。右上角是站点菜单与用户头像两个入口。
 *   · 结果页：搜索框移到左上、左侧带站点图标（点它回首页），类别在搜索框**下方**，
 *     结果靠左排列，右侧留空。**页脚保留** —— 它自己渲染，因为布局读不到 `?q`。
 *
 * ── 为什么右侧要留空 ────────────────────────────────────────────────────
 * 那是一条**预留的侧边栏**。结果列表放在 `max-w-2xl` 之内，右边那半屏一直是空的；
 * 将来要放「相关文章」「同类内容」「筛选器」时，改的是那一块，而不是把已经排好的
 * 结果重新挤一遍。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这一页不进搜索引擎的索引
 * ══════════════════════════════════════════════════════════════════════════
 * 搜索结果页是**同一批内容的另一种排列**，没有任何自己的内容。让爬虫进来会把每一篇
 * 文章以「搜索结果的第几条」的形式再多收录若干份，而百度与 Google 都把这算作低质量
 * 的重复内容。
 *
 * `follow: true` 仍然保留 —— 页面本身不该被收录，但它链出去的那些文章该被发现。
 * 路由表里这一条也是 `private`（见 `lib/site-routes.ts`），两处是同一条判断的两道落地。
 */
export async function generateMetadata(): Promise<Metadata> {
  const config = await getSiteConfig();

  return {
    title: "搜索",
    description: `在 ${config.title} 上检索文章、随笔与动态。`,
    robots: { index: false, follow: true },
  };
}

export default async function SearchPage(props: PageProps<"/search">) {
  /*
    内容与索引都来自数据库和进程内存。没有这句的话，构建时会把当时的结果烤进一个
    静态页面，此后无论写多少新的都搜不出来 —— 而页面看起来一切正常。
  */
  await connection();

  const params = await props.searchParams;

  const rawQuery = params.q;
  const query = typeof rawQuery === "string" ? rawQuery : "";

  /*
    `kind` 来自地址栏，任何人都能改，所以这里只做「是不是一个字符串」的判断 ——
    它到底是不是一个存在的类型，由查询层去认（认不出的忽略，见 `normalizeKinds`）。
    在这边校验的话，那份「有哪些类型」的清单就有了两处，而它们会走散。
  */
  const rawKind = params.kind;
  const kind = typeof rawKind === "string" && rawKind !== "" ? rawKind : null;

  /*
    类型条固定为登记表里的十项（「全部」由搜索框组件补上），顺序同样由登记表决定，
    索引里是否存在某类内容不影响条目的存在。

    高亮与空态文案使用别名归一后的类型：旧地址 `?kind=essay` 与 `?kind=feature`
    仍可用，归一后分别落在「文章」与「页面」。查询层收到原值，由该层再做一次归一。
  */
  const activeKind = kind === null ? null : normalizeKind(kind);
  const activeKindLabel = activeKind === null ? null : labelOfKind(activeKind);

  const [
    config,
    icons,
    nav,
    user,
    storedPlaceholder,
    sort,
    matchScope,
    storedPageSize,
    storedHistoryLimit,
    historyEnabled,
    registration,
    loginChallenge,
    registerChallenge,
    security,
    emailPolicy,
    ssoEntry,
    identityName,
    loginEntry,
    rawLoginScreen,
  ] = await Promise.all([
    getSiteConfig(),
    getSiteIcons(),
    // 导航在右上角站点菜单里展开，因此需要在此处读取。
    getNav(),
    getCurrentUser("site"),
    // 与 `site-header.tsx` 读的是同一条设置：页头那个框和这一页那个框的提示文字必须
    // 是同一句，否则点进来会以为换了件事。
    getCommittedSettingValue("search.placeholder", DEFAULT_SEARCH_PLACEHOLDER),
    getCommittedSettingValue("search.sort", "relevance"),
    getCommittedSettingValue("search.matchScope", "all"),
    getCommittedSettingValue("search.pageSize", "20"),
    getCommittedSettingValue("search.historyLimit", "8"),
    getCommittedSettingValue("search.historyEnabled", true),
    /*
      以下各项与 `SiteHeader` 同源：右上角用户入口直接复用标准 `UserMenu`，
      点击后必须弹出与正常页面一致的登录 / 用户浮窗，不能在搜索页退化成另一套入口。
    */
    getRegistrationPolicy(),
    resolveClientChallenge("auth.login"),
    resolveClientChallenge("auth.register"),
    getSecurityPolicy(),
    getEmailVerificationPolicy(),
    resolveSsoEntry(),
    getCommittedSettingValue<string>("identity.branding.displayName", "iCe ID"),
    resolveLoginEntry("inline"),
    getCommittedSettingValue<unknown>("appearance.loginScreen", null),
  ]);
  const membershipBadge =
    user === null ? null : await getUserActiveMembershipBadge(user.id);
  const placeholder = expandSearchText(storedPlaceholder, {
    title: config.title,
    url: config.url,
  });

  /*
    地址那一行显示的域名。`site.url` 存的是完整地址，取它的主机名 —— 见 `domainOf`。
  */
  const siteDomain = domainOf(config.url);

  const pageSize = pageSizeOf(storedPageSize);
  const historyLimit = historyLimitOf(storedHistoryLimit);

  const searching = query.trim() !== "";

  const publicUser = user === null ? null : toPublicUser(user);

  /*
    右上角两个独立控件：站点导航菜单 + 标准用户头像入口。
    `fixed` 定位让两个控件不随居中内容在页面变高时下移，首页与结果页共用同一份。
  */
  const topControls = (
    <div className="fixed top-4 right-4 z-50 flex items-center gap-1 sm:top-6 sm:right-6">
      <SearchNavMenu links={nav.links} />
      <UserMenu
        user={publicUser}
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
    </div>
  );

  if (!searching) {
    /*
      搜索首页 —— 整屏只有三样东西。

      `justify-center` 让它居中；`min-h-dvh` 而不是 `h-dvh`：内容比视口高的时候
      （比如类别多了换行、或者历史记录展开）定死高度会把下面那截裁掉。
    */
    return (
      <main className="relative flex min-h-dvh flex-col items-center justify-center px-4 py-16">
        {/*
          右上角站点菜单与用户头像。它是 `fixed` 的 —— 这一页的内容是居中的，
          跟着文档流走的话，它会在内容变高时往下移。
        */}
        {topControls}

        <div className="w-full max-w-xl">
          <div className="mb-9 flex items-center justify-center gap-3">
            <SiteIcon
              icons={icons}
              slot="header"
              className="size-12"
              markClassName="size-12 rounded-2xl"
              dotClassName="size-3.5 rounded"
            />
            <span className="text-2xl font-medium tracking-tight">
              {config.title}
            </span>
          </div>

          {/*
            类别在**搜索框上方**居中 —— 与搜索引擎首页一样：先选范围，再输入。
            （结果页是反过来的，见下面那段。）
          */}
          <div className="search-unsettle">
            <SearchField
              defaultValue=""
              kinds={SEARCH_KIND_ORDER}
              /*
                ⚠️ 这里传的是地址栏里那个 `kind`，**不是写死的 `null`**。

                写死过一版，症状是：点一个类别，地址确实变成了 `?kind=essay`，
                而高亮还停在「全部」—— 因为这一页走的仍然是「没有 q」那条分支，
                传下去的永远是 `null`，于是 UI 与地址栏说了两件不同的事。

                首页也要让类别可选：选完之后确实还是这一页（还没有关键词可搜），
                但**选择本身**是有效的 —— 接着敲关键词提交时，它会被带上。
              */
              activeKind={activeKind}
              placeholder={placeholder}
              size="lg"
              autoFocus
              kindPlacement="above"
              history={
                <div className="pt-4">
                  <SearchHistory
                    query=""
                    enabled={historyEnabled}
                    limit={historyLimit}
                  />
                </div>
              }
            />
          </div>

          {/*
            「随便看看」在搜索框之下，而不是页面最底下。

            它属于「不知道搜什么」的那条路，与搜索框是同一件事的两个出口；钉在页脚
            位置的话，它会被当成一条版权信息那样的附属品。
          */}
          <div className="mt-7 flex justify-center">
            <RandomPickButton />
          </div>
        </div>
      </main>
    );
  }

  /*
    窗口大小在地址栏里，任何人都能改，所以非法值一律当作「没给」退回默认 —— 一个被
    改坏的值只该让页面回到默认，不该给一个 400。
  */
  const rawLimit = params.limit;
  const limit =
    typeof rawLimit === "string" && /^\d+$/.test(rawLimit)
      ? Math.min(Math.max(Number(rawLimit), pageSize), SEARCH_PAGE_SIZE_MAX)
      : pageSize;

  /*
    限流。**只在有 q 的时候判定** —— 记的是「搜索动作的那一下」，而搜索首页不产生
    搜索动作（那里按回车才产生，而按下之后地址栏就有了 q）。

    ⚠️ 它在 `search()` **之前**：超限时那一次搜索根本不该发生。判定放在结果拿回来
    之后、只是不显示，等于白干一遍最贵的那部分活 —— 而那正是限流要避免的事。
  */
  const rate = await consumeSearchRate();

  if (!rate.allowed) {
    return (
      <div className="flex min-h-dvh flex-col">
        {topControls}

        <div className="w-full px-4 pt-6 pb-4 sm:px-8">
          {/*
            搜索框照旧在原位、只是置灰 —— 页面不会在超限的那一刻跳一下版，而
            「你还能用这个框，只是现在不行」这件事一眼看得出来。

            ⚠️ 置灰**不是**拦截。真正的拦截是上面那句 return：`search()` 没有执行，
            页面上根本不存在结果。删掉这个 disabled 属性也搜不出任何东西。
          */}
          <div className="max-w-2xl">
            <SearchField
              defaultValue={query}
              kinds={SEARCH_KIND_ORDER}
              activeKind={activeKind}
              placeholder={placeholder}
              kindPlacement="below"
              disabled
            />
          </div>
        </div>

        <main className="w-full flex-1 px-4 pb-20 sm:px-8">
          <div className="max-w-2xl">
            <SearchRateNotice
              scope={rate.scope}
              retryAfterSeconds={rate.retryAfterSeconds}
            />
          </div>
        </main>

        <SiteFooter />
      </div>
    );
  }

  const result = await search({
    q: query,
    kinds: kind === null ? undefined : [kind],
    sort,
    matchScope,
    /*
      后台那些功能词条只给进得去的人。

      ⚠️ 用 `hasWriteRole` 而不是自己比一遍 `role === "admin" || role === "editor"`：
      那份名单与后台的 `requireEditor` 是**同一份**（`lib/auth/roles.ts`），而写成
      两处的话，加一个角色时会漂移 —— 表现是「搜索里能搜到后台页面，点进去却被弹回
      登录页」，而两边各自看都是对的。

      📌 这是一个**纯函数**，不带请求上下文 —— 这一页已经读过 `user` 了，所以这里
      不需要再去问一次会话。
    */
    canEdit: user !== null && hasWriteRole(user.role),
    limit,
  });

  const hasMore = result.nextCursor !== null;

  /*
    「继续加载」多带上一条的地址。

    用 `limit` 递增而不是 `cursor` 往后翻：搜索每次都是重新算的，把前 40 条一次性
    拿到再渲染前 40 条，与「翻到第二页」看到的完全一样，而实现少一层状态。
  */
  const moreHref = searchHref({ q: query, kind, limit: limit + pageSize });

  return (
    /*
      结果页保留页脚，所以它自己撑起一屏并把页脚放在最下面 —— 布局那边没有渲染它。
      页面用 `min-h-dvh` 与外壳那层同高：外壳没有页头，剩余空间就是一屏。
    */
    <div className="flex min-h-dvh flex-col">
      {topControls}

      <div className="w-full px-4 pt-6 pb-4 sm:px-8">
        {/*
          搜索框在**屏幕左上**，不居中。`search-settle` 是那条「从屏幕中部滑上来」
          的入场 —— 它把「同一个框从首页挪到了这里」这件事在视觉上接上。
        */}
        <div className="search-settle max-w-2xl">
          <SearchField
            defaultValue={query}
            kinds={SEARCH_KIND_ORDER}
            activeKind={activeKind}
            placeholder={placeholder}
            kindPlacement="below"
            leadingIcon={
              /*
                左上角那个图标 —— 点它回首页。

                它替代的是常规页头里那个站点标识：这一页没有页头，但「怎么回去」不能
                因此消失。与搜索引擎把 logo 放在结果页左上角是同一个位置、同一个作用。
              */
              <Link
                href="/"
                aria-label={`返回 ${config.title} 首页`}
                className="shrink-0 rounded-lg transition-opacity hover:opacity-80"
              >
                <SiteIcon
                  icons={icons}
                  slot="header"
                  className="size-8"
                  markClassName="size-8 rounded-lg"
                  dotClassName="size-2.5 rounded-[3px]"
                />
              </Link>
            }
          />
        </div>
      </div>

      <main className="w-full flex-1 px-4 pb-20 sm:px-8">
        {/*
          `max-w-2xl` 是结果那一栏，右边那块**故意空着** —— 它是给以后的侧边栏留的
          位置（相关文章、筛选器之类）。现在什么都没有，所以它只是一块空白。
        */}
        <div className="flex gap-10">
          <div className="min-w-0 max-w-2xl flex-1">
            {/*
              零条时不显示这一行。

              「找到 0 条与「天气」相关的内容」下面紧跟着「没有找到相关内容」，是同一
              件事说了两遍 —— 而上面那半句还带着「还有更多」的位置，读起来像在报一个
              坏掉的数。
            */}
            {result.hits.length > 0 ? (
              <p className="pb-3 text-xs text-muted-foreground">
                找到 {result.hits.length} 条
                {hasMore ? "（还有更多）" : ""}与「{query.trim()}」相关的内容。
              </p>
            ) : null}

            {result.hits.length === 0 ? (
              <div className="py-20">
                {/*
                  空态按当前类型说明对象：选了「照片」时说「相关照片」，未选类型时说
                  「相关内容」。两处共用一条句子，避免分别维护两份措辞。
                */}
                <p className="text-sm text-muted-foreground">
                  {activeKindLabel === null
                    ? `未找到与「${query.trim()}」相关的内容。`
                    : `未找到与「${query.trim()}」相关的${activeKindLabel}。`}
                  换个词试试，或者
                </p>
                <div className="mt-3">
                  <RandomPickButton />
                </div>
              </div>
            ) : (
              <>
                <SearchHitList hits={result.hits} siteDomain={siteDomain} />

                {hasMore ? (
                  <div className="mt-10">
                    {/*
                      `scroll={false}`：不加它，Next 的软导航会把页面滚回顶部，而新内容
                      在屏幕外几千像素处 —— 那才是真正的「不像继续加载」。
                    */}
                    <Link
                      href={moreHref}
                      scroll={false}
                      className="inline-block rounded-full border border-border px-5 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      继续加载
                    </Link>
                  </div>
                ) : null}
              </>
            )}
          </div>

          {/*
            ⚠️ 预留侧边栏。**现在什么都不放，这是有意的。**

            结果那一栏被限制在 `max-w-2xl` 之内，所以右边这块从布局上就已经留出来了。
            将来往里加东西时，改的是这里，而不是回头去调结果列表的宽度。
          */}
          <aside className="hidden min-w-0 flex-1 xl:block" aria-hidden="true" />
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
