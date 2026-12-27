"use client";

import type { DashboardNotice } from "@/lib/dashboard-notice-match";
import { cn } from "@/lib/utils";

/**
 * 侧边栏上的待办提醒。
 *
 * 展开态只画数字，红点已去掉（站主 2026-10-13 改的）。此前红点与数字一起画，原意是
 * 「红点吸引注意、数字说明有多少件事」。改动的理由：数字本身已经表达了「有几件事」，
 * 红点是重复信息，两个红块并排也挤。
 *
 * 收起态（`dotOnly`）保留红点：窄侧边栏放不下数字，去掉红点等于不留标记。
 * 含义由无障碍文本与 title 补足。
 *
 * 两种形态里的可见部分都是装饰（`aria-hidden`），给读屏读的是末尾的 sr-only 文本，
 * 内容为标记的 summary 与数量 —— 屏幕阅读器读到导航项时会把
 * 「有可用的软件更新，1 项」一并读出来，而不是只读到一个数字。
 * 改样式时该句必须留着。
 */
export function NavNoticeBadge({
  notice,
  dotOnly = false,
  className,
}: {
  notice: DashboardNotice;
  /** 只画红点，不带数字。用于收起后的窄侧边栏。 */
  dotOnly?: boolean;
  className?: string;
}) {
  const label = `${notice.summary}，${notice.count} 项`;

  if (dotOnly) {
    return (
      <span className={cn("relative flex size-2", className)}>
        <span
          aria-hidden
          className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-60 motion-reduce:animate-none"
        />
        <span
          aria-hidden
          className="relative inline-flex size-2 rounded-full bg-red-500"
        />
        <span className="sr-only">{label}</span>
      </span>
    );
  }

  return (
    <span
      className={cn("inline-flex shrink-0 items-center gap-1", className)}
      title={notice.summary}
    >
      <span
        aria-hidden
        className="rounded-full bg-red-500 px-1.5 text-[10px] font-medium leading-4 text-white tabular-nums"
      >
        {notice.count > 99 ? "99+" : notice.count}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
