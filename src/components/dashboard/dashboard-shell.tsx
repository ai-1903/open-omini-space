"use client";

import {
  ArrowUpRightIcon,
  FlaskConicalIcon,
  LogOutIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
} from "lucide-react";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Transition,
} from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";

import { BrandMark } from "@/components/brand-mark";
import { useToast } from "@/components/feedback/toast";
import { AppNavEnterContext } from "@/components/dashboard/app-nav";
import { DashboardSearch } from "@/components/dashboard/dashboard-search";
import { IdentityNav } from "@/components/dashboard/identity-nav";
import { MobilePageChrome } from "@/components/dashboard/mobile-page-chrome";
import { MobilePageTransition } from "@/components/dashboard/mobile-page";
import { SettingsNav } from "@/components/dashboard/settings-nav";
import {
  SidebarNav,
  SIDEBAR_MOTION,
  sidebarSwapVariants,
  type SidebarSwapDirection,
} from "@/components/dashboard/sidebar-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { adminLogoutAction } from "@/lib/actions/auth";
import { ADMIN_LOGIN_PATH } from "@/lib/auth/dashboard-routes";
import { useIsDesktop } from "@/hooks/use-media-query";
import {
  toggleEditorToolbar,
  useEditorToolbar,
} from "@/hooks/use-editor-toolbar";
import {
  SIDEBAR_WIDTH,
  toggleSidebar,
  useSidebarCollapsed,
} from "@/hooks/use-sidebar-collapsed";
import { AppFrame } from "@/components/dashboard/app-frame";
import { appForPathname } from "@/lib/app-shell";
import type { DashboardNotice } from "@/lib/dashboard-notice-match";
import {
  sidebarLevelFor,
  type NavNode,
  type SidebarLevel,
} from "@/lib/nav";
import { EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * 仪表盘外壳：通栏顶栏 + 其下的侧边栏。
 *
 * 客户端组件，因为侧边栏宽度与右侧工具栏状态都要跟随 localStorage。
 * 权限检查留在服务端 —— 见 `app/dashboard/layout.tsx`。
 *
 * 两个折叠开关各管一摊，别搞混：
 *   - 左侧常驻菜单  → 开关在侧边栏**底部**，与它折叠的对象在一起
 *   - 编辑器的右侧悬浮工具栏 → 开关在**顶栏**（主题切换右侧），因为工具栏本身
 *     是浮在正文之上的，把开关也塞进去会随它一起被藏掉
 */
export function DashboardShell({
  siteTitle,
  devMode,
  nav,
  notices,
  tintApplies,
  activationBanner,
  children,
}: {
  siteTitle: string;
  /**
   * 处于开发模式时的登记信息，不在时是 null。
   *
   * 由服务端的 `/dashboard/layout.tsx` 读好递下来 —— 判据是快照在不在（见
   * `services/dev-mode.ts`），而那需要查库。
   */
  devMode: { changed: number; createdBy: string | null } | null;
  /**
   * 侧边栏要渲染的导航树，**已按设置过滤过**（`services/nav.ts`）。
   *
   * 由布局层读好递下来，而不是在这个组件里读 `NAV`：过滤要读库，而这是客户端组件。
   * 递下来的是一串已经定下来的地址，这一层不判断任何条件。
   */
  nav: readonly NavNode[];
  /**
   * 待办提醒标记，按标记名索引。
   *
   * 由服务端的 `/dashboard/layout.tsx` 读好递下来 —— 红点要显示数字，而数字来自
   * 库里的标记，客户端组件读不到。透传给主侧边栏与设置侧边栏，两处按各自条目的
   * 地址命中标记时画出来。
   */
  notices: Readonly<Record<string, DashboardNotice>>;
  /**
   * 当前主题在控制台是否生效（0.40：晨昏不生效）。
   *
   * 由布局层经 `themeAppliesTo` 判定后传入；本层不判断主题，只写入
   * `data-console-tint`，样式侧（`globals.css`）据此撤除页面色相与卡片散射。
   */
  tintApplies: boolean;
  /**
   * 未激活的提示，贴在整个顶栏的最上面。
   *
   * 由服务端的 `/dashboard/layout.tsx` 建好递下来（要不要显示得读库才知道），
   * 而落点在此处 —— 顶栏是 `sticky top-0`，放进来的东西天然常驻。递 `null`
   * 表示不显示。
   */
  activationBanner: React.ReactNode;
  children: React.ReactNode;
}) {
  const collapsed = useSidebarCollapsed();
  const isDesktop = useIsDesktop();
  const pathname = usePathname();

  /*
    有三个编辑器带右侧悬浮工具栏：文章、随笔与页面。开关只在上述三条路由出现。

    文章与随笔的骨架逐字同构（都消费 useEditorToolbar()、都动内边距、
    面板都靠 translate-x 滑出），页面编辑器也采用同一份骨架。判据缺一条的
    后果是：该编辑器的按钮不渲染，侧栏打不开也收不起。

    三条分开写，因为尾部形状不同：文章不带尾巴，随笔以 /edit 结尾，页面是
    /pages/<id> 与 /pages/new。
  */
  const hasEditorToolbar =
    /^\/dashboard\/editor\/[^/]+$/.test(pathname) ||
    /^\/dashboard\/essays\/[^/]+\/edit$/.test(pathname) ||
    /^\/dashboard\/pages\/(?:new|[^/]+)$/.test(pathname);

  /*
    页宽上限只在编辑器之外生效。

    三个编辑器带右侧悬浮工具栏，正文与工具栏都需要完整视口宽度。套上 80rem 后，
    大屏上右侧工具栏会与正文一起被挤到中间，两侧留下大片空白。判据与上面的
    工具栏开关一致，覆盖 /dashboard/editor/<id>、/dashboard/essays/<id>/edit、
    /dashboard/pages/<id> 与 /dashboard/pages/new 四条地址。
  */
  const unboundedWidth = hasEditorToolbar;

  /*
    侧栏轨道宽度。窄屏侧栏不渲染（宽度 0），此时轨道只剩主内容。

    一级侧边栏始终紧贴视口左边缘：外壳不居中、不设总宽上限，页宽限位只施加在
    右侧 `<main>` 内部（见下方）。编辑器页与非编辑器页切换时侧栏因此不产生横向跳动。
  */
  const sidebarTrack = isDesktop
    ? collapsed
      ? SIDEBAR_WIDTH.collapsed
      : SIDEBAR_WIDTH.expanded
    : "0rem";

  /*
    ── 侧边栏显示哪一层，与主空间分开判定 ──────────────────────────────────
    进设置 / 身份中心会把整条侧边栏换掉。从前「换成了哪一条」是从 pathname 前缀直接
    派生的，于是「返回」只能是一个指向 /dashboard 的链接：一次真实导航，右侧主空间
    跟着重载。

    站主要的不是这样。「返回」是**退回上一层级的侧边栏**，用户没有期待主空间跟着变，
    所以它不该重载。而既然它不产生导航，pathname 就不会变 —— 这一层真相只能由客户端
    状态持有；`sidebarLevelFor(pathname)` 给的是**默认值**，不是最终答案。

    下面那两行让它**退化成跟随 URL**：任何一次真实导航（点链接、前进后退、手改地址）
    都会把 override 清掉。没有它，「返回」之后再深链回设置，侧边栏会永远停在主菜单上。

    在渲染期 setState 是 React 那条「props 变了就调整 state」的官方写法，不多出一帧；
    换成 useEffect 的话会先按旧的 override 渲染一次，看起来是闪一下。
  */
  const [levelOverride, setLevelOverride] = React.useState<SidebarLevel | null>(
    null,
  );
  const [seenPathname, setSeenPathname] = React.useState(pathname);
  /*
    首屏不播放主内容进场。

    hasNavigated 只在发生过一次路径变化之后为 true。缺少该状态时，每次打开后台
    主内容都会上浮一次，读起来像页面抖动，而该动效并不对应任何操作。
  */
  const [hasNavigated, setHasNavigated] = React.useState(false);

  if (seenPathname !== pathname) {
    setSeenPathname(pathname);
    setLevelOverride(null);
    setHasNavigated(true);
  }

  const level = levelOverride ?? sidebarLevelFor(pathname);

  /*
    当前在哪一个 App 的地址空间里 —— **由地址查注册表，不由侧边栏层级推导**。

    ⚠️ 这是这一轮改动的核心：App **不再是侧边栏的一层**，它的导航渲染在自己的主空间
    里（见 `app-frame.tsx`）。所以这两件事从此没有关系，各查各的 —— 从 URL 推导层级
    的那个函数不再知道 App 是什么。

    ⚠️ **这里没有「是 Linker 吗」这类判断，将来也不该有。** 全部 App 都由同一份
    注册表驱动 —— 加一个 App 只改 `lib/app-shell.ts`。

    不在任何一片地址空间里时是 `null`，主空间原样渲染（绝大多数后台页面都走这一支）。
  */
  const activeApp = appForPathname(pathname);

  /**
   * 侧边栏的「返回」：退回上一层级的侧边栏。
   *
   * 它**不导航**，这正是这条需求的关键 —— 点下去地址不变、主空间不重载，只有左边
   * 这一列退回去。所以它是 button 而不是 Link：一个不产生导航的控件不该长得像链接，
   * 也不该出现在右键「在新标签页打开」里。
   */
  const backToMain = () => setLevelOverride("main");

  /*
    侧边栏层级替换的入场方向。

    方向按层级深度判定：主菜单为 0，设置与身份中心各为 1。深度变浅即返回，深度
    变深或同层更换即前进。返回按钮不产生导航，因此无新地址可依据，层级深度是
    唯一稳定判据。

    于是：主菜单进入设置或身份中心时，旧内容向左渐隐，新内容自右向左进入；
    返回时方向反转。方向只在此处计算一次。
  */
  const [lastLevel, setLastLevel] = React.useState<SidebarLevel>(level);
  const [levelDirection, setLevelDirection] =
    React.useState<SidebarSwapDirection>("forward");

  if (lastLevel !== level) {
    setLevelDirection(
      sidebarLevelDepth(level) < sidebarLevelDepth(lastLevel)
        ? "back"
        : "forward",
    );
    setLastLevel(level);
  }

  const reduceMotion = useReducedMotion() ?? false;
  const navSwapVariants = React.useMemo(
    () => sidebarSwapVariants(reduceMotion),
    [reduceMotion],
  );

  /*
    侧边栏要从顶栏下方开始，而顶栏在开发模式下会高一截。

    这个高度只写一次、由两处读（侧边栏的 `top` 与 `height`），所以它必须是一个变量
    而不是两个写死的 `14`。写死的话，横幅出现时侧边栏会被它压住一截 —— 那是一个只在
    开发模式下才出现、而开发模式恰恰是最常被打开的位置重合 bug。
  */
  /*
    顶栏高度的初值。真实高度由下面的 ResizeObserver 量出来覆盖。

    写死常量是不够的：顶栏里会多出横幅（开发模式一条、未激活一条，两者可以同时
    出现），而横幅的行数随窗口宽度变 —— 窄屏上折成两行，常量就偏小，偏小会让
    侧边栏的上沿钻进顶栏里面。量出来则三种情形都对。
  */
  const fallbackHeaderHeight = devMode ? "6rem" : "3.5rem";
  const headerRef = React.useRef<HTMLElement | null>(null);
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = React.useState<
    string | null
  >(null);

  React.useEffect(() => {
    const header = headerRef.current;

    if (!header) return;

    const observer = new ResizeObserver(() => {
      setMeasuredHeaderHeight(`${header.offsetHeight}px`);
    });

    observer.observe(header);

    return () => observer.disconnect();
  }, []);

  const headerHeight = measuredHeaderHeight ?? fallbackHeaderHeight;

  /*
    三层侧边栏只在此处派发一次，窗口两侧共用，漏改一处不会有半边生效。

    层级替换的转场：换层等于换 key。AnimatePresence 让旧内容在退场期间保留，
    新内容同时入场；mode="popLayout" 将退场层抽离文档流（改为绝对定位），新内容
    立即接管位置，两层不会叠加撑高，交替时也不会塌陷。

    首屏用 initial={false} 关闭进场。进出方向由 levelDirection 给出。
  */
  const renderNav = (variant: "sidebar" | "bar") => (
    <motion.div
      /*
        窄屏导航条在文档流中，换层后自身高度会变化，用 layout 承接该变化；
        宽屏侧边栏高度固定，无需布局动画。
      */
      layout={variant === "bar" && !reduceMotion}
      transition={SIDEBAR_MOTION.swap.spring}
      /*
        点击指向当前地址的链接时清除 override。返回之后地址不变，override 只在
        真实导航时清除；若目标地址与当前地址相同，Link 不产生导航，override 会
        一直保留，点击看起来无反应。判据收为 href === pathname。
      */
      onClickCapture={(event) => {
        const anchor =
          event.target instanceof Element ? event.target.closest("a") : null;
        if (anchor?.getAttribute("href") === pathname) setLevelOverride(null);
      }}
      /*
        relative 供 popLayout 使用：退场层被绝对定位，需要定位祖先固定原位。
        overflow-hidden 让横向位移不出侧边栏边界。Tooltip 走 Portal，不受裁剪。
      */
      className="relative overflow-hidden"
    >
      <AnimatePresence
        initial={false}
        mode="popLayout"
        custom={levelDirection}
      >
        <motion.div
          key={level}
          custom={levelDirection}
          variants={navSwapVariants}
          initial="enter"
          animate="center"
          exit="exit"
          className="w-full min-h-0 flex-1"
        >
          {/*
            侧边栏派发。设置系统与身份中心各自替换为独立一套，其余一律为主侧边栏
            导航树，包括位于 App 地址空间时。
          */}
          {level === "identity" ? (
            <IdentityNav variant={variant} onBack={backToMain} />
          ) : level === "settings" ? (
            <SettingsNav
              variant={variant}
              onBack={backToMain}
              notices={notices}
            />
          ) : (
            <SidebarNav variant={variant} nav={nav} notices={notices} />
          )}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  );

  return (
    /*
      控制台主空间携带 `data-surface="console"`：0.40 的表面配色（基础背景 /
      Card Stack 前景 / 控件填充）在该作用域内替换为控制台取值，见
      `globals.css` 的「控制台表面（0.40）」一段。前台不含该属性，不受影响。

      `bg-background` 必须绘制在本层：body 仍为全站底色，而控制台浅色底较其更冷
      一档，未铺本层会露出前台的白。
    */
    <div
      data-surface="console"
      data-console-tint={tintApplies ? "on" : "off"}
      className="min-h-dvh bg-background"
      style={
        {
          "--dashboard-header-h": headerHeight,
        } as React.CSSProperties
      }
    >
      {/* ── 顶栏 ─────────────────────────────────────────────────────── */}
      <header
        ref={headerRef}
        className="sticky top-0 z-40 border-b border-border/60 bg-card/85 backdrop-blur-xl"
      >
        {/*
          未激活那条提示贴在整个顶栏的最上面。

          ⚠️ 位置在顶栏**里面**，不在它下面 —— 理由与下面那条开发模式横幅逐字相同：
          顶栏是 `sticky top-0`，插在下面的横幅会跟着正文滚走，而「别把本站用于正式
          用途」这句话的全部意义就在于一直看得到。
        */}
        {activationBanner}

        {/*
          顶栏内层铺满全宽，与下方「侧栏 + 主内容」的左沿对齐。
          顶栏边框仍画满视口宽度，页宽限位留给右侧主内容。
        */}
        <div className="flex h-14 w-full items-center gap-3 px-4 sm:px-6">
          <Link
            href="/dashboard"
            className="flex items-center gap-2 text-sm font-medium tracking-tight"
          >
            {/*
              站徽。此前这里是 CSS 画的一个方块（`bg-foreground` 底套 `bg-background`
              小方块），现在换成 `public/ic-svg.svg` 那一个四角形。

              颜色仍然跟着正文走 —— 遮罩填的就是 `currentColor`，与原来那个方块
              一个道理，深浅色与主题色都不用另外再判一次。
            */}
            <BrandMark className="size-6 text-foreground" />
            <span className="truncate">{siteTitle}</span>
            <span className="hidden rounded-md border border-border/70 px-1.5 py-0.5 text-[10px] text-muted-foreground sm:inline">
              管理
            </span>
          </Link>

          <div className="ml-auto flex items-center gap-1">
            {/*
              搜索入口在「访问站点」左侧：桌面为输入框，窄屏收成图标。窄屏点开后
              覆盖顶栏，结果显示在输入栏下方。
            */}
            <DashboardSearch />

            {/*
              新标签页打开是有意例外：站内导航默认沿用当前标签页，而「访问站点」
              跳出后台去浏览前台，保留后台的编辑现场更符合操作顺序。
            */}
            <Link
              href="/"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground sm:flex"
            >
              访问站点
              <ArrowUpRightIcon className="size-3.5" />
            </Link>

            <ThemeToggle />

            <EditorToolbarToggle visible={hasEditorToolbar} />

            <AdminLogoutButton />
          </div>
        </div>

        {/*
          开发模式横幅贴在顶栏**里面**，而不是插在它下面。

          插在下面的话，顶栏是 `sticky top-0` 而横幅会跟着内容滚走 —— 这条提示的全部
          意义就在于「一直看得到」，滚走等于没有。放进顶栏则它天然常驻，代价只是顶栏
          从 3.5rem 变高一点，而侧边栏那个 `top-14` 也是相对顶栏算的，跟着一起往下。
        */}
        {devMode ? <DevModeBanner devMode={devMode} /> : null}
      </header>

      {/*
        侧栏与主内容容器铺满全宽：一级侧边栏始终紧贴视口左边缘。
        页宽限位只在右侧 `<main>` 内部生效，与侧栏宽度互不影响。
      */}
      <div className="flex w-full">
        {/* ── 侧边栏 ───────────────────────────────────────────────────── */}
        <aside
          style={{ width: isDesktop ? sidebarTrack : undefined }}
          className={cn(
            "sticky top-[var(--dashboard-header-h)] z-30 hidden h-[calc(100dvh-var(--dashboard-header-h))] shrink-0 border-r border-border/60 bg-sidebar lg:block",
            "transition-[width] duration-(--duration-slow) ease-standard",
          )}
        >
          <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain p-3">
            {renderNav("sidebar")}

            {/* 折叠开关贴着它折叠的对象，收起后也不会跑掉。 */}
            <div className="mt-auto hidden pt-4 lg:block">
              <SidebarCollapseButton collapsed={collapsed} />
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          {/*
            ⚠️ 移动端不再渲染横向导航条。窄屏改成 Web App 形态：
            `/dashboard` 是两列模块宫格，功能页由页面内的移动页头（返回 +
            四组内的全宽分段切换器）承担层级，不再横向拥挤滚动。
          */}

          <main className="min-w-0 overflow-x-clip px-4 py-6 sm:px-6 sm:py-8">
            {/*
              主内容的页宽限位严格放在 `<main>` 内部：
              常规页 `max-w-7xl mx-auto`，概览页自身收窄到 `max-w-6xl`，
              编辑器页例外，正文与右侧工具栏需要完整视口宽度。
            */}
            <div
              className={cn(
                "mx-auto w-full",
                unboundedWidth ? undefined : "max-w-7xl",
              )}
            >
              <MobilePageChrome nav={nav} />

              {(() => {
                /*
                  位于 App 地址空间时，主空间外套一层 AppFrame，把 App 导航作为嵌套列
                  画在内容左侧。主侧边栏照旧。

                  主内容进场动画包在 AppFrame 内部：只有右侧页面淡入，App 导航列不随
                  每次导航淡出。进入 App 时的横向淡入由 AppNav 自身处理。
                */
                const content =
                  activeApp && !activeApp.selfFramed ? (
                    <AppNavEnterContext.Provider value={hasNavigated}>
                      <AppFrame app={activeApp}>
                        <MainContentEnter
                          key={pathname}
                          play={hasNavigated && isDesktop}
                        >
                          {children}
                        </MainContentEnter>
                      </AppFrame>
                    </AppNavEnterContext.Provider>
                  ) : (
                    <MainContentEnter
                      key={pathname}
                      play={hasNavigated && isDesktop}
                    >
                      {children}
                    </MainContentEnter>
                  );

                /*
                  移动端统一转场：只在 shell 装载一次，页面与嵌套 layout 不再各写一份。
                  页头（MobilePageChrome）位于转场层外，不参与滑动。
                */
                return isDesktop ? (
                  content
                ) : (
                  <MobilePageTransition pathname={pathname}>
                    {content}
                  </MobilePageTransition>
                );
              })()}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}

/*
 * 主内容换页入场：轻微上浮与淡入。
 *
 * 距离取 8px。该动画只用于避免新内容瞬间替换旧内容，位移再大就会读成页面跳变，
 * 比不做更显眼。
 */
const MAIN_CONTENT_MOTION = {
  distance: 8,
  spring: {
    type: "spring",
    stiffness: 380,
    damping: 34,
    mass: 1,
  } satisfies Transition,
} as const;

/*
 * 主内容换页入场。
 *
 * 外壳按 pathname 更换 key，使组件重装载；play 在首屏为 false，不播放进场。
 * RSC 刷新不改变 pathname，因此不会重装载，也不会重复播放。
 *
 * 此处刻意不做退场：App Router 替换子节点是一次完成的，感知到换页时旧内容已经
 * 不在，退场会与路由切换相互干扰，出现两层同时半透明的一帧。只做新内容进场，
 * 旧内容由路由直接替换，新内容从透明浮上，交接处看不出硬切。
 */
function MainContentEnter({
  play,
  children,
}: {
  play: boolean;
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotion() ?? false;

  return (
    <motion.div
      initial={
        play
          ? reduceMotion
            ? { opacity: 0 }
            : { opacity: 0, y: MAIN_CONTENT_MOTION.distance }
          : false
      }
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduceMotion
          ? { duration: 0.15, ease: EASE.standard }
          : MAIN_CONTENT_MOTION.spring
      }
    >
      {children}
    </motion.div>
  );
}

/** 侧边栏层级深度：主菜单 0，设置与身份中心各 1。用于判断返回。 */
function sidebarLevelDepth(level: SidebarLevel): number {
  return level === "main" ? 0 : 1;
}

/**
 * 开发模式横幅。
 *
 * ── 为什么它必须常驻 ────────────────────────────────────────────────────
 * 开发模式最危险的地方不是它做了什么，而是**它开着的时候看不出来**：后台长得和平时
 * 一模一样，但改的东西只有自己看得到。一个会随页面滚走的提示等于没有提示，所以这条
 * 横幅在顶栏里，页面上滚下滚它都在。
 *
 * ── 语气 ────────────────────────────────────────────────────────────────
 * 说事实、不说注意事项：当前处于什么状态、改动影响谁、有多少项待应用。三句都是站主
 * 此刻需要知道的，而「记得应用」这种话不必写 —— 旁边就是那个按钮。
 */
function DevModeBanner({
  devMode,
}: {
  devMode: { changed: number; createdBy: string | null };
}) {
  return (
    <div className="flex items-center gap-2 border-t border-[#9e6a03]/30 bg-[#9e6a03]/10 px-4 py-1.5 text-xs text-[#9e6a03] sm:px-6 dark:border-[#d29922]/30 dark:bg-[#d29922]/10 dark:text-[#d29922]">
      <FlaskConicalIcon className="size-3.5 shrink-0" aria-hidden />

      <span className="min-w-0 flex-1 truncate">
        开发模式已启用。改动仅对管理员生效，访客仍是已发布的版本。
      </span>

      <span className="shrink-0 tabular-nums">
        {devMode.changed} 项待应用
      </span>

      <Link
        href="/dashboard/settings/developer/maintenance"
        className="shrink-0 underline underline-offset-2 hover:no-underline"
      >
        应用
      </Link>
    </div>
  );
}

/**
 * 侧边栏底部的折叠按钮。
 *
 * 一直可见：侧边栏收起后它仍在原位（只是变成图标），所以永远点得到。
 */
function SidebarCollapseButton({ collapsed }: { collapsed: boolean }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={toggleSidebar}
      aria-expanded={!collapsed}
      aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
      className={cn(
        "w-full text-muted-foreground",
        collapsed ? "justify-center px-0" : "justify-start",
      )}
    >
      {collapsed ? (
        <PanelLeftOpenIcon className="size-4" />
      ) : (
        <>
          <PanelLeftCloseIcon className="size-4" />
          收起
        </>
      )}
    </Button>
  );
}

/**
 * 退出后台登录。
 *
 * 只销毁 admin 会话，前台的登录状态不受影响 —— 两枚 Cookie 分开正是为了
 * 这个：在后台点退出不该把自己从前台也踢出去。
 */
function AdminLogoutButton() {
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="退出后台"
      title="退出后台"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await adminLogoutAction();
          toast.success("已退出后台登录");
          window.location.replace(ADMIN_LOGIN_PATH);
        } finally {
          setBusy(false);
        }
      }}
    >
      <LogOutIcon />
    </Button>
  );
}

