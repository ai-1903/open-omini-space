/**
 * 全站路由的分类表。**每一条 `src/app` 下的 `page.tsx` 都必须在这里出现一次。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要这张表，而不是让 sitemap 自己扫目录
 * ══════════════════════════════════════════════════════════════════════════
 * `sitemap.ts` 要列出「所有公开页面」，而 App Router 的路由是**文件系统**的约定 ——
 * 扫一遍 `src/app` 下的 `page.tsx` 确实能发现新页面。但只用扫描有一个致命的问题：
 *
 *   **漏掉一个页面的 sitemap，和一份完整的 sitemap 长得一模一样。**
 *
 * 没有人会去数搜索引擎拿到了多少条，所以「新加的页面没被收录」这件事可以存在几个月
 * 不被发现。这就是这张表存在的理由：扫描负责**发现**，这张表负责**裁定**，两者必须
 * 完全一致 —— 任意一边多出或少掉一条都会让 `pnpm check:routes` 报错退出。
 *
 * 于是新增一个页面时，会被逼着做一次「公开还是私有」的一行判断。这正是想要的：
 * 那个判断本身很便宜，而它一旦被跳过，代价是一个谁也看不见的缺页。
 *
 * ── 三档的含义 ──────────────────────────────────────────────────────────
 *   `public`   公开的固定地址。原样进 sitemap。
 *   `dynamic`  公开，但一个路由文件对应**多个**实际地址，必须查库才知道有哪些
 *              （`/posts/[slug]` 是 N 篇文章）。进 sitemap，但由数据驱动。
 *   `private`  不进 sitemap。后台、初始化向导 —— 它们要么需要登录，要么根本不该
 *              被搜索到。
 *
 * ── 为什么不按 URL 前缀判断（比如「`/dashboard` 开头的都排除」）────────────────
 * 因为前缀不是原因。公开与否取决于那个页面**是干什么的**，而不是它挂在哪个路径下。
 * 前缀规则今天能用，只是因为现在的后台恰好都在 `/dashboard` 下 —— 一旦有一个公开
 * 页面也放在那里（比如将来某个 `/dashboard/share/<token>` 之类），前缀规则会静默
 * 地把它漏掉。列成表虽然啰嗦，但每一条都是明确写下来的判断。
 *
 * ── 为什么这个文件是纯数据 ──────────────────────────────────────────────
 * `scripts/check-routes.ts` 是个普通 Node 脚本，`sitemap.ts` 是服务端模块，两边都要
 * 加载它。所以它不 import `server-only`、不读数据库、不碰 React —— 与
 * `lib/settings/content.ts` 同一条约定。
 */

import { AI_ROUTE_ENTRIES } from "@/lib/ai-routes";

/** 一条路由对 sitemap 的可见性。 */
export type RouteVisibility = "public" | "dynamic" | "private";

/**
 * 路由 → 可见性。键是**路由模式**：带方括号的动态段照写（`/posts/[slug]`）。
 *
 * 顺序与 `src/app` 下的目录结构一致，方便对照。`./` 那种相对写法不要用 —— 这里全是
 * 绝对路由，与 URL 一一对应。
 */
