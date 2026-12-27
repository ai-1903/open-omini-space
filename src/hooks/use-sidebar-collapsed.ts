"use client";

import { useSyncExternalStore } from "react";

/**
 * 侧边栏折叠状态。
 *
 * 状态存在 localStorage，因此是一个外部数据源 —— 用 `useSyncExternalStore`
 * 订阅它，侧边栏本体和顶栏的折叠按钮读的是同一份数据，两者不可能不一致。
 *
 * 之前折叠开关长在侧边栏内部，收起侧边栏等于把开关自己也藏了起来，用户再也
 * 展不开。现在开关移到顶栏，这里只负责状态的读写。
 */

const STORAGE_KEY = "dashboard:sidebar-collapsed";

/** 同文档内的变更通知（`storage` 事件只在其它文档触发）。 */
const CHANGE_EVENT = "sidebar-toggle";

const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);

  function onStorage(event: StorageEvent) {
    if (event.key === STORAGE_KEY) onChange();
  }

  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);

  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function getSnapshot(): boolean {
  return window.localStorage.getItem(STORAGE_KEY) === "1";
}

/** 服务端没有 localStorage，一律按「展开」渲染，避免水合不一致。 */
function getServerSnapshot(): boolean {
  return false;
}

/** 切换折叠状态并广播。 */
export function toggleSidebar(): void {
  const next = !(window.localStorage.getItem(STORAGE_KEY) === "1");
  window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
  listeners.forEach((listener) => listener());
}

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** 折叠后的宽度；展开与否由调用方决定。 */
export const SIDEBAR_WIDTH = { expanded: "15rem", collapsed: "4.25rem" } as const;
