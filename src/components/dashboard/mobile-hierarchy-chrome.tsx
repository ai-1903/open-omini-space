"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

import { MobilePage } from "@/components/dashboard/mobile-page";
import { IDENTITY_NAME } from "@/lib/brand";
import { IDENTITY_NAV } from "@/lib/identity-console";
import { GROUPS, sectionsForGroup } from "@/lib/settings/registry";

/**
 * 设置与统一身份中心的移动端页头，接到统一 `MobilePage` 上。
 *
 * 只在两个 layout 出现一次：当前层级、上一级与列表入口都由地址从导航树里推出来，
 * 不逐页重复写返回按钮，也不自建转场（转场由 `dashboard-shell` 统一负责）。
 */

type Scope = "settings" | "identity";

type Link = {
  href: string;
  label: string;
};

const ROOT: Record<Scope, string> = {
  settings: "/dashboard/settings",
  identity: "/dashboard/identity",
};

const ROOT_LABEL: Record<Scope, string> = {
  settings: "设置列表",
  identity: "身份中心",
};

/** 比分组/章节更深的已知页面，页头标题单独给。 */
const SETTINGS_ROUTE_TITLES: Record<string, string> = {
  "/dashboard/settings/general/updates/channel": "Beta 版更新",
};

function settingsTarget(href: string): Link | null {
  const segments = href.split("/").filter(Boolean);
  if (segments.length === 2) return { href, label: ROOT_LABEL.settings };

  const group = GROUPS.find((candidate) => candidate.id === segments[2]);
  if (!group) return null;

  if (segments.length === 3) return { href, label: group.label };

  const section = sectionsForGroup(group.id).find(
    (candidate) => candidate.id === segments[3],
  );

  return section ? { href, label: section.label } : null;
}

function identityTarget(href: string): Link | null {
  const segments = href.split("/").filter(Boolean);
  if (segments.length === 2) return { href, label: IDENTITY_NAME };

  const group = IDENTITY_NAV.find((candidate) => candidate.href === href);
  if (group) return { href, label: group.label };

  for (const candidate of IDENTITY_NAV) {
    const section = candidate.sections.find((item) => item.href === href);
    if (section) return { href, label: section.label };
  }

  return null;
}

/**
 * 向上找最近的已知层级。
 *
 * 有些页面（例如身份中心的授权预览）不在导航树里，父地址找不到对应页面；直接
 * 返回会落到 404，所以沿路径逐段上溯，找不到就回列表页。
 */
function nearestUp(scope: Scope, pathname: string): Link {
  const root = ROOT[scope];
  const segments = pathname.split("/").filter(Boolean);
  const resolve = scope === "settings" ? settingsTarget : identityTarget;

  for (let length = segments.length - 1; length >= 2; length -= 1) {
    const href = `/${segments.slice(0, length).join("/")}`;
    const target = resolve(href);
    if (target) return target;
  }

  return { href: root, label: ROOT_LABEL[scope] };
}

function currentTitle(scope: Scope, pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);

  if (scope === "settings" && SETTINGS_ROUTE_TITLES[pathname] !== undefined) {
    return SETTINGS_ROUTE_TITLES[pathname];
  }

  const resolve = scope === "settings" ? settingsTarget : identityTarget;
  const self = resolve(pathname);

  if (self) return self.label;
  const up = nearestUp(scope, pathname);
  return up.label || (segments.length === 2 ? ROOT_LABEL[scope] : "后台");
}

export function MobileHierarchyChrome({
  scope,
  children,
}: {
  scope: Scope;
  children: ReactNode;
}) {
  const pathname = (usePathname() ?? "").replace(/\/+$/, "");
  const root = ROOT[scope];

  if (pathname === root || !pathname.startsWith(`${root}/`)) {
    return <>{children}</>;
  }

  const back = nearestUp(scope, pathname);

  return (
    /*
      `data-mobile-chrome` 给全局样式一个精确落点：窄屏隐藏内容里第一个 h1，
      标题只由页头承担；桌面端该规则不生效，h1 保持原样。
    */
    <div data-mobile-chrome={scope}>
      <MobilePage
        title={currentTitle(scope, pathname)}
        back={{
          href: back.href,
          label: back.label,
          ariaLabel: `返回${back.label}`,
        }}
        list={
          back.href === root
            ? undefined
            : { href: root, label: ROOT_LABEL[scope] }
        }
      >
        {children}
      </MobilePage>
    </div>
  );
}
