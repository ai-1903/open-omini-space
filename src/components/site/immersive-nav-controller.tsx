"use client";

import * as React from "react";

export type ImmersiveNavState = "off" | "top" | "revealed";

export const IMMERSIVE_NAV_EVENT = "icerya:immersive-nav-change";

function emitImmersiveState(state: ImmersiveNavState): void {
  if (state === "off") {
    delete document.documentElement.dataset.immersiveNav;
  } else {
    document.documentElement.dataset.immersiveNav = state;
  }
  window.dispatchEvent(
    new CustomEvent<ImmersiveNavState>(IMMERSIVE_NAV_EVENT, { detail: state }),
  );
}

/**
 * 沉浸式导航栏状态控制器。
 *
 * 挂载在开启 `immersiveNav` 的页面内：
 * - 首块底边未滑过视口 50% 时，通知 `SiteNavBehavior` 保持在页面顶部的透明渐变态
 *   （非 fixed 移出屏幕外，避免 macOS/iOS 顶部弹性回弹露馅）；
 * - 首块底边滑过视口 50% 后，切换为 `"revealed"` 让常规导航栏向下滑入展示。
 */
export function ImmersiveNavController() {
  React.useEffect(() => {
    let rafId = 0;
    let current: ImmersiveNavState = "top";
    emitImmersiveState("top");

    const evaluate = () => {
      rafId = 0;
      const sentinel =
        document.querySelector<HTMLElement>("[data-immersive-first-block='true']") ??
        document.querySelector<HTMLElement>("[data-page-content] > :first-child");

      const next: ImmersiveNavState =
        sentinel && sentinel.getBoundingClientRect().bottom <= window.innerHeight * 0.5
          ? "revealed"
          : "top";

      if (next !== current) {
        current = next;
        emitImmersiveState(next);
      }
    };

    const schedule = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(evaluate);
    };

    evaluate();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      emitImmersiveState("off");
    };
  }, []);

  return null;
}
