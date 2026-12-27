"use client";

import { usePathname } from "next/navigation";
import * as React from "react";

import { NAV_ICONS } from "@/components/dashboard/nav-icons";
import {
  MobilePage,
  type MobilePageTab,
} from "@/components/dashboard/mobile-page";
import {
  navLeaves,
  pickActiveHref,
  type NavGroup,
  type NavNode,
} from "@/lib/nav";

/**
 * 主侧边栏范围的移动页头。
 *
 * 将主侧边栏层级翻译为 `MobilePage` 的 props：返回宫格、当前功能名，以及
 * 文章/随笔/用户/文件四组内的全宽分段切换。设置与统一身份中心不在此处渲染，
 * 由对应 layout 直接用 `MobilePage` 传入上一级与列表地址。
 */

const GROUP_PREFIXES: Record<string, readonly string[]> = {
  articles: ["/dashboard/articles", "/dashboard/editor"],
  essays: ["/dashboard/essays"],
  users: ["/dashboard/users"],
  files: ["/dashboard/photos", "/dashboard/files"],
};

function groupForPathname(
  nav: readonly NavNode[],
  pathname: string,
): NavGroup | null {
  for (const [id, prefixes] of Object.entries(GROUP_PREFIXES)) {
    if (
      !prefixes.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
      )
    ) {
      continue;
    }

    const node = nav.find(
      (item): item is NavGroup => item.kind === "group" && item.id === id,
    );
    if (node !== undefined) return node;
  }

  return null;
}

export function MobilePageChrome({ nav }: { nav: readonly NavNode[] }) {
  const pathname = usePathname();

  if (pathname === "/dashboard") return null;
  if (
    pathname.startsWith("/dashboard/settings") ||
    pathname.startsWith("/dashboard/identity")
  ) {
    return null;
  }

  const group = groupForPathname(nav, pathname);

  if (group !== null) {
    const tabs: MobilePageTab[] = group.children.map((child) => {
      const Icon = NAV_ICONS[child.icon];
      return {
        href: child.href,
        label: child.label,
        icon: <Icon className="size-4" aria-hidden />,
      };
    });

    return (
      <MobilePage
        title={group.label}
        back={{ href: "/dashboard", label: "后台" }}
        tabs={tabs}
      />
    );
  }

  const leaf = navLeaves(nav).find(
    (item) => item.href === pickActiveHref(pathname, navLeaves(nav)),
  );

  return (
    <MobilePage
      title={leaf?.label ?? "后台"}
      back={{ href: "/dashboard", label: "后台" }}
    />
  );
}
