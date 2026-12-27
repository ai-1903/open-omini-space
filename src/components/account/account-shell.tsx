"use client";

import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * 用户中心的外壳：**桌面左侧常驻列表，移动端「列表页 → 子页」**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两种形态是**同一份 children**，不是两份页面
 * ══════════════════════════════════════════════════════════════════════════
 * 站主要的是「类似 app 的列表页 → 列表项子页」。做法**不是**给移动端另写一套路由，
 * 而是：侧边栏在窄屏藏起来（`hidden lg:block`），子页在窄屏多一条返回。
 * 于是同一份 URL 在两种屏上各自成立，而**「当前在哪一页」永远只由地址决定**。
 *
 * ── 移动端的「列表页」由谁渲染 ──────────────────────────────────────────
 * **由根页面自己渲染**（`id/[uid]/page.tsx` 里那个 `lg:hidden` 的 `AccountNav`），
 * 不在这里。理由是根页面在列表上面还要放一张档案卡 —— 列表与档案卡在移动端是
 * **同一屏里的上下两块**，把它们拆到两个组件里会让那一屏的排版变得没法读。
 *
 * 所以这里只做一件事：**窄屏、且不在根地址时，加一条返回**。
 *
 * ⚠️ 判据是「地址是不是正好等于根」，不是「有没有 children」—— 后者在根页面上也为真。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这里**没有侧边栏**了（站主 2026-09-19 定）
 * ══════════════════════════════════════════════════════════════════════════
 * 原来左边那一栏装的是用户中心的导航，而这一族页面是**公开主页**：
 * 任何人打开 `/account/id/<uid>` 看到的都是「这个人是谁」。把「个人信息」
 * 「登录与安全性」这类配置项摆在别人主页的左边，读的人会以为那一栏管的是
 * **他正在看的这个人** —— 而它管的是站长自己。
 *
 * 本人的那一份也一样不再有：站主要的是**自己的主页与别人看自己的主页完全一致**，
 * 只多一个通往用户中心的入口（那个入口在页头右侧，不在侧栏）。
 */
export function AccountShell({
  basePath,
  children,
}: {
  /** 这是哪个用户的公开主页根地址：`/account/id/<uid>`。 */
  basePath: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const onRoot = pathname === basePath;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8">
      <div className="min-w-0">
        {/*
          窄屏的返回。它在根页面**不显示** —— 根就是列表页，没有「上一级」。

          ⚠️ `lg:hidden`：桌面那一栏一直看得见，再给一条返回只是噪音。
        */}
        {onRoot ? null : (
          <Link
            href={basePath}
            className="mb-5 inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground lg:hidden"
          >
            <ArrowLeftIcon aria-hidden className="size-3.5" />
            用户中心
          </Link>
        )}

        {children}
      </div>
    </div>
  );
}
