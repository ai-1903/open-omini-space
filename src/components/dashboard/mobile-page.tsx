"use client";

import { ArrowLeftIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";

import { SegmentedLinkTabs } from "@/components/ui/segmented-picker";
import { cn } from "@/lib/utils";

/**
 * 移动端（<lg）统一页面层：iOS 风格左右转场 + 页面头 + 可选全宽分段切换器。
 *
 * 两个出口，职责分开：
 *   - `MobilePageTransition` 只在 `dashboard-shell` 装载一次，负责所有路由的
 *     左右滑动转场。放在页面内会与嵌套 layout 各写一份，导致重复转场。
 *   - `MobilePage` 是页面/布局复用的页头（标题、返回、直达、全宽 SegmentedPicker），
 *     不负责转场；`children` 始终渲染，页头本身只在窄屏出现。
 *
 * 设置与统一身份中心在各自 layout 里用 `MobilePage` 传入对应上一级与列表地址即可，
 * 不重复实现返回条与转场。
 */

export type MobilePageLink = {
  href: string;
  label: string;
  /** 用于可达性说明，例如「返回设置列表」。 */
  ariaLabel?: string;
};

export type MobilePageTab = {
  href: string;
  label: string;
  icon?: React.ReactNode;
};

function depthOf(pathname: string): number {
  return pathname.split("/").filter(Boolean).length;
}

/**
 * 一次路由变化的方向：`1` 前进、`-1` 返回、`0` 不横向滑动（进出宫格首页）。
 *
 * 纯函数，供组件与探针共用：路径层级变深为前进；浏览器 popstate 或层级变浅为返回；
 * 同层切换按前进处理。宫格首页两侧都不滑动，只淡入淡出。
 */
export function mobilePageTransitionDirection(
  previousPath: string,
  nextPath: string,
  backRequested: boolean,
): number {
  if (previousPath === nextPath) return 0;
  if (previousPath === "/dashboard" || nextPath === "/dashboard") return 0;
  if (backRequested) return -1;

  return depthOf(nextPath) >= depthOf(previousPath) ? 1 : -1;
}

/**
 * 页面级左右转场。
 *
 * 方向判据：路径层级变深为前进、变浅为返回；浏览器后退由 popstate 提前标记为返回；
 * 同层切换按前进处理。进出宫格首页（`/dashboard`）不做横向滑动，只交叉淡入，
 * 避免首页跟着滑动。减弱动效时只淡入。
 */
export function MobilePageTransition({
  pathname,
  surfaceClassName = "bg-background",
  children,
}: {
  pathname: string;
  surfaceClassName?: string;
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [direction, setDirection] = React.useState(0);
  const [previousPath, setPreviousPath] = React.useState(pathname);
  /*
    浏览器后退不经过链接点击，方向只能从 popstate 得知。使用状态而非 ref：
    ref 在渲染期读取会被 react-hooks/refs 拦下，方向必须在渲染期决定。
  */
  const [backRequested, setBackRequested] = React.useState(false);

  React.useEffect(() => {
    function onPopState() {
      setBackRequested(true);
    }

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  if (previousPath !== pathname) {
    setBackRequested(false);
    setPreviousPath(pathname);
    setDirection(
      mobilePageTransitionDirection(previousPath, pathname, backRequested),
    );
  }

  const variants = {
    enter: (moving: number) =>
      reduceMotion
        ? { opacity: 0 }
        : { opacity: 0, x: moving * 48 },
    center: { opacity: 1, x: 0 },
    exit: (moving: number) =>
      reduceMotion
        ? { opacity: 0 }
        : { opacity: 0, x: -moving * 48 },
  };

  return (
    <div className="relative overflow-x-clip">
      <AnimatePresence initial={false} mode="popLayout" custom={direction}>
        <motion.div
          key={pathname}
          custom={direction}
          variants={variants}
          initial="enter"
          animate="center"
          exit="exit"
          transition={
            reduceMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 380, damping: 34, mass: 0.9 }
          }
          className={cn("relative w-full", surfaceClassName)}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/**
 * 移动端页头 + 页面内容。
 *
 * 页头只在 `<lg` 出现；`children` 在任何宽度都渲染。页面若只需要页头（例如
 * shell 里的主侧边栏页头），不传 children。
 */
export function MobilePage({
  title,
  back,
  list,
  tabs,
  children,
  className,
}: {
  title: string;
  /** 上一级地址；根页（设置列表、身份中心总览）不传。 */
  back?: MobilePageLink;
  /** 右侧直达入口（例如「设置列表」「身份中心」）。 */
  list?: MobilePageLink;
  /** 组内子页切换；传入时渲染全宽图标分段选择器。 */
  tabs?: readonly MobilePageTab[];
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="lg:hidden">
        <div className="mb-3 flex items-center gap-2">
          {back ? (
            <Link
              href={back.href}
              aria-label={back.ariaLabel ?? `返回${back.label}`}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border/60 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ArrowLeftIcon className="size-4" aria-hidden />
            </Link>
          ) : null}

          <span className="min-w-0 flex-1 truncate text-base font-medium">
            {title}
          </span>

          {list ? (
            <Link
              href={list.href}
              className="shrink-0 rounded-full px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {list.label}
            </Link>
          ) : null}
        </div>

        {tabs !== undefined && tabs.length > 0 ? (
          <MobilePageTabs ariaLabel={title} tabs={tabs} className="mb-3" />
        ) : null}
      </div>

      {children}
    </div>
  );
}

/**
 * 链接形态的全宽分段切换器。设置页等以链接承载页面切换时优先使用该组件，
 * 避免在页面内另拼一排按钮。
 */
export function MobilePageTabs({
  ariaLabel,
  tabs,
  className,
}: {
  ariaLabel: string;
  tabs: readonly MobilePageTab[];
  className?: string;
}) {
  const pathname = usePathname();

  /*
    高亮取最长匹配：设置里 `[group]` 与 `[group]/[section]` 共享前缀链，
    短前缀也会命中，须让较长的一条胜出。
  */
  const activeHref = tabs
    .filter(
      (tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`),
    )
    .sort((left, right) => right.href.length - left.href.length)[0]?.href;

  return (
    <div className={cn("lg:hidden", className)}>
      <SegmentedLinkTabs
        ariaLabel={ariaLabel}
        fullWidth
        items={tabs.map((tab) => ({
          href: tab.href,
          label: tab.label,
          icon: tab.icon,
          active: tab.href === activeHref,
        }))}
      />
    </div>
  );
}

/* 从同一处导出，调用方不必分别记得从哪个文件取。 */
export { SegmentedLinkTabs };
