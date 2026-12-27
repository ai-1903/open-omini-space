"use client";

import Link from "next/link";
import { useLinkStatus } from "next/link";
import type { ComponentProps, ReactNode } from "react";

/**
 * 随笔列表与专题页的分页胶囊链接。
 *
 * 软导航期间在链接内部切换成「正在加载…」，避免点击后页面毫无反馈；
 * 未 pending 时显示传入的文案（下一页 / 返回首页 / 返回专题首页）。
 */
export function EssayPaginationLink({
  href,
  children,
}: {
  href: ComponentProps<typeof Link>["href"];
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="inline-flex items-center justify-center rounded-full border border-border px-5 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <PendingLabel>{children}</PendingLabel>
    </Link>
  );
}

function PendingLabel({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();
  return <>{pending ? "正在加载…" : children}</>;
}
