"use client";

import { ChevronRightIcon } from "lucide-react";
import { motion, useReducedMotion, type Transition } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";

import { NAV_ICONS } from "@/components/dashboard/nav-icons";
import { NavNoticeBadge } from "@/components/dashboard/nav-notice-badge";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  dashboardNoticeForTarget,
  type DashboardNotice,
} from "@/lib/dashboard-notice-match";
import { useSidebarCollapsed } from "@/hooks/use-sidebar-collapsed";
import { EASE } from "@/lib/motion";
import {
  isGroupActive,
  isLinkActive,
  navLeaves,
  pickActiveHref,
  type NavGroup,
  type NavLink,
  type NavNode,
} from "@/lib/nav";
import { cn } from "@/lib/utils";

/*
 * 侧边栏动效参数。
 *
 * 三处消费方：本文件的分组展开、设置导航与统一身份中心的分组切换、外壳的侧边栏
 * 层级替换。参数只写一份，各处手感才一致。
 *
 * 回弹按变化幅度分档：变化小时用临界阻尼（不越过目标），中等留一点回弹，大的
 * 允许过冲与极轻微的二次回弹。幅度由调用方量出的像素数给出，本层只做换算。
 */
/**
 * 侧边栏导航列的滚动容器。
 *
 * 整列内容超过视口时由导航根滚动，不依赖外层页面。要点有三：
 *
 *   min-h-0        在 flex 列里允许缩到内容高度以下，否则内容会把父级撑开而不滚。
 *   overflow-y-auto 滚动发生在此处；overscroll-contain 防止滚到尽头后带动整页。
 *   细滚动条        只在悬停/滚动时出现，不占设计稿里的留白。
 *
 * 不放在 SidebarReveal 上：Reveal 的 overflow-hidden 只负责高度动画裁剪，
 * 加入滚动会让两者互相干扰。
 */
export const SIDEBAR_SCROLL_CLASS =
  "min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-track]:bg-transparent";

/** 侧边栏列可用的最大高度：扣掉顶栏、内边距与底部折叠按钮。 */
export const SIDEBAR_SCROLL_MAX_HEIGHT =
  "max-h-[calc(100dvh-var(--dashboard-header-h)-4.5rem)]";

export const SIDEBAR_MOTION = {
  /** 高度变化的幅度分档，单位为 px。 */
  span: {
    /** 低于该值：位移很小，回弹只会像抖动。 */
    quiet: 24,
    /** 高于该值：内容被替换，允许更明显的过冲。 */
    large: 160,
  },
  /*
   * 三档弹簧。阻尼比 = damping / (2 * sqrt(stiffness))：等于 1 时临界阻尼、
   * 不越过目标；越小回弹越明显。
   */
  spring: {
    /** 临界阻尼，不越过目标。 */
    quiet: {
      type: "spring",
      stiffness: 420,
      damping: 41,
      mass: 1,
    } satisfies Transition,
    /** 轻微回弹，过冲约 4%。 */
    medium: {
      type: "spring",
      stiffness: 380,
      damping: 27,
      mass: 1,
    } satisfies Transition,
    /** 先过冲约 15%，再以不足 2% 的幅度回一次。 */
    large: {
      type: "spring",
      stiffness: 300,
      damping: 18,
      mass: 1,
    } satisfies Transition,
    /*
     * 收起专用：临界阻尼、收得更快。
     *
     * 高度不能过冲为负值，负的 height 会被浏览器截断成 0，弹簧回升时出现回闪。
     * 所以收起一律不过冲。
     */
    collapse: {
      type: "spring",
      stiffness: 520,
      damping: 44,
      mass: 1,
    } satisfies Transition,
  },
  /** 侧边栏层级替换：横向偏移（px）与进出场弹簧。 */
  swap: {
    distance: 14,
    spring: {
      type: "spring",
      stiffness: 380,
      damping: 30,
      mass: 1,
    } satisfies Transition,
    /** 退场更短、不回弹：离场无需被看清。 */
    exit: {
      type: "spring",
      stiffness: 520,
      damping: 42,
      mass: 1,
    } satisfies Transition,
  },
} as const;