export const SITE_ROUTES = {
  /* ------------------------------ 公开站 ------------------------------ */
  "/": "public",
  "/posts": "public",
  "/posts/[slug]": "dynamic",
  /*
    分类页也是 dynamic：一个 `[slug]` 文件对应站主建出来的每一个分类。它的地址来自
    数据库，扫描发现不了 —— 扫描只能告诉我们「有这么一类地址」。

    注意它**不在** `/posts` 之下。放在 `/posts/category/[slug]` 技术上可行，但
    `/posts/category`（没有 slug 的第二段）会落进 `/posts/[slug]`，被当成一篇叫
    「category」的文章 —— 一个语义含糊的地址。分开之后两边都不必提防对方。
  */
  "/categories/[slug]": "dynamic",

  /*
    瞬息的时间流与单条页。

    `/trice` 是 `public`（固定地址，原样进 sitemap），`/trice/[id]` 是 `dynamic` ——
    一个文件对应**每一条已发布的瞬息**，地址来自数据库，扫描发现不了。

    注意这一页**不在站点的导航栏里**，但那与它的可见性无关：`public` 说的是「搜索
    引擎该收录它」，导航栏是站主的版面选择。两件事混起来会让「没进导航」被当成
    「不公开」，而那样 sitemap 就会漏掉一批能被正常访问的页面。
  */
  /*
    相册。菜单栏的「相册」预设指向它（站主 2026-09-12）。
  */
  "/gallery": "public",
  "/trice": "public",
  "/trice/[id]": "dynamic",

  /*
    随笔的列表与详情。

    与 `/trice` 同一个形状：列表是固定地址，详情那一条一个文件对应当主写出来的
    每一篇。区别在地址的可读性 —— 随笔有标题，于是有一列 slug，详情地址是
    `/essays/<slug>`；瞬息没有标题，也就没有一个自然的东西可以拿来做 slug，
    它的详情只能用 uuid。

    与瞬息一样，这一页**不在导航栏里**（新建的页面由站主在「外观 → 导航」里
    自己添）。那与可见性无关，见上面 `/trice` 那段的说明。
  */
  "/essays": "public",
  /*
    邮箱验证那个落点。**public**（不是 private）：用户是从邮件里点进来的，
    那一刻他多半没有会话 —— 而那正是这枚令牌要证明的事。它自己的保护在令牌上，
    不在路由可见性上。
  */
  "/verify-email": "public",
  /*
    等待邮箱验证的页面（`/verify-email/pending`）。

 private，与上面该落点不同：其不是从邮件点进来的，而是未激活用户在站内
    被引导到的位置 —— 需要登录才看得到，也不该被搜索引擎收录（页面里只有一句
 「还差验证」和两个按钮，无任何内容）。`INDEXABLE_EXCLUDED_PREFIXES` 里该条
 `/verify-email` 前缀也把其一并挡在 sitemap 之外，两条是同一条判断的两处落地。
  */
  "/verify-email/pending": "private",
  /*
    独立登录页。站内的登录与注册在「启用登录窗」关着时统一落到此处；
    OAuth 与 SSO 等不进入站点主页却需要登录的流程也走此处。
  */
  "/login": "public",
  "/forgot-password": "public",
  "/reset-password": "public",
  "/essays/[slug]": "dynamic",
  /*
    专题的聚合页。

    ⚠️ 它挂在 `/essays/[slug]` 之下，两者只差一段，所以有一处地址歧义要说清：
    `/essays/<something>` 是一篇随笔，`/essays/topic/<slug>` 是一个专题 ——
    而 `/essays/topic`（两段、没有专题名）会落进前者，被当成一篇叫「topic」的
    随笔，查不到就 404。与 `/posts/category` 那条是同一个形状，处理也一样：
    不去提防它，只是记在这里，让下一个人知道这是已知的而不是漏的。
  */
  "/essays/topic/[slug]": "dynamic",
  /*
    自定义前台地址的共享入口（`app/(site)/[...path]/page.tsx`）。

    ⚠️ 它是 `dynamic` 而不是 `private`：它渲染的是**公开页面**
    （友链页、申请页，将来还有「页面」那一类），实际有哪些地址要问槽位注册表
    （`lib/site-paths.ts`）才知道 —— 与 `/posts/[slug]` 同一种情形。

    📌 这是一个**通配段**，Next 的匹配优先级里它最低（静态 > 动态 > 通配），
    所以 `/posts`、`/essays`、`/dashboard/...` 照旧走它们自己的页面，
    它只在没有任何别的路由认得这个地址时才跑。
  */
  "/[...path]": "dynamic",

  /*
    搜索。

    ⚠️ **private**，而它明明是一个公开页面 —— 任何人不用登录都能打开。这一档在这里
    说的是「不进 sitemap」，而搜索页正是不该进的那一类：

    它没有任何自己的内容，有的只是**同一批内容的另一种排列**。收录它等于让每一篇
    文章以「搜索结果的第几条」的形式再多被收录若干份，而一份 sitemap 里塞进无穷多
    种排列组合，会把真正的内容稀释掉。

    页面自己也声明了 noindex（见 `app/search/page.tsx`），两处是同一条判断的两道
    落地 —— 一处管「别来爬」，一处管「别把它列进 sitemap」。
  */
  "/search": "private",

  /*
    站外链接的中转页。

    **private**，而且理由比搜索页更硬：这一页的地址里带着 `?to=<目标>`，所以它
    每一个参数组合都是一页不同的内容。收录它等于让本站替全网的那些地址做一份索引，
    而那份索引还会带着「本站承认过它」的意味 —— 本站最不该被搜到的就是这一页。

    与 `/dashboard/butterflyLock/[key]` 那种 private 不同：它不算什么秘密，任何人
    都能打开。它只是**没有内容**，也不该被任何人链接到。

    页面自己也声明了 noindex（见那一页的 `metadata`），与搜索页同一条判断的两道落地。
  */
  "/leaving": "private",

  /* ------------------------------- 后台 ------------------------------- */
  "/dashboard": "private",
  "/dashboard/login": "private",
  /*
    Air Data。存储目标的配置界面，一个总览页加一个本机存储页，两页都在后台。
  */
  "/dashboard/air-data": "private",
  "/dashboard/air-data/local": "private",
  "/dashboard/articles": "private",
  "/dashboard/articles/categories": "private",
  /*
    瞬息的三个路由。`new` 与 `[id]/edit` 都**不**进 sitemap：它们是后台的编辑界面，
    而前台的时间流（下一轮）会是另一个路由 —— 到那时它在这里是 `dynamic`。
  */
  "/dashboard/moments": "private",
  "/dashboard/moments/new": "private",
  "/dashboard/moments/[id]/edit": "private",
  "/dashboard/comments": "private",
  /*
    用户。六个路由，全是 `private`。

    ⚠️ `…/manage/[uid]/edit` 是**唯一一个不在侧边栏里**的后台页面
    （站主 2026-09-12 明说：「不在 SideBar 有」），但它在这里照常登记 ——
    **「侧边栏有没有这一项」与「要不要进 sitemap」是两个问题**，
    而这一条回答的是后者。编辑页显然不该被搜到。

    `[uid]` 是数字编号不是 uuid（见 `lib/services/users.ts` 的 `getUserByUid`），
    但这一行只是可见性判断，形状与 `[id]` 没有分别。
  */
  /*
    文件。「文件 → 文件管理」那一页 —— 媒体之外的那些文件（压缩包、文档、音频等）。
    与相册同样是 `private`：它罗列的是站点存了些什么，不该被搜到。
  */
  "/dashboard/files": "private",
  /*
    相册。**不在「文件」那一组下面**（站主要的），但在这里照常登记 ——
    「侧边栏属于哪一组」与「要不要进 sitemap」是两个问题。
  */
  "/dashboard/gallery": "private",
  "/dashboard/users": "private",
  "/dashboard/users/new": "private",
  "/dashboard/users/manage": "private",
  "/dashboard/users/manage/[uid]/edit": "private",
  "/dashboard/users/messages": "private",
  "/dashboard/users/reports": "private",
  /*
    蝴蝶锁的解锁页。

    ⚠️ `private` 在这里的含义不只是「不进 sitemap」—— 它**也不该被任何人链接到**。
    那一段随机串是「不显眼」，而把它写进任何导航或 sitemap，等于把它公开。
  */
  "/dashboard/butterflyLock/[key]": "private",
  /*
    「数据库需要更新」引导页 —— `/butterlock/security-plus`。

    标 `private` 的含义与解锁页不同：本页不算秘密，地址可以是公开的 —— 页面上本来就
    无内容，凭据是解锁时种下的短命 cookie（httpOnly，服务端判）。标 `private` 只为两
    件事：不进 sitemap；也不该被任何人链接到。链过去只会让人按一个不合资格的按钮，而
    失败提示对他不携带任何信息。
  */
  "/butterlock/security-plus": "private",
  /*
    正在更新那一页。

    `private` 在这里的含义与蝴蝶锁那条不同 —— 它不算什么秘密，只是**没有内容**：
    一块黑屏加一条进度条，而且只在「点了立即更新」之后的十几秒里有意义。
    别人打开它（地址敲进来、或者从历史记录进来）会被送回软件更新页，见那一页。
  */
  "/dashboard/editor/new": "private",
  "/dashboard/editor/[id]": "private",
  /*
    随笔的后台三个路由。与瞬息的三个同一条：编辑器与新建都**不**进 sitemap ——
    它们的公开对应物是 `/essays/<slug>`，那一条在上面登记成 `dynamic`。
  */
  "/dashboard/essays": "private",
  "/dashboard/essays/new": "private",
  "/dashboard/essays/[id]/edit": "private",
  "/dashboard/essays/topics": "private",
  "/dashboard/photos": "private",
  "/dashboard/photos/[collection]": "private",
  /* Linker —— 系统应用，主侧边栏里在「照片」与「统一身份中心」之间。 */
  "/dashboard/linker": "private",
  "/dashboard/linker/links": "private",
  "/dashboard/linker/categories": "private",
  "/dashboard/linker/applications": "private",
  "/dashboard/linker/settings": "private",
  /*
    ⚠️ Live Text 的前台那一页**不在这里** —— 它挂在自定义地址的通配段上
    （默认 `/says`），由上面那条 `[...path]` 的 `dynamic` 承接。
    下面这四条全是后台页面，所以是 `private`。
  */
  "/dashboard/live-text": "private",
  "/dashboard/live-text/texts": "private",
  "/dashboard/live-text/texts/[id]": "private",
  "/dashboard/live-text/settings": "private",
  "/dashboard/settings": "private",
  "/dashboard/settings/[group]": "private",
  "/dashboard/settings/[group]/[section]": "private",
  /*
    主题的配置子页。

    ⚠️ 它是**三段静态 + 一个动态段**，与上面那条 `[group]/[section]` 不是同一个
    形状 —— 那一条吃两段，这一条吃三段，所以两者不会互相匹配。写在这里是因为
    `check:routes` 要求 `src/app` 下每一个 `page.tsx` 都登记一次。
  */
  "/dashboard/settings/appearance/theme/[id]": "private",
  /*
    设置 → 隐私与安全性 → 行为日志 → 系统日志。

    ⚠️ 它是**两段静态**，比上面那条 `[group]/[section]` 更具体，所以 Next 会用它
    而不是那条通用路由 —— 这一页要收 `searchParams`（筛选与翻页）、要直接读库，
    通用的设置渲染器两样都给不了。分区 id 仍登记在 `settings/registry.ts` 里，
    所以侧栏与高亮照旧。
  */
  /* 「法律与监管」是一族三个页面：先跳一下，再落到具体某一份文稿上。 */
  "/dashboard/settings/general/updates/channel": "private",
  "/dashboard/settings/general/legal": "private",
  "/dashboard/settings/general/legal/[document]": "private",
  "/dashboard/settings/security/log": "private",
  /*
    位置服务页。静态路由接管「隐私与安全性」分组下的位置服务页：页面有未启用时的
    蒙版与授权记录清单，通用设置渲染器表达不了。
  */
  "/dashboard/settings/security/location": "private",
  /*
    统一身份中心（iCe ID）的后台控制台。

    `[group]` 是四个分组共用的概览页（全局设置 / 安全 / 应用与接入 / 状态与诊断）——
    与设置那边同一个做法，四个分组除数据外没有差别，写四个文件只会让「加一个分组要
    记得改五处」。

    ⚠ `/dashboard/identity/[group]` 会**匹配任何单段地址**（`/interkeys` 也在字面上
    符合），但静态路由优先，那些各有自己的文件；真的匹配到未知分组时页面走 notFound()。
    这一条在这里只是一行可见性判断，两种情况的答案都是「不进 sitemap」。

    授权页预览（`/preview/authorize`）同样是 private：它是给站长看外观用的假数据页面，
    既不产生授权，也不该被搜到。
  */
  "/dashboard/identity": "private",
  "/dashboard/identity/[group]": "private",
  /*
    前台用户中心。

    ⚠️ 三档里选 `private` **只表示「不进 sitemap」**，不代表要登录 ——
    与 `/identity/consent` 同一档（那个页面也是公开可访问的）。
    公开档案页的逻辑是「任何人可看公开部分，私密项只对本人与管理员」，
    但**把每一个用户都列进 sitemap 不是我们要的**，所以它不进。

    `/account/id/[uid]/settings` 是同一个动态段下的子页，逐条列出是为了让
    `check:routes` 的双向比对能逐条对上。
  */
  "/account": "private",
  "/account/id/[uid]": "private",
  /*
    ⚠️ 用户中心是**自己的** —— 地址里没有 uid（2026-09-18 改）。「只能打开自己的」
    因此不靠一层判断去挡，而是没有可以填别人编号的位置。
  */
  "/account/user-center": "private",
  "/account/user-center/profile": "private",
  "/account/user-center/security": "private",
  "/account/user-center/comments": "private",
  "/account/user-center/privacy": "private",
  "/account/id/[uid]/settings": "private",
  "/dashboard/identity/general/mode": "private",
  "/dashboard/identity/general/branding": "private",
  "/dashboard/identity/general/appearance": "private",
  "/dashboard/identity/general/scopes": "private",
  "/dashboard/identity/security/keys": "private",
  "/dashboard/identity/security/passkey": "private",
  "/dashboard/identity/security/2fa": "private",
  "/dashboard/identity/security/sessions": "private",
  "/dashboard/identity/security/audit": "private",
  "/dashboard/identity/apps/products": "private",
  "/dashboard/identity/apps/clients": "private",
  "/dashboard/identity/apps/consents": "private",
  "/dashboard/identity/interkeys": "private",
  "/dashboard/identity/status/endpoints": "private",
  /*
    `/dashboard/identity/status/diagnostics`（连接测试）**已删除**（2026-09-12）。

    它测的是「本站配的那台远端身份中心通不通」，而那件事只对「站点互联」那一页
    有意义 —— 摆成独立一页就是同一件事的两个入口。那个按钮现在在
    `/dashboard/identity/interkeys` 上，服务端动作在 `actions/identity-console.ts`。
  */
  "/dashboard/identity/preview/authorize": "private",

  /* -------------------------- 授权（独立屏） -------------------------- */
  /*
    OAuth 的两块屏。它们**不挂在 `(site)` 路由组里** —— 同意页是一块独立的屏，
    带上站点的页头页脚会让用户在「某个应用想访问你的账号」与「你在浏览这个站点」
    两个上下文之间来回切。

    两条都是 `private`，但这里的含义只是**「不进 sitemap」**：
    它们对公众开放（未登录也能打开，会显示登录入口），只是没有任何理由被搜索引擎
    收录 —— 它们只在一次跳转中出现，直接访问时要么缺参数、要么只是一块登录提示。
  */
  "/identity/consent": "private",
  "/identity/error": "private",

  /* ------------------------------ 初始化 ------------------------------ */
  // 只在站点还没有站主时有意义。收录它等于让搜索引擎去看一个引导页。
  "/oobe": "private",

  /* 0.40 第二阶段：独立页面 */
  /*
    独立页面。控制台列表与编辑器属于后台私密页面；公开地址为根级一段路径，由
    `(site)/[...path]` 兜底路由承接，因此无单独的公开路由模式。
  */
  "/dashboard/pages": "private",
  "/dashboard/pages/new": "private",
  "/dashboard/pages/[id]": "private",

  /*
    DEAR AI 的四条登记在 `lib/ai-routes.ts`：不携带 AI 模块的构建里，别名把该模块
    换成桩，四条地址连同页面文件一并从构建中消失。此处只展开，不再逐条写。
  */
  ...AI_ROUTE_ENTRIES,

  /* 0.40 第二阶段：纪念日与新 App */
  "/dashboard/monument": "private",
  "/dashboard/monument/settings": "private",
  "/dashboard/travel": "private",
  "/dashboard/travel/settings": "private",
  "/dashboard/travel/design": "private",
  /*
    音乐舱为预备入口：数据与列表动作已就绪，播放器与前台接入尚未启用。后台页面存在
    且明确标注未启用，因此照常登记为私密路由。
  */
  "/dashboard/music": "private",
  "/dashboard/music/settings": "private",

  /* 0.40：浪漫绮绘 */
  /*
    文娱志的三页。总览给统计与入口，`collection` 管四类收录记录，`settings` 是
    App 的设置页。三条都在 App 的 basePath 之下，进入该地址空间后侧边栏换成 App
    内导航。
  */
  "/dashboard/romance": "private",
  "/dashboard/romance/collection": "private",
  "/dashboard/romance/design": "private",
  "/dashboard/romance/data": "private",
  "/dashboard/romance/settings": "private",

  /* 0.40：云集成 */
  /*
    云集成两页：功能管理与关于。两页都在 App 的 basePath 之下，进入该地址空间后
    侧边栏换成 App 内导航。
  */
  "/dashboard/cloud": "private",
  "/dashboard/cloud/about": "private",

  /* 0.40 第二阶段：旅闻纪行公开地址 */
  "/travel": "public",
  "/travel/[id]": "dynamic",

  /* 专栏 */
  "/columns": "public",
  "/columns/[slug]": "dynamic",
  "/dashboard/articles/columns": "private",
  "/dashboard/articles/columns/[id]": "private",

  /* 0.40：浪漫绮绘公开地址 */
  /*
    书架只有一页：详情以弹窗呈现，不单独占地址。因此只登记一条固定地址，不设
    dynamic 的详情路由。
  */
  "/romance": "public",
} as const satisfies Record<string, RouteVisibility>;

/** 表里出现过的全部路由模式。 */
export type SiteRoute = keyof typeof SITE_ROUTES;

/** 进 sitemap 的固定地址。 */
export function publicRoutes(): SiteRoute[] {
  return (Object.keys(SITE_ROUTES) as SiteRoute[]).filter(
    (route) => SITE_ROUTES[route] === "public",
  );
}

/**
 * 进 sitemap、但地址要查库才知道的那些路由模式。
 *
 * 目前只有两条，且各自的数据源不同（文章与分类），所以调用方要按模式分派 —— 这里只
 * 负责说出「有哪些」，不负责知道怎么查。
 */
export function dynamicRoutes(): SiteRoute[] {
  return (Object.keys(SITE_ROUTES) as SiteRoute[]).filter(
    (route) => SITE_ROUTES[route] === "dynamic",
  );
}
