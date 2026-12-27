"use client";

import * as React from "react";

/**
 * 把「页面滚过一段高度」写成 `<html>` 上的 `data-nav-pinned`。
 *
 * 为何需要：菜单栏底色在 Chrome 上出过一次「算得对、画不对」。
 * 该层底色原先由滚动时间线（`animation-timeline: scroll()`）驱动。2026-09-19
 * 实测：Chrome 上元素回到顶部之后仍停在深灰，而 `getComputedStyle` 报的是透明的
 * 正确值，控制台看不出任何异常；手动改动菜单栏任意一条样式（也就是逼出一次重绘）
 * 立刻恢复正常。同一条规则在 Safari 上始终正常。
 *
 * 滚动时间线是该层里唯一由合成器驱动的机制，于是 WebKit 保留原做法，其余引擎
 * 改由本组件加一条 CSS 过渡完成同一件事。分流按 `<html data-engine>` 走，判据在
 * `lib/browser-engine.ts`。
 *
 * 只在需要该属性的引擎上跑：WebKit 一支由 CSS 动画接管，属性写上去也没有人读。
 * 少一次全页样式重算，所以先看 `<html data-engine>` 再决定要不要订阅滚动。
 *
 * 每跨一次阈值只写一次属性：滚动事件每帧都来，而底色只在两档之间变。用当前档位做
 * 记忆，值没变就直接返回 —— 否则就是每帧一次全页样式重算。
 *
 * 阈值写成常量，与 CSS 里该条过渡配套。改动时两处一起看：本数决定何时切换，CSS 决定
 * 切换要多久。
 */
const PIN_AT = 96;

export function NavPinWatcher() {
  React.useEffect(() => {
    const root = document.documentElement;
    if (root.dataset.engine === "webkit") return;

    let pinned: boolean | null = null;

    const sync = () => {
      const next = window.scrollY > PIN_AT;
      if (next === pinned) return;

      pinned = next;
      if (next) root.setAttribute("data-nav-pinned", "");
      else root.removeAttribute("data-nav-pinned");
    };

    // 首帧先对一次表：从别的页面带着滚动位置进来时，属性不能等到第一次滚动才写。
    sync();
    window.addEventListener("scroll", sync, { passive: true });

    return () => {
      window.removeEventListener("scroll", sync);
      root.removeAttribute("data-nav-pinned");
    };
  }, []);

  return null;
}