/** 侧边栏层级替换的方向。forward 表示进入更深一层。 */
export type SidebarSwapDirection = "forward" | "back";

/** 按变化幅度（像素）选弹簧。 */
export function springForSpan(span: number): Transition {
  const magnitude = Math.abs(span);

  if (magnitude < SIDEBAR_MOTION.span.quiet) return SIDEBAR_MOTION.spring.quiet;
  if (magnitude < SIDEBAR_MOTION.span.large) return SIDEBAR_MOTION.spring.medium;

  return SIDEBAR_MOTION.spring.large;
}

/*
 * 侧边栏层级替换的进出场：新内容从进入方向进入，旧内容往反方向退。
 *
 * forward（主菜单进入设置或身份中心）：旧内容向左渐隐，新内容自右向左进入。
 * back：方向反转，形成从哪里来回哪里去。减弱动效时横向偏移归零，只保留交叉淡入。
 */
export function sidebarSwapVariants(reduceMotion: boolean) {
  const distance = reduceMotion ? 0 : SIDEBAR_MOTION.swap.distance;
  const enterTransition = reduceMotion
    ? { duration: 0.16, ease: EASE.entrance }
    : SIDEBAR_MOTION.swap.spring;
  const exitTransition = reduceMotion
    ? { duration: 0.12, ease: EASE.exit }
    : SIDEBAR_MOTION.swap.exit;

  return {
    enter: (direction: SidebarSwapDirection) => ({
      opacity: 0,
      x: direction === "forward" ? distance : -distance,
      transition: enterTransition,
    }),
    center: { opacity: 1, x: 0, transition: enterTransition },
    exit: (direction: SidebarSwapDirection) => ({
      opacity: 0,
      x: direction === "forward" ? -distance : distance,
      transition: exitTransition,
    }),
  };
}

/*
 * 侧边栏中一段可折叠内容。展开与收起时高度由弹簧带动，不作跳变。
 *
 * 高度由内容量得：CSS 无法过渡 auto 与 0 之间的高度，Motion 的 layout 会在每帧
 * 缩放内容、文字随之变形。此处量内容高度，外层高度在 0 与该像素值之间过渡，
 * 文字不动，后续条目随每帧高度下移。
 *
 * 内容保持装载：收起时内容仍在 DOM，仅由 height: 0 与 overflow: hidden 隐藏。
 * 收起状态下因此可量到真实高度，展开时不必先渲染再测量，也不会闪一帧。代价是
 * 链接仍在 DOM 中，收起时必须写 inert 与 aria-hidden，否则键盘可 Tab 进入
 * 不可见区域。
 *
 * 首次交互之前不播放动画：页面打开时分组本应处于展开状态，再播放一次展开动画
 * 会像页面抖动。首次交互之前过渡时长为零，状态正确但不动。
 */
export function SidebarReveal({
  open,
  className,
  contentClassName,
  spanHint,
  children,
}: {
  open: boolean;
  /** 外层（动画壳）类名。 */
  className?: string;
  /** 内容层类名：缩进、间距与左侧竖线。 */
  contentClassName?: string;
  /*
   * 展开前的高度估计（px）。仅内容随展开才装载的调用方需要给出：收起状态下量
   * 不到真实高度，不给时首次展开会落入最小档、不回弹。
   */
  spanHint?: number;
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const [interactive, setInteractive] = React.useState(false);
  const [seenOpen, setSeenOpen] = React.useState(open);
  const [contentHeight, setContentHeight] = React.useState(0);
  const contentRef = React.useRef<HTMLDivElement | null>(null);

  // 首次交互之前不播放动画，见组件说明。渲染期更新状态是 React 认可的
  // props 变化后调整 state 的写法，不会多出一帧。
  if (seenOpen !== open) {
    setSeenOpen(open);
    if (!interactive) setInteractive(true);
  }

  React.useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;

    const measure = () => {
      setContentHeight(content.offsetHeight);
    };

    measure();

    /*
     * 监听内容高度，不监听外层高度：外层高度是动画目标，监听会形成自追。
     * 内容高度只在内容变化时更新（分组条目变化、字号变化）。
     */
    const observer = new ResizeObserver(measure);
    observer.observe(content);

    return () => observer.disconnect();
  }, []);

  const heightTransition = React.useMemo<Transition>(() => {
    if (!interactive || reduceMotion) return { duration: 0 };
    if (!open) return SIDEBAR_MOTION.spring.collapse;

    return springForSpan(contentHeight || spanHint || 0);
  }, [contentHeight, interactive, open, reduceMotion, spanHint]);

  return (
    <motion.div
      className={cn("overflow-hidden", className)}
      initial={false}
      animate={{
        height: open ? contentHeight || "auto" : 0,
        opacity: open ? 1 : 0,
      }}
      transition={{
        height: heightTransition,
        opacity: { duration: interactive && !reduceMotion ? 0.18 : 0 },
      }}
      // 收起时移出无障碍树与 Tab 顺序；展开时不写该属性。
      inert={open ? undefined : true}
      aria-hidden={open ? undefined : true}
    >
      <div ref={contentRef} className={contentClassName}>
        {children}
      </div>
    </motion.div>
  );
}

