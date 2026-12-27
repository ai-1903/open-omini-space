"use client";

import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { IDENTITY_ICONS } from "@/components/dashboard/nav-icons";
import {
  SIDEBAR_SCROLL_CLASS,
  SIDEBAR_SCROLL_MAX_HEIGHT,
  SidebarReveal,
} from "@/components/dashboard/sidebar-nav";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSidebarCollapsed } from "@/hooks/use-sidebar-collapsed";
import { IDENTITY_NAME } from "@/lib/brand";
import {
  activeIdentityGroup,
  IDENTITY_HOME,
  IDENTITY_NAV,
  type IdentityIconName,
} from "@/lib/identity-console";
import { cn } from "@/lib/utils";

/**
 * 统一身份中心的侧边栏 —— 与设置系统同构，进到 `/dashboard/identity` 就把整条
 * 侧边栏换掉，而不是在主菜单里折叠展开。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是「整条替换」而不是「展开二级菜单」
 * ══════════════════════════════════════════════════════════════════════════
 * 这一层有四个分组、十四个模块，还有一页仪表盘。把它们塞进主侧边栏的折叠项里，
 * 会让「后台有哪些功能」这张地图被一个只有进来之后才有意义的长列表盖住 ——
 * 而且进来之后，你还得先找到自己刚才展开的那一项。
 *
 * 换成整条替换：顶部一个「返回」，往下是这一层的全部去处。**模式由 URL 派生**，
 * 不存任何本地状态 —— 所以「返回」只是指向 `/dashboard` 的一个普通链接，离开
 * 这个前缀就自动恢复成主菜单。
 *
 * ── 与设置导航的一处结构差异 ────────────────────────────────────────────
 * 这里的分组标题**是链接**，指向该分组的概览页（`/dashboard/identity/security`
 * 这样）。分组必须是真实目的地，否则「当前在哪一组」就没有判据 —— 侧边栏要么
 * 收不起别的组，要么收起了却再也打不开。详见 `lib/identity-console.ts`。
 */

export function IdentityNav({
  variant = "sidebar",
  onBack,
}: {
  variant?: "sidebar" | "bar";
  /**
   * 退回后台主菜单。
   *
   * **由外壳驱动，不是一次导航** —— 站主定的是「返回只换侧边栏，右侧主空间不重载」，
   * 所以这里拿到的是一个回调，而不是一个地址。
   */
  onBack: () => void;
}) {
  const pathname = usePathname();
  const collapsed = useSidebarCollapsed();

  const openGroupId = activeIdentityGroup(pathname);
  const openGroup = IDENTITY_NAV.find((group) => group.id === openGroupId);
  const sections = openGroup?.sections ?? [];

  const back = (
    <BackToDashboard
      collapsed={collapsed && variant === "sidebar"}
      onBack={onBack}
    />
  );

  /* ------------------------------- narrow bar ------------------------------ */
  if (variant === "bar") {
    return (
      <TooltipProvider>
        <nav className="space-y-2" aria-label={`${IDENTITY_NAME}导航`}>
          <div className="flex gap-1 overflow-x-auto">
            {back}
            <HomeLink active={pathname === IDENTITY_HOME.href} />
            {IDENTITY_NAV.map((group) => (
              <GroupLink
                key={group.id}
                href={group.href}
                label={group.label}
                icon={group.icon}
                active={group.id === openGroupId}
                collapsed={false}
              />
            ))}
          </div>

          {/* 当前分组的模块，另起一行。窄屏需要该行才能到达这些模块。 */}
          {sections.length > 0 ? (
            <SidebarReveal
              open
              spanHint={sections.length * 30}
              contentClassName="flex gap-1 overflow-x-auto pb-0.5"
            >
              {sections.map((section) => (
                <SectionLink
                  key={section.href}
                  href={section.href}
                  label={section.label}
                  active={pathname === section.href}
                  compact
                />
              ))}
            </SidebarReveal>
          ) : null}
        </nav>
      </TooltipProvider>
    );
  }

  /* -------------------------------- sidebar -------------------------------- */
  return (
    <TooltipProvider>
      <nav
        className={cn(
          "flex flex-col gap-1",
          SIDEBAR_SCROLL_CLASS,
          SIDEBAR_SCROLL_MAX_HEIGHT,
        )}
        aria-label={`${IDENTITY_NAME}导航`}
      >
        {back}

        <div className="my-1 border-t border-border/60" />

        <HomeLink
          active={pathname === IDENTITY_HOME.href}
          collapsed={collapsed}
        />

        {IDENTITY_NAV.map((group) => (
          <div key={group.id}>
            <GroupLink
              href={group.href}
              label={group.label}
              icon={group.icon}
              active={group.id === openGroupId}
              collapsed={collapsed}
            />

            {/*
              只展开当前分组；其余分组是普通目的地，展开控件等于为同一操作提供
              第二入口。

              模块列表接入 SidebarReveal：换组时一处收起、一处展开，高度由弹簧
              带动，后续分组平滑让位。
            */}
            <SidebarReveal
              open={group.id === openGroupId && !collapsed && sections.length > 0}
              spanHint={group.id === openGroupId ? sections.length * 30 : 0}
              contentClassName="pt-0.5 ml-3 space-y-0.5 border-l border-border/60 pl-2"
            >
              {group.id === openGroupId
                ? sections.map((section) => (
                    <SectionLink
                      key={section.href}
                      href={section.href}
                      label={section.label}
                      active={pathname === section.href}
                    />
                  ))
                : null}
            </SidebarReveal>
          </div>
        ))}
      </nav>
    </TooltipProvider>
  );
}

