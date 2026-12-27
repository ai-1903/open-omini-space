"use client";

import { useTheme } from "next-themes";
import { usePathname } from "next/navigation";
import * as React from "react";

/**
 * 「跟随系统」这一档，把系统当前的深浅**实时**同步到页面上。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么还要自己监听一次
 * ══════════════════════════════════════════════════════════════════════════
 * `next-themes` 自己带了系统偏好的监听，正常情况下够用。但站主报的现象是
 * 「系统换了深浅，要刷新一下页面才跟着变」—— 那说明在**页面已经开着、用户去改
 * 系统设置**这条路径上，我们没跟上。
 *
 * 所以这里补一道，而且是**直接的**：读一下媒体查询，把类名照着设。不走
 * `setTheme`，因为那要经过它内部的解析与存储；我们要的只是「页面上那个类名
 * 与系统当前状态一致」。
 *
 * 两个时机都算一遍：
 *
 *   `change`    用户正在改系统设置 —— 这是主要那一条
 *   `pathname`  路由软切换时重算一次。系统偏好理论上不会在页面内变来变去，
 *               但**用户可能在另一个标签页里改完再切回来**，而那时 `change`
 *               事件不一定补发给我们。
 *
 * ── 只在「跟随系统」这一档动作 ──────────────────────────────────────────
 * `theme` 是站主/访客明确选的 `light` 或 `dark` 时**一个字都不写** ——
 * 那种情况下用户的意思很明确，系统偏好与它无关。这里多写一笔就会把用户的选择
 * 悄悄改掉，而那是最不该发生的事。
 *
 * ⚠️ 它不做动画。切换的幕布归 `theme-toggle.tsx` 管，而且那一场只在**用户主动
 * 选**的时候演 —— 系统自己变的时候弹一层幕布会让人莫名其妙（他可能只是在另一个
 * 窗口里改了系统外观）。
 */
export function SystemThemeSync() {
  const { theme } = useTheme();
  const pathname = usePathname();

  React.useEffect(() => {
    if (theme !== "system") return;

    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.classList.toggle("dark", query.matches);
    };

    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, [theme, pathname]);

  return null;
}