/**
 * The dashboard's main navigation, rendered from the registry in `lib/nav.ts`.
 *
 * Two variants, because the two places it appears are genuinely different:
 *
 *   - `"sidebar"` — the tall left column at `lg` and up. Hierarchy is shown:
 *     groups are disclosure rows and their children indent beneath them.
 *   - `"bar"` — the horizontal strip on narrow screens. Hierarchy is dropped
 *     and every destination is listed flat: a disclosure has nowhere to open
 *     inside a row that scrolls sideways, and making the user expand a group
 *     before they can see its links is worse than showing all of them.
 *
 * The variant is a prop rather than a `useMediaQuery` check because the shell
 * already knows which is which — it renders one inside the sidebar and one
 * inside a `lg:hidden` bar. Branching on a media query would also mean the
 * server and the client disagree on the first paint.
 */
export function SidebarNav({
  variant = "sidebar",
  nav,
  notices = {},
}: {
  variant?: "sidebar" | "bar";
  /**
   * 要渲染的导航树。**由服务端过滤好之后递下来**（`services/nav.ts`）——
   * 未启用的可选功能不该在侧边栏里占一行，而「哪个功能启用了」是站主设置里的值，
   * 客户端组件读不到。所以这一层拿到的就是一串已经定下来的地址，它不判断任何条件。
   */
  nav: readonly NavNode[];
  /**
   * 待办提醒标记，按标记名索引。由服务端读好递下来。
   *
   * 某个条目的地址命中标记的 targets 时，该条目右侧画红点与数字。判据用相等而非
   * 前缀，理由见 `dashboard-notice-match.ts`。不给时为空对象，即不显示任何提醒。
   */
  notices?: Readonly<Record<string, DashboardNotice>>;
}) {
  const pathname = usePathname();
  const collapsed = useSidebarCollapsed();

  // 用的是**过滤后**的那一批：否则一个被藏起来的条目仍会参与「谁亮着」的竞争，
  // 而赢下来的那个在界面上并不存在 —— 表现为整条侧边栏一条都不亮。
  const activeHref = pickActiveHref(pathname, navLeaves(nav));

  if (variant === "bar") {
    return (
      <TooltipProvider>
        <nav className="flex gap-1 overflow-x-auto" aria-label="主导航">
          {navLeaves(nav).map((link) => (
            <NavLinkItem
              key={link.href}
              link={link}
              active={link.href === activeHref}
              collapsed={false}
              notices={notices}
            />
          ))}
        </nav>
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <nav
        className={cn(
          "flex flex-col gap-1",
          SIDEBAR_SCROLL_CLASS,
          SIDEBAR_SCROLL_MAX_HEIGHT,
          collapsed ? "items-stretch" : "",
        )}
        aria-label="主导航"
      >
        {nav.map((node, index) => {
          const SECTION_BY_KEY: Record<string, string> = {
            articles: "内容",
            essays: "内容",
            books: "内容",
            "/dashboard/pages": "内容",
            "/dashboard/moments": "内容",
            "/dashboard/comments": "互动",
            users: "互动",
            "/dashboard/commerce": "互动",
            files: "资源",
            "/dashboard/gallery": "资源",
            "/dashboard/ai": "智能与扩展",
            "/dashboard/dear-ai": "智能与扩展",
            "/dashboard/linker": "智能与扩展",
            apps: "智能与扩展",
          };
          const key = node.kind === "link" ? node.href : node.id;
          const section = SECTION_BY_KEY[key] ?? null;
          const prevNode = index > 0 ? nav[index - 1] : null;
          const prevKey = prevNode
            ? prevNode.kind === "link"
              ? prevNode.href
              : prevNode.id
            : null;
          const prevSection = prevKey ? (SECTION_BY_KEY[prevKey] ?? null) : null;
          const showHeading = !collapsed && section !== null && section !== prevSection;

          return (
            <React.Fragment key={key}>
              {showHeading ? (
                <p className="shrink-0 px-2.5 pt-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/75 select-none">
                  {section}
                </p>
              ) : null}
              {node.kind === "link" ? (
                <NavLinkItem
                  link={node}
                  active={node.href === activeHref}
                  collapsed={collapsed}
                  notices={notices}
                />
              ) : (
                <NavGroupItem
                  group={node}
                  pathname={pathname}
                  activeHref={activeHref}
                  collapsed={collapsed}
                  notices={notices}
                />
              )}
            </React.Fragment>
          );
        })}
      </nav>
    </TooltipProvider>
  );
}

/* -------------------------------------------------------------------------- */
/* Leaves                                                                     */
/* -------------------------------------------------------------------------- */

function NavLinkItem({
  link,
  active,
  collapsed,
  nested = false,
  notices,
}: {
  link: NavLink;
  active: boolean;
  collapsed: boolean;
  nested?: boolean;
  notices: Readonly<Record<string, DashboardNotice>>;
}) {
  const Icon = NAV_ICONS[link.icon];
  const notice = dashboardNoticeForTarget(notices, link.href);

  const Destination = link.fullDocument ? "a" : Link;
  const node = (
    <Destination
      href={link.href}
      /*
        见 `NavLink.noPrefetch`：渲染期间写库的入口不能预取，否则用户没点也会多一行。
        `undefined` 是默认预取，只有显式 false 才关。
      */
      {...(!link.fullDocument && link.noPrefetch ? { prefetch: false } : {})}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex shrink-0 items-center gap-2.5 rounded-lg text-[13px] transition-colors",
        collapsed ? "h-8 justify-center px-0" : "h-8 px-2.5",
        // Nested rows sit inside a border-left rule; the icon is dropped so the
        // indent, not a second icon, carries the hierarchy.
        nested && !collapsed && "h-7.5 pl-2.5",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground",
      )}
    >
      {nested && !collapsed ? null : <Icon className="size-4 shrink-0" />}
      {/* Collapsed, the label stays in the accessibility tree so the link is
          never an unnamed element. */}
      <span className={collapsed ? "sr-only" : "truncate"}>{link.label}</span>
      {/* 有提醒时在右侧画红点与数字。收起时只画点，靠绝对定位贴在图标角上。 */}
      {notice === null ? null : collapsed ? (
        <NavNoticeBadge notice={notice} dotOnly className="absolute right-1 top-1" />
      ) : (
        <NavNoticeBadge notice={notice} className="ml-auto" />
      )}
    </Destination>
  );

  // Collapsed, the tooltip restores the label that was just hidden.
  return collapsed ? (
    <Tooltip>
      <TooltipTrigger render={node} />
      <TooltipContent side="right">{link.label}</TooltipContent>
    </Tooltip>
  ) : (
    node
  );
}