/* -------------------------------------------------------------------------- */
/* Pieces                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * 退回后台主菜单。
 *
 * ── 为什么是 button 而不是 Link ─────────────────────────────────────────
 * 站主定的是「点返回只退侧边栏，右侧主空间不重载」。一个指向 `/dashboard` 的链接做
 * 不到这件事 —— 它是一次真实导航，主空间必然跟着换。所以这里换成回调：外壳把侧边栏
 * 的层级退回主菜单，**地址不动**，因此右边那半页一行都不会重载。
 *
 * 想真的走到概览页，顶栏那个站点名仍然是指向 `/dashboard` 的链接。
 */
function BackToDashboard({
  collapsed,
  onBack,
}: {
  collapsed: boolean;
  onBack: () => void;
}) {
  const button = (
    <button
      type="button"
      onClick={onBack}
      className={cn(
        "flex items-center gap-2 rounded-lg text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground",
        collapsed ? "justify-center p-2.5" : "px-3 py-2",
      )}
    >
      <ArrowLeftIcon className="size-4 shrink-0" />
      <span className={collapsed ? "sr-only" : ""}>返回</span>
    </button>
  );

  if (!collapsed) return button;

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="right">返回</TooltipContent>
    </Tooltip>
  );
}

/**
 * 仪表盘。
 *
 * 判据是**精确**匹配而不是前缀：`/dashboard/identity` 是这一层里每一个地址的
 * 前缀，用 prefix 会让它在任何子页上都亮着 —— 一个永远亮着的「当前位置」等于
 * 没有当前位置。
 */
function HomeLink({
  active,
  collapsed = false,
}: {
  active: boolean;
  collapsed?: boolean;
}) {
  const link = (
    <Link
      href={IDENTITY_HOME.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex shrink-0 items-center gap-2.5 rounded-lg text-sm transition-colors",
        collapsed ? "justify-center p-2.5" : "px-3 py-2",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      <IDENTITY_ICONS.dashboard className="size-4 shrink-0" />
      <span className={collapsed ? "sr-only" : "truncate"}>
        {IDENTITY_HOME.label}
      </span>
    </Link>
  );

  return collapsed ? (
    <Tooltip>
      <TooltipTrigger render={link} />
      <TooltipContent side="right">{IDENTITY_HOME.label}</TooltipContent>
    </Tooltip>
  ) : (
    link
  );
}

/** 一个分组 —— 指向它的概览页，一个真实存在的地址。 */
function GroupLink({
  href,
  label,
  icon,
  active,
  collapsed,
}: {
  href: string;
  label: string;
  icon: IdentityIconName;
  active: boolean;
  collapsed: boolean;
}) {
  const Icon = IDENTITY_ICONS[icon];

  const link = (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded-lg text-sm transition-colors",
        collapsed ? "justify-center p-2.5" : "px-3 py-2",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className={collapsed ? "sr-only" : "truncate"}>{label}</span>
    </Link>
  );

  return collapsed ? (
    <Tooltip>
      <TooltipTrigger render={link} />
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  ) : (
    link
  );
}

/** 一个模块：一条路由，与外壳里其它链接没有分别。 */
function SectionLink({
  href,
  label,
  active,
  compact = false,
}: {
  href: string;
  label: string;
  active: boolean;
  compact?: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-lg text-sm transition-colors",
        compact ? "shrink-0 px-2.5 py-1" : "px-3 py-1.5",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      <span className="truncate">{label}</span>
    </Link>
  );
}
