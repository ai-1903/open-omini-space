"use client";

import * as React from "react";

/** 焦点生命周期与弹层挂载一致，翻页及回调更新不会提前恢复背景焦点。 */
export function useDialogFocus() {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = ref.current;
    if (!panel) return;
    const selector = 'button:not([disabled]), a[href], [tabindex="0"]';
    (panel.querySelector<HTMLElement>(selector) ?? panel).focus({ preventScroll: true });
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = [...panel.querySelectorAll<HTMLElement>(selector)].filter((item) => !item.closest('[inert], [aria-hidden="true"]'));
      const first = items[0] ?? panel;
      const last = items.at(-1) ?? panel;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    panel.addEventListener("keydown", trap);
    return () => {
      panel.removeEventListener("keydown", trap);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return ref;
}
