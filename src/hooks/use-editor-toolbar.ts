"use client";

import { useSyncExternalStore } from "react";

/**
 * 文章编辑器「右侧悬浮工具栏」的展开状态。
 *
 * 存在 localStorage，因此和侧边栏一样是外部数据源，用 `useSyncExternalStore`
 * 订阅 —— 顶栏的开关和编辑器里的面板读同一份数据，状态不可能不一致。
 *
 * 之所以要共享而不是留在编辑器内部：开关长在顶栏（主题切换右侧），而面板在
 * 页面里，两者是相隔很远的组件。默认展开，因为摘要是常改的字段。
 */

const STORAGE_KEY = "editor:toolbar-open";

/** 同文档内的变更通知（`storage` 事件只在其它文档触发）。 */
const CHANGE_EVENT = "editor-toolbar-toggle";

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
  // 默认展开：只有显式存了 "0" 才算收起。
  return window.localStorage.getItem(STORAGE_KEY) !== "0";
}

/** 服务端一律按展开渲染，避免水合不一致。 */
function getServerSnapshot(): boolean {
  return true;
}

export function toggleEditorToolbar(): void {
  const next = window.localStorage.getItem(STORAGE_KEY) === "0";
  window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
  listeners.forEach((listener) => listener());
}

export function useEditorToolbar(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
