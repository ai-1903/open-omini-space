"use client";

import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";

import { APP_ICONS } from "@/components/dashboard/nav-icons";
import {
  SIDEBAR_MOTION,
  SIDEBAR_SCROLL_CLASS,
} from "@/components/dashboard/sidebar-nav";
import { appActiveHref, type AppNavLink, type AppShell } from "@/lib/app-shell";
import { EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";

/*
 * App 导航是否由一次导航进入。
 *
 * App 导航不再替换主侧边栏（见 app-frame.tsx），改为主空间中的嵌套列，仅在某片
 * App 地址空间首次出现时渲染。该上下文由外壳提供：首屏直接落在 App 页面时为
 * false，从其它位置导航进入时为 true。首屏不播放多余动画，导航进入时播放一次
 * 轻微横向淡入。
 */
export const AppNavEnterContext = React.createContext(false);

/**
 * 一个 App 自己的导航。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一份组件服务**全部** App —— 它不认识其中任何一个
 * ══════════════════════════════════════════════════════════════════════════
 * 它拿到的是一个 `AppShell`，渲染的是那份声明里的 `nav`。组件内部**没有任何
 * 按 id 的分支**，也不 import 任何一个 App 的业务模块 —— 这是「接耦合」在这件
 * 事上的判据：将来某个 App 内部重构（改名、换地址、增删条目），改的是它自己的
 * 声明，这个文件一行都不动。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ App 的导航**渲染在 App 自己的区域里**，不占后台的主侧边栏
 * ══════════════════════════════════════════════════════════════════════════
 * 它一度是「整条替换掉主侧边栏」的做法（与设置系统、身份中心同款）。对**基础功能**
 * 那是对的：设置与身份中心各自是一片独立的去处，进去就该换一整套导航。
 *
 * 但 App 不是基础功能，它是**扩展**。把它的导航挂到主侧边栏上，每加一个 App 就往
 * 公共空间里再塞一整列，而站主想从 Linker 跳到文章列表时得先「返回」—— 那是
 * 在公共导航与 App 导航之间来回切，而这两件事本来就没有冲突。
 *
 * 📌 判据是**这块界面属于谁**：App 的工具栏属于 App，就该长在 App 里面。
 * 于是主侧边栏永远是那棵树，App 的这一份作为**嵌套的一列**出现在它的主空间里。
 *
 * ── 两种形态 ──────────────────────────────────────────────────────────────
 * `nested` —— 宽屏：主空间里的一列。
 * `bar`    —— 窄屏：放不下第二列，收成一条可横向滚动的条。
 * 由 `AppFrame` 按屏宽选一种，两处在同一份声明上渲染，所以不会出现「某一屏少了
 * 一条」这种差别。
 */

export function AppNav({
  app,
  variant,
}: {
  app: AppShell;
  variant: "nested" | "bar";
}) {
  const pathname = usePathname();

  const activeHref = appActiveHref(app, pathname);

  /*
    进入 App 地址空间时的一次横向淡入。仅在由导航进入时播放（AppNavEnterContext
    由外壳给出）；首屏直接落在 App 页面时不播放。减弱动效时去掉横向位移，仅保留
    淡入。
  */
  const animateEnter = React.useContext(AppNavEnterContext);
  const reduceMotion = useReducedMotion() ?? false;
  const enterMotion = animateEnter
    ? {
        initial: reduceMotion
          ? { opacity: 0 }
          : { opacity: 0, x: SIDEBAR_MOTION.swap.distance },
        animate: { opacity: 1, x: 0 },
        transition: reduceMotion
          ? { duration: 0.15, ease: EASE.entrance }
          : SIDEBAR_MOTION.swap.spring,
      }
    : { initial: false as const };

  /*
    ⚠️ 落地页那一条的图标从 `nav` 里**取回来**。

    它原先是不给的，理由是「同一个地址在 `nav` 里也有一条，两处都画会让同一个图标
    连着出现两次」。那个理由不成立：下面 `nav` 那一遍已经把落地页 `filter` 掉了，
    所以这一列里自始至终只有一行「概览」，而没有图标的那一行看起来像是漏了。
  */
  const homeIcon =
    app.home.icon ?? app.nav.find((link) => link.href === app.home.href)?.icon;

  const items = (
    <>
      <AppLink
        href={app.home.href}
        label={app.home.label}
        icon={homeIcon}
        /*
          ⚠️ 落地页用**精确**匹配，即使它的 `match` 声明成 prefix 也不改。
          这一条与 `appActiveHref` 的判定刻意不同：那一处回答「哪一项亮着」
          （落地页与列表页的地址可能相同），这一处只是标题，永远指向家的位置。
        */
        active={pathname === app.home.href}
        shrink={variant === "bar"}
      />

      {app.nav
        /*
          ⚠️ 落地页在 `nav` 里已有一条时，这里跳过它 —— 上面那个 `AppLink`
          已经渲染过一次。`app-shell.ts` 要求 `home.href` 与 `nav` 里的一项
          指向同一个地址，所以两处都画的话会出现两条一模一样的条目，
          而高亮同时落在两条上。
        */
        .filter((link) => link.href !== app.home.href)
        .map((link) => (
          <AppLink
            key={link.href}
            href={link.href}
            label={link.label}
            icon={link.icon}
            active={link.href === activeHref}
            shrink={variant === "bar"}
          />
        ))}
    </>
  );

  if (variant === "bar") {
    return (
      <motion.nav
        key={app.id}
        {...enterMotion}
        className="flex gap-1 overflow-x-auto pb-1"
        aria-label={`${app.name}导航`}
      >
        {items}
      </motion.nav>
    );
  }

  return (
    <motion.nav
      key={app.id}
      {...enterMotion}
      className={cn(
        "flex flex-col gap-1",
        SIDEBAR_SCROLL_CLASS,
        "max-h-[calc(100dvh-var(--dashboard-header-h)-5rem)]",
      )}
      aria-label={`${app.name}导航`}
    >
      {items}
    </motion.nav>
  );
}

/* -------------------------------------------------------------------------- */
/* 条目                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一条条目。
 *
 * 图标可以不给 —— 留成可选是为了让调用点能表达「这一条确实没有图标」，
 * 而不是因为哪一条注定不该有。落地页那一条从 `nav` 里取图标，见上面。
 */
function AppLink({
  href,
  label,
  icon,
  active,
  /** 窄屏导航条里的条目不该被压扁。 */
  shrink = true,
}: {
  href: string;
  label: string;
  icon?: AppNavLink["icon"];
  active: boolean;
  shrink?: boolean;
}) {
  const Icon = icon ? APP_ICONS[icon] : null;

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors",
        shrink && "shrink-0",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      {Icon ? <Icon className="size-4 shrink-0" /> : null}
      <span className="truncate">{label}</span>
    </Link>
  );
}
