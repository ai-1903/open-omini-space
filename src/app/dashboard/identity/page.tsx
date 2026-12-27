import { ArrowRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { MobileHierarchyMenu } from "@/components/dashboard/mobile-hierarchy-menu";
import { IDENTITY_ICONS } from "@/components/dashboard/nav-icons";
import { IdentityOverviewPanel } from "@/components/dashboard/identity-overview";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { getIdentityOverview } from "@/lib/identity/console/overview";
import { IDENTITY_NAV } from "@/lib/identity-console";

/**
 * 统一身份中心的仪表盘。
 *
 * ── 它为什么不属于任何一个分组 ──────────────────────────────────────────
 * 别的页面回答「这一项怎么配」，这一页回答「现在到底是什么状态」—— 关着、自己是
 * 主站、还是委托给了远端。那是**进这一层之前就该看见的东西**，所以它是一个独立的
 * 入口，摆在分组之上（与设置导航里「返回 / 仪表盘」的处理一致）。
 *
 * ── 它为什么分两块 ──────────────────────────────────────────────────────
 * 上半是**现在**（模式、数字、异常），下半是**去哪儿改**（四个分组的入口）。
 * 两者不混：把「去配置」的卡片插进数字中间，会让这一页读起来像一张导航页，
 * 而它首要回答的是状态。诊断与修复的路径是第二件事。
 *
 * 骨架页（`identity-placeholder`）在这一页上**已经撤掉** —— 它当初的用处是
 * 「把第二步要做的事写在页面上」，现在那些事都做了。
 */

export const metadata: Metadata = { title: IDENTITY_NAME };

export default async function IdentityDashboardPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const overview = await getIdentityOverview();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-10">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{IDENTITY_NAME}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          站点身份服务的总览。
        </p>
      </header>

      <IdentityOverviewPanel overview={overview} />

      <nav className="space-y-3">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          去配置
        </h2>

        {/* 窄屏用层级菜单，桌面端保持分组宫格；两处指向同一批地址。 */}
        <div className="lg:hidden">
          <MobileHierarchyMenu
            ariaLabel={`${IDENTITY_NAME}分类`}
            iconSet="identity"
            groups={IDENTITY_NAV.map((group) => ({
              id: group.id,
              href: group.href,
              label: group.label,
              description: group.description,
              icon: group.icon,
              sections: group.sections.map((section) => ({
                href: section.href,
                label: section.label,
              })),
            }))}
          />
        </div>

        <ul className="hidden gap-3 lg:grid lg:grid-cols-2">
          {IDENTITY_NAV.map((group) => {
            const Icon = IDENTITY_ICONS[group.icon];

            return (
              <li key={group.id}>
                <Link
                  href={group.href}
                  className="bg-card group flex h-full items-start gap-3 rounded-xl border border-border/70 p-4 transition-colors hover:bg-muted/40"
                >
                  <span
                    aria-hidden
                    className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground"
                  >
                    <Icon className="size-4" />
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">
                      {group.label}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {group.sections.length} 个模块
                    </span>
                  </span>

                  <ArrowRightIcon
                    aria-hidden
                    className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