/**
 * 顶栏中控制编辑器右侧工具栏的开关。
 *
 * `visible` 变化时用宽度 + 透明度 + 缩放一起过渡，而不是在 `hidden`/`block`
 * 之间硬切 —— 后者没有动画，视觉上是「突然蹦出来」。图标本身再做一次旋转 +
 * 交叉淡入，比直接替换更连贯。
 */
function EditorToolbarToggle({ visible }: { visible: boolean }) {
  const open = useEditorToolbar();

  return (
    <div
      className={cn(
        "overflow-hidden transition-all duration-(--duration-slow) ease-standard",
        visible
          ? "ml-0.5 w-8 scale-100 opacity-100"
          : "pointer-events-none ml-0 w-0 scale-90 opacity-0",
      )}
      // 不可见时移出无障碍树，避免屏幕阅读器读到一个够不着的按钮。
      aria-hidden={!visible}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={toggleEditorToolbar}
        aria-expanded={open}
        aria-label={open ? "收起文章设置面板" : "展开文章设置面板"}
        tabIndex={visible ? 0 : -1}
        title="文章设置面板"
      >
        <span className="relative size-4">
          <PanelRightCloseIcon
            className={cn(
              "absolute inset-0 size-4 transition-all duration-(--duration-slow) ease-standard",
              open
                ? "rotate-0 scale-100 opacity-100"
                : "rotate-90 scale-75 opacity-0",
            )}
          />
          <PanelRightOpenIcon
            className={cn(
              "absolute inset-0 size-4 transition-all duration-(--duration-slow) ease-standard",
              open
                ? "-rotate-90 scale-75 opacity-0"
                : "rotate-0 scale-100 opacity-100",
            )}
          />
        </span>
      </Button>
    </div>
  );
}
