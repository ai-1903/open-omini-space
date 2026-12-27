import type { ReactNode } from "react";

import { MobileHierarchyChrome } from "@/components/dashboard/mobile-hierarchy-chrome";

/**
 * 设置页的移动端壳：窄屏补页头（返回上一级 + 设置列表）。
 *
 * 桌面端的层级由左侧整条替换的侧边栏表达；窄屏无侧栏，页头接统一的
 * `MobilePage`，转场由 dashboard-shell 统一负责，本层不重复实现。
 */
export default function SettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <MobileHierarchyChrome scope="settings">{children}</MobileHierarchyChrome>
  );
}
