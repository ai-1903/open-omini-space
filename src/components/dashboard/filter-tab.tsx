import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * 列表上方那一排筛选按钮。
 *
 * ── 为什么是链接而不是按钮 ──────────────────────────────────────────────
 * 与分页同一条理由（见 `identity-pager.tsx`）：筛选结果是一个**地址**
 * （`?kind=negative`）。做成按钮的话，它就不能被收藏、被中键新开、被浏览器后退回来。
 * `aria-current` 也才有意义 —— 它说的是「这个地址就是你现在所在的这一处」，
 * 而一个由本地状态决定高亮的按钮没有这句话可说。
 *
 * 📌 **两处共用**：身份中心的审计日志（按事件类型筛）与「设置 - 隐私与安全性」的
 * 系统日志（按性质筛）。各写一份的话，两页的高亮与悬停迟早会长得不一样。
 */
export function FilterTab({
  href,
  active,
  label,
}: {
  href: string;
  active: boolean;
  label: string;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-md px-2.5 py-1 text-sm transition-colors",
        active
          ? "bg-muted font-medium text-foreground"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      {label}
    </Link>
  );
}
