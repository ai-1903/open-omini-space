import { ArrowRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { MobileHierarchyMenu } from "@/components/dashboard/mobile-hierarchy-menu";
import { SETTINGS_ICONS } from "@/components/dashboard/nav-icons";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { GROUPS, sectionsForGroup } from "@/lib/settings/registry";

/**
 * 设置的落地页。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它不再是 `redirect`
 * ══════════════════════════════════════════════════════════════════════════
 * 从前这一页把 `/dashboard/settings` 重定向到注册表里的**第一个分组**。后果是：
 * 侧边栏点「设置」的落点由 `GROUPS` 的**排列顺序**决定 —— 在注册表里调整分组次序，
 * 会顺手改掉一个用户可见的行为，而这件事在改动现场完全看不出来。
 *
 * 站主要的是「进设置先落一个设置自己的落地页，而不是直接进『通用』」，所以它现在是
 * 一页真实的目的地：每个分组一张卡片。
 *
 * ── 与分组页不重复 ──────────────────────────────────────────────────────
 * 这一页回答「设置里有哪些组」，`[group]/page.tsx` 回答「这一组里有哪些模块」，
 * 两者各答一个问题，都不是另一方的目录。
 *
 * 形状与 `/dashboard/identity` 的仪表盘一致 —— 进一层之前，先看见这一层是什么。
 */

export const metadata: Metadata = { title: "设置" };

export default async function SettingsIndex() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          站点与后台的各项配置，按用途分成 {GROUPS.length} 组。
        </p>
      </header>

      {/*
        窄屏用层级菜单：组一行、展开是组内的节；桌面端仍是 12 组宫格。
        两条路径指向同一批地址，桌面端不出现菜单，窄屏不出现宫格。
      */}
      <div className="lg:hidden">
        <MobileHierarchyMenu
          ariaLabel="设置分类"
          iconSet="settings"
          groups={GROUPS.map((group) => ({
            id: group.id,
            href: `/dashboard/settings/${group.id}`,
            label: group.label,
            description: group.description,
            icon: group.icon,
            sections: sectionsForGroup(group.id).map((section) => ({
              href: `/dashboard/settings/${group.id}/${section.id}`,
              label: section.label,
            })),
          }))}
        />
      </div>

      <ul className="hidden gap-3 lg:grid lg:grid-cols-2">
        {GROUPS.map((group) => {
          const Icon = SETTINGS_ICONS[group.icon];

          return (
            <li key={group.id}>
              {/*
                网格项即 Card Stack：背景与卡片同档，不再靠线条描边从页面底色上区分。
                hover 只做一档极浅的填充变化，不改变所在层级。
              */}
              <Link
                href={`/dashboard/settings/${group.id}`}
                className="group flex h-full items-start gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/20 hover:bg-muted/35"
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
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {group.description}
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
    </div>
  );
}