/* -------------------------------------------------------------------------- */
/* Groups                                                                     */
/* -------------------------------------------------------------------------- */

function NavGroupItem({
  group,
  pathname,
  activeHref,
  collapsed,
  notices,
}: {
  group: NavGroup;
  pathname: string;
  activeHref: string | null;
  collapsed: boolean;
  notices: Readonly<Record<string, DashboardNotice>>;
}) {
  /**
   * Expansion is state, but its default is derived rather than stored: a group
   * opens when it holds the current page, and otherwise stays closed. Only the
   * user's explicit toggles are kept, so navigating into a group opens it while
   * a deliberate collapse still sticks.
   */
  const [overrides, setOverrides] = React.useState<Record<string, boolean>>({});
  const expanded = overrides[group.id] ?? isGroupActive(pathname, group);

  const toggle = () =>
    setOverrides((previous) => ({
      ...previous,
      [group.id]: !(previous[group.id] ?? isGroupActive(pathname, group)),
    }));

  const [first, ...rest] = group.children;

  /*
   * Collapsed, the sidebar is 4.25rem wide — far too narrow for a disclosure
   * control, and there is no room for the children either. The group becomes a
   * single icon linking to whichever child is current (or the first one), with
   * the group name in a tooltip.
   */
  if (collapsed) {
    const target =
      group.children.find((child) => isLinkActive(pathname, child)) ?? first;

    const GroupDestination = target.fullDocument ? "a" : Link;
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <GroupDestination
              href={target.href}
              aria-current={isGroupActive(pathname, group) ? "page" : undefined}
              className={cn(
                "flex h-8 shrink-0 items-center justify-center rounded-lg px-0 text-sm transition-colors",
                isGroupActive(pathname, group)
                  ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                  : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
              )}
            >
              <NavGroupIcon group={group} pathname={pathname} />
            </GroupDestination>
          }
        />
        <TooltipContent side="right">{group.label}</TooltipContent>
      </Tooltip>
    );
  }

  // `first` is always defined: a group with no children is a mistake in the
  // registry, and `NAV` is a literal that type-checks as non-empty in practice.
  if (!first) return null;
  const FirstDestination = first.fullDocument ? "a" : Link;

  return (
    <div className="shrink-0">
      {/*
        The label navigates; the chevron toggles. Two separate controls rather
        than one, because a link that also expands is a control that does two
        different things depending on where you click.
      */}
      <div className="flex items-center gap-0.5">
        <FirstDestination
          href={first.href}
          /*
           * Marked as the current page only while the group is collapsed.
           * Expanded, this row and the child beneath it point at the same URL,
           * and marking both would have a screen reader announce the current
           * page twice for one destination. Expanded, the child carries it.
           */
          aria-current={
            !expanded && activeHref === first.href ? "page" : undefined
          }
          className={cn(
            "flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors",
            isGroupActive(pathname, group)
              ? "font-medium text-foreground"
              : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground",
          )}
        >
          <NavGroupIcon group={group} pathname={pathname} />
          <span className="truncate">{group.label}</span>
        </FirstDestination>

        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          aria-label={expanded ? `收起${group.label}` : `展开${group.label}`}
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground"
        >
          <ChevronRightIcon
            className={cn(
              "size-3.5 transition-transform duration-(--duration-base)",
              expanded && "rotate-90",
            )}
          />
        </button>
      </div>

      {/*
        子菜单高度由弹簧带动，见 SidebarReveal。内容常驻装载，收起时仅以
        height: 0 隐藏，因此展开前即可量到高度，不会闪一帧。

        pt-0.5 而不是 mt-0.5：外边距会被算在折叠容器高度之外，而高度过渡量的是
        内容自身高度。改为内边距后，量到的就是新高度本身。
      */}
      <SidebarReveal
        open={expanded}
        contentClassName="pt-0.5 ml-3 space-y-0.5 border-l border-border/60 pl-2"
      >
        {[first, ...rest].map((child) => (
          <NavLinkItem
            key={child.href}
            link={child}
            active={child.href === activeHref}
            collapsed={false}
            nested
            notices={notices}
          />
        ))}
      </SidebarReveal>
    </div>
  );
}

/**
 * The group's own icon, except when the group is collapsed and the user is
 * inside one of its children — then the child's icon is shown instead, so the
 * single visible glyph points at where they actually are.
 */
function NavGroupIcon({
  group,
  pathname,
}: {
  group: NavGroup;
  pathname: string;
}) {
  const active = group.children.find((child) => isLinkActive(pathname, child));
  const Icon = NAV_ICONS[active?.icon ?? group.icon];

  return <Icon className="size-4 shrink-0" />;
}
