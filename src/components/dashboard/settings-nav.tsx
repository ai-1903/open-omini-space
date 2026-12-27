"use client";

import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { NavNoticeBadge } from "@/components/dashboard/nav-notice-badge";
import { SETTINGS_ICONS } from "@/components/dashboard/nav-icons";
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
import {
  dashboardNoticeForTarget,
  type DashboardNotice,
} from "@/lib/dashboard-notice-match";
import {
  GROUPS,
  sectionsForGroup,
  type SettingGroupId,
} from "@/lib/settings/registry";
import { cn } from "@/lib/utils";

/**
 * The sidebar while the reader is inside settings.
 *
 * Settings deliberately do not nest under the main navigation as an expandable
 * first-level item. Each category is a landing page of its own,
 * so expanding them inline would bury the rest of the dashboard under a list
 * that only means anything once you are already in settings. The whole sidebar
 * swaps instead: a back control at the top, then the category list.
 *
 * Second level is a list of real routes, one page per module. An earlier version
 * made them in-page anchors under a single long page with a scroll-spy, which
 * read badly: the highlight moved on its own as you scrolled, and a module's
 * settings were somewhere in the middle of an unrelated wall of fields. Each
 * module is now its own page, linked the same way as everything else.
 *
 * The category's own page is an overview — icon, title, and a link per module —
 * so `/dashboard/settings/appearance` is a real destination rather than a
 * redirect to whichever module happens to be first.
 */

type SettingsLocation = {
  group: SettingGroupId | null;
  section: string | null;
};

function parseSettingsPath(pathname: string): SettingsLocation {
  const prefix = "/dashboard/settings/";
  if (!pathname.startsWith(prefix)) return { group: null, section: null };

  const [groupSegment, sectionSegment] = pathname.slice(prefix.length).split("/");
  const group = GROUPS.find((candidate) => candidate.id === groupSegment);

  return { group: group?.id ?? null, section: sectionSegment ?? null };
}

export function SettingsNav({
  variant = "sidebar",
  onBack,
  notices = {},
}: {
  variant?: "sidebar" | "bar";
  /**
   * 退回后台主菜单。
   *
   * **由外壳驱动，不是一次导航** —— 站主定的是「返回只换侧边栏，右侧主空间不重载」，
   * 所以这里拿到的是一个回调，而不是一个地址。
   */
  onBack: () => void;
  /**
   * 待办提醒标记。由服务端读好递下来。
   *
   * 组与节都按各自的地址去标记里查一次：组的地址是 /dashboard/settings/<组>，
   * 节的地址是 /dashboard/settings/<组>/<节>。命中就在该行右侧画红点与数字。
   */
  notices?: Readonly<Record<string, DashboardNotice>>;
}) {
  const pathname = usePathname();
  const collapsed = useSidebarCollapsed();

  const { group: openGroupId } = parseSettingsPath(pathname);
  const sections = openGroupId ? sectionsForGroup(openGroupId) : [];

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
        <nav className="space-y-2" aria-label="设置导航">
          <div className="flex gap-1 overflow-x-auto">
            {back}
            {GROUPS.map((group) => (
              <GroupLink
                key={group.id}
                id={group.id}
                label={group.label}
                icon={group.icon}
                active={group.id === openGroupId}
                collapsed={false}
                notice={dashboardNoticeForTarget(
                  notices,
                  `/dashboard/settings/${group.id}`,
                )}
              />
            ))}
          </div>

          {/* The open category's modules, as a second row. Without these they
              would be unreachable on a phone. */}
          {openGroupId && sections.length > 0 ? (
            <SidebarReveal
              open
              spanHint={sections.length * 30}
              contentClassName="flex gap-1 overflow-x-auto pb-0.5"
            >
              {sections.map((section) => (
                <SectionLink
                  key={section.id}
                  group={openGroupId}
                  id={section.id}
                  label={section.label}
                  active={
                    pathname === `/dashboard/settings/${openGroupId}/${section.id}`
                  }
                  compact
                  notice={dashboardNoticeForTarget(
                    notices,
                    `/dashboard/settings/${openGroupId}/${section.id}`,
                  )}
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
        aria-label="设置导航"
      >
        {back}

        <div className="my-1 border-t border-border/60" />

        {GROUPS.map((group) => (
          <div key={group.id}>
            <GroupLink
              id={group.id}
              label={group.label}
              icon={group.icon}
              active={group.id === openGroupId}
              collapsed={collapsed}
              notice={dashboardNoticeForTarget(
                notices,
                `/dashboard/settings/${group.id}`,
              )}
            />

            {/*
              只有当前分组展示模块列表；其余分组是普通目的地，展开控件等于为同一
              操作提供第二入口。

              模块列表接入 SidebarReveal：切换分组时一处收起、一处展开，两组高度由
              弹簧带动，后续分组平滑让位。内容只在当前分组渲染，spanHint 按条目数
              给出展开前的幅度档位。
            */}
            <SidebarReveal
              open={group.id === openGroupId && !collapsed && sections.length > 0}
              spanHint={group.id === openGroupId ? sections.length * 30 : 0}
              contentClassName="pt-0.5 ml-3 space-y-0.5 border-l border-border/60 pl-2"
            >
              {group.id === openGroupId
                ? sections.map((section) => (
                    <SectionLink
                      key={section.id}
                      group={group.id}
                      id={section.id}
                      label={section.label}
                      active={
                        pathname ===
                        `/dashboard/settings/${group.id}/${section.id}`
                      }
                      notice={dashboardNoticeForTarget(
                        notices,
                        `/dashboard/settings/${group.id}/${section.id}`,
                      )}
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
 * 想真的走到概览页，顶栏那个站点名仍然是指向 `/dashboard` 的链接。两件事分开之后
 * 各自名实相符：一个换的是侧边栏，一个换的是主空间。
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

function GroupLink({
  id,
  label,
  icon,
  active,
  collapsed,
  notice,
}: {
  id: SettingGroupId;
  label: string;
  icon: keyof typeof SETTINGS_ICONS;
  active: boolean;
  collapsed: boolean;
  notice: DashboardNotice | null;
}) {
  const Icon = SETTINGS_ICONS[icon];

  const link = (
    <Link
      href={`/dashboard/settings/${id}`}
      // Exact, not prefix: the group routes are siblings, and a prefix match would
      // also light up `/dashboard/settings` itself, before the index redirects.
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex items-center gap-2.5 rounded-lg text-sm transition-colors",
        collapsed ? "justify-center p-2.5" : "px-3 py-2",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className={collapsed ? "sr-only" : "truncate"}>{label}</span>
      {/* 有提醒时在右侧画红点与数字；收起时只画点。 */}
      {notice === null ? null : collapsed ? (
        <NavNoticeBadge notice={notice} dotOnly className="absolute right-1 top-1" />
      ) : (
        <NavNoticeBadge notice={notice} className="ml-auto" />
      )}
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

/** One settings module: a route, exactly like every other link in the shell. */
function SectionLink({
  group,
  id,
  label,
  active,
  compact = false,
  notice,
}: {
  group: SettingGroupId;
  id: string;
  label: string;
  active: boolean;
  compact?: boolean;
  notice: DashboardNotice | null;
}) {
  return (
    <Link
      href={`/dashboard/settings/${group}/${id}`}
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
      {/* 有提醒时在右侧画红点与数字。 */}
      {notice === null ? null : <NavNoticeBadge notice={notice} className="ml-auto" />}
    </Link>
  );
}
