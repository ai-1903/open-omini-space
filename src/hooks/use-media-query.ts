"use client";

import * as React from "react";

/**
 * 订阅一个 CSS 媒体查询。
 *
 * 用 `useSyncExternalStore` 而不是 `useState` + `useEffect`：媒体查询本身就是
 * 外部数据源，这个 hook 正是为此设计。它自带服务端快照，SSR 与首次渲染不会
 * 不一致，也不会触发「在 effect 里同步 setState」的级联渲染告警。
 *
 * 服务端一律返回 `false`（移动优先），水合后立即校正为真实值。
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );

  const getSnapshot = React.useCallback(
    () => window.matchMedia(query).matches,
    [query],
  );

  // 服务端没有 window；返回固定值保证两端首次渲染一致。
  const getServerSnapshot = React.useCallback(() => false, []);

  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** 与 Tailwind 的 `lg` 断点保持一致（见 globals.css 中的默认值）。 */
export function useIsDesktop(): boolean {
  return useMediaQuery("(min-width: 1024px)");
}
