"use client";

import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { ACCOUNT_NAV, accountNavHref, activeAccountItem } from "@/lib/account-nav";
import { cn } from "@/lib/utils";

/**
 * 用户中心的侧边列表。**桌面与移动端共用一个组件，两种形态。**
 *
 * ── 两个 variant 不是「两套 UI」，是同一条数据的两种排版 ────────────────
 *
 * | variant | 长什么样 | 用在哪 |
 * |---|---|---|
 * | `sidebar` | 窄栏里的一条条链接，当前项高亮 | 桌面（`lg` 以上）的左侧 |
 * | `list` | 整行的卡片：标题 + 一行说明 + 右箭头 | 移动端的列表页 —— 站主要的「类似 app 的列表页」 |
 *
 * ⚠️ **两者的「当前是哪一项」必须是同一个判据**，所以它来自
 * `activeAccountItem()` 一处，不在这里各写一遍 `startsWith` ——
 * 两边写法一旦不同，症状是「桌面高亮对了、移动端高亮错了」，
 * 而那种错没人会当成 bug 报上来。
 *
 * ── 它是客户端组件，只因为 `usePathname` ────────────────────────────────
 * 除此之外没有任何状态。
 */
export function AccountNav({
  variant,
}: {
  variant: "sidebar" | "list";
}) {
  const pathname = usePathname();
  const active = activeAccountItem(pathname);

  if (variant === "list") {
    return (
      <ul className="space-y-2">
        {ACCOUNT_NAV.map((item) => {
          const isActive = active === item.segment;

          return (
            <li key={item.segment}>
              <Link
                href={accountNavHref(item.segment)}
                className={cn(
                  "flex items-center gap-3 rounded-xl border p-4 transition-colors",
                  isActive
                    ? "border-primary bg-primary/5"
                    : "border-border/70 hover:bg-muted/40",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block text-sm font-medium",
                      item.danger ? "text-destructive" : undefined,
                    )}
                  >
                    {item.label}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {item.description}
                  </span>
                </span>

                <ChevronRightIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <ul className="space-y-1">
      {ACCOUNT_NAV.map((item) => {
        const isActive = active === item.segment;

        return (
          <li key={item.segment}>
            <Link
              href={accountNavHref(item.segment)}
              title={item.description}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "block rounded-lg px-3 py-2 text-sm transition-colors",
                isActive
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                item.danger && !isActive ? "text-destructive" : undefined,
              )}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
