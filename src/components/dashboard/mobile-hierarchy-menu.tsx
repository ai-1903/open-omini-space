"use client";

import { ArrowRightIcon, ChevronDownIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import {
  IDENTITY_ICONS,
  SETTINGS_ICONS,
  type NavIconComponent,
} from "@/components/dashboard/nav-icons";
import type { IdentityIconName } from "@/lib/identity-console";
import { EASE, motionDurationMs } from "@/lib/motion";
import type { SettingsIconName } from "@/lib/settings/registry";
import { cn } from "@/lib/utils";

/**
 * 移动端后台的分组宫格 + 组内层级菜单。
 *
 * 窄屏保留两列分组宫格（组卡片仍可直接进入分组概览），每张卡片底部多一个展开
 * 控制：展开后该卡片占满两列，列出组内的节，从节直达具体设置页。桌面端不渲染
 * 本组件，仍用原有宫格。
 *
 * 分组与展开是两个独立控件：点卡片主体是导航，点展开只改本页状态，不会误跳。
 */

export type MobileHierarchySection = {
  href: string;
  label: string;
};

export type MobileHierarchyGroup = {
  id: string;
  href: string;
  label: string;
  description: string;
  icon: SettingsIconName | IdentityIconName;
  sections: readonly MobileHierarchySection[];
};

const ENTER_S = motionDurationMs("--duration-slow", 300) / 1000;
const EXIT_S = motionDurationMs("--duration-base", 200) / 1000;
const SPRING = { type: "spring", stiffness: 380, damping: 34 } as const;

export function MobileHierarchyMenu({
  ariaLabel,
  iconSet,
  groups,
}: {
  ariaLabel: string;
  iconSet: "settings" | "identity";
  groups: readonly MobileHierarchyGroup[];
}) {
  const reduceMotion = useReducedMotion();
  const [openId, setOpenId] = React.useState<string | null>(null);

  const icons: Record<string, NavIconComponent> =
    iconSet === "settings" ? SETTINGS_ICONS : IDENTITY_ICONS;

  return (
    <ul className="grid grid-cols-2 gap-2" aria-label={ariaLabel}>
      {groups.map((group) => {
        const Icon = icons[group.icon];
        const open = openId === group.id;

        return (
          <li
            key={group.id}
            className={open ? "col-span-2" : undefined}
          >
            <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card">
              <Link
                href={group.href}
                className="flex flex-1 items-start gap-2.5 p-3 transition-colors hover:bg-muted/50"
              >
                <span
                  aria-hidden
                  className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-foreground"
                >
                  <Icon className="size-4" />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-tight">
                    {group.label}
                  </span>
                  <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">
                    {group.description}
                  </span>
                </span>
              </Link>

              <button
                type="button"
                aria-expanded={open}
                aria-controls={`hierarchy-${group.id}`}
                aria-label={`${open ? "收起" : "展开"}${group.label}的模块`}
                onClick={() => setOpenId(open ? null : group.id)}
                className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
              >
                查看模块
                <ChevronDownIcon
                  aria-hidden
                  className={cn(
                    "size-3.5 transition-transform",
                    open && "rotate-180",
                  )}
                />
              </button>

              <AnimatePresence initial={false}>
                {open ? (
                  <motion.div
                    key="sections"
                    id={`hierarchy-${group.id}`}
                    initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={
                      reduceMotion
                        ? { opacity: 0 }
                        : {
                            height: 0,
                            opacity: 0,
                            transition: { duration: EXIT_S, ease: EASE.exit },
                          }
                    }
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : { ...SPRING, opacity: { duration: ENTER_S } }
                    }
                    className="overflow-hidden"
                  >
                    <ul className="space-y-0.5 border-t border-border/60 p-1.5">
                      {group.sections.map((section) => (
                        <li key={section.href}>
                          <Link
                            href={section.href}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                          >
                            <span className="min-w-0 flex-1">
                              {section.label}
                            </span>
                            <ArrowRightIcon
                              aria-hidden
                              className="size-3 shrink-0"
                            />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
