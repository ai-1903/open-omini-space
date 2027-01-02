"use client";

import * as React from "react";

import { usePathname } from "next/navigation";

import {
  IMMERSIVE_NAV_EVENT,
  type ImmersiveNavState,
} from "@/components/site/immersive-nav-controller";
import { MOBILE_NAV_EVENT } from "@/components/site-mobile-nav";
import { useScrollingDown } from "@/hooks/use-scrolling-down";
import type { NavBehavior } from "@/lib/settings/chrome";
import {
  NAV_INNER_CLASSES,
  NAV_SHELL_CLASSES,
  subNavPageForPath,
} from "@/lib/settings/nav-layout";
import { cn } from "@/lib/utils";

/**
 * 页头的两层壳：外层决定留在视口里的方式，内层决定版心与排布。
 *
 * 两层都由本组件渲染，`SiteHeader` 只交出中间的内容。两层的类名出自同一个判定结果：
 * 悬浮一档外层让位、底色与卡片落在内层，其余三档反过来。分成两个组件各算一遍，就会
 * 出现外层按一种行为让位、内层按另一种行为上色的组合。
 *
 * 拆成客户端组件的理由是 `auto-hide`：四种行为里只有该档需要脚本，因为要判断滚动
 * 方向。内容通过 `children` 从服务端传入，服务端组件可以穿过客户端组件，所以外壳
 * 不会把 `SiteHeader` 里的任何内容变成客户端代码。
 *
 * 为什么不把行为在布局里算好再传入：
 *
 * 文章页与随笔页要把一级菜单栏钉成静态，判据是当前页面有没有二级导航栏。该判断起初
 * 写在 `site-shell.tsx`，读的是 `proxy.ts` 塞进请求头的路径。该位置是错的，而且只在
 * 点击链接时错：Next 在客户端导航时复用布局上一次的渲染结果，布局读到的路径停在进入
 * 站点时的页面。整页加载测不出来，此时布局是全新渲染的。
 *
 * 症状离根因很远，记在此处供以后辨认：从列表页点进文章页，一级菜单栏仍然吸顶，于是
 * 盖住下方的二级导航栏；而布局同时把 `--subnav-h` 按列表页算成 `0px`，二级导航栏塌成
 * 两条边框。看起来像二级导航栏没有固定，实际是布局答的是上一页的题。
 *
 * `usePathname()` 位于浏览器一侧，客户端导航时必定更新，所以判定放在此处。
 *
 * `behavior`（后台设置）与 `subNavEnabled`（总闸）都从服务端传入。两者都是全局的，
 * 不随路径变化，被复用的布局不会答错。
 */
export function SiteNavBehavior({
  behavior,
  subNavEnabled,
  children,
}: {
  /** 后台的菜单栏布局一项。 */
  behavior: NavBehavior;
  /** 二级导航栏总闸。关着时一级菜单栏照后台设置走。 */
  subNavEnabled: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  /*
    有二级导航栏的页面上，一级菜单栏一律静态：位于最顶部，不固定，不随滚动出现或
    隐藏，无论后台的滚动行为设置成哪一种。一级菜单栏若也跟着吸顶，两条横栏就叠在
    一起，而读者分不出哪条是站点的、哪条是当前篇目的。
  */
  const hasSubNav = subNavEnabled && subNavPageForPath(pathname) !== null;
  const activeBehavior: NavBehavior = hasSubNav ? "static" : behavior;

  const [immersiveState, setImmersiveState] =
    React.useState<ImmersiveNavState>("off");
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);

  React.useEffect(() => {
    const syncMobileNav = () => {
      setMobileNavOpen(document.documentElement.dataset.mobileNavOpen === "true");
    };
    const onMobileNavEvent = (event: Event) => {
      setMobileNavOpen(Boolean((event as CustomEvent<boolean>).detail));
    };

    syncMobileNav();
    window.addEventListener(MOBILE_NAV_EVENT, onMobileNavEvent);
    return () => {
      window.removeEventListener(MOBILE_NAV_EVENT, onMobileNavEvent);
    };
  }, []);

  React.useEffect(() => {
    const syncFromDom = () => {
      const raw = document.documentElement.dataset.immersiveNav;
      if (raw === "top" || raw === "revealed") {
        setImmersiveState(raw);
      } else {
        setImmersiveState("off");
      }
    };

    const onEvent = (event: Event) => {
      const detail = (event as CustomEvent<ImmersiveNavState>).detail;
      if (detail === "top" || detail === "revealed" || detail === "off") {
        setImmersiveState(detail);
      }
    };

    syncFromDom();
    window.addEventListener(IMMERSIVE_NAV_EVENT, onEvent);
    return () => {
      window.removeEventListener(IMMERSIVE_NAV_EVENT, onEvent);
    };
  }, [pathname]);

  const isImmersiveTop = immersiveState === "top";
  const isImmersiveRevealed = immersiveState === "revealed";

  const scrollHidden = useScrollingDown(
    !mobileNavOpen &&
      !isImmersiveTop &&
      !isImmersiveRevealed &&
      activeBehavior === "auto-hide",
  );
  const hidden =
    !mobileNavOpen && !isImmersiveTop && !isImmersiveRevealed && scrollHidden;

  /*
    底色由 globals.css 的 [data-nav-surface] 一组规则给出，属性放在真正上色的元素上：
    悬浮档上色的是内层卡片，其余三档是外层。沉浸式首块透明态不上背景色，改用顶部由黑至透明渐变。
  */
  const floating = !isImmersiveTop && activeBehavior === "floating";

  // 移动端全屏菜单展开时，html/body 会锁滚动（overflow: hidden），导致 sticky 页头
  // 在 iOS Safari 等浏览器下失粘跳回文档顶部。改为 fixed 且压在菜单面板（z-105）之上，
  // 同时禁用 auto-hide，确保顶部导航与关闭按钮始终可见。
  const headerClassName = mobileNavOpen
    ? floating
      ? "fixed inset-x-0 top-[var(--activation-banner-h,0px)] z-[106] px-3 pt-3"
      : "fixed inset-x-0 top-[var(--activation-banner-h,0px)] z-[106] border-b border-border/60 bg-background text-foreground"
    : isImmersiveTop
      ? "absolute inset-x-0 top-0 z-40 border-b border-transparent bg-gradient-to-b from-black/55 via-black/25 to-transparent text-white transition-opacity duration-300"
      : isImmersiveRevealed
        ? cn(
            floating
              ? "fixed inset-x-0 top-0 z-40 px-4 pt-3 sm:px-6"
              : "fixed inset-x-0 top-0 z-40 border-b border-border/60",
            "animate-in fade-in-0 slide-in-from-top-3 duration-300",
          )
        : cn(NAV_SHELL_CLASSES[activeBehavior], hidden && "-translate-y-full");

  return (
    <header
      data-nav-mode={isImmersiveTop ? "immersive-top" : activeBehavior}
      data-nav-surface={mobileNavOpen || isImmersiveTop || floating ? undefined : ""}
      className={headerClassName}
    >
      <div
        data-nav-surface={floating ? "" : undefined}
        className={cn(
          // 版心与排布：所有行为共用。
          "mx-auto flex h-14 w-full max-w-5xl items-center gap-4 px-4 sm:gap-6 sm:px-6",
          // 悬浮时此处变成一张浮起来的卡片；其余三种与沉浸式首块态为空串。
          isImmersiveTop ? "" : NAV_INNER_CLASSES[activeBehavior],
        )}
      >
        {children}
      </div>
    </header>
  );
}
