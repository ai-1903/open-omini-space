"use client";

import { usePathname } from "next/navigation";
import * as React from "react";

import { randomSoftHue } from "@/lib/site-tint";

/**
 * 晨昏主题那一份「每次刷新换一个颜色」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它必须在客户端，而不能在服务端
 * ══════════════════════════════════════════════════════════════════════════
 * 它原先写在 `app/layout.tsx` 里 —— 服务端**每次渲染**都调一次随机。
 * 而「渲染一次」远不止整页加载：RSC 刷新（实时通知、`router.refresh()`、
 * 后台保存后的 revalidate）都会重跑布局。于是站主在同一个页面里待着不动，
 * 只要有一条实时消息进来，整页辉光就换一个色 —— 看起来像页面坏了。
 *
 * 现在服务端只按地址算（同一个地址永远同一个色），随机挪到这里：
 * 它在**挂载**时跑一次（那就是一次完整的页面加载），以及**路径变化**时跑一次。
 * 两件都不是 RSC 刷新，所以刷新不再换色。
 *
 * 📌 定位到 `#` 不算页面切换 —— `usePathname()` 对锚点变化根本不返回新值。
 *
 * ── 与服务端那个值的关系 ────────────────────────────────────────────────
 * 它直接改写 `<html>` 上的 `--tint-hue`。服务端也写了同一个变量，但服务端写的
 * 是**按地址算出来的确定值**，每次 RSC 刷新的值都一样 —— React 在 diff 时会认为
 * 样式没变、不动它，所以这里写的值不会被冲掉。
 *
 * 色相的变化是渐变的，不是瞬切：`--tint-hue` 在 `globals.css` 里用 `@property`
 * 注册成了数字，`html` 上挂着一条它的 transition。没有 `@property` 的话，自定义
 * 属性对浏览器只是一个字符串，无法插值 —— 换色会是硬切。
 */
export function TintHue({ enabled }: { enabled: boolean }) {
  const pathname = usePathname();

  React.useEffect(() => {
    if (!enabled) return;

    document.documentElement.style.setProperty(
      "--tint-hue",
      String(randomSoftHue()),
    );
  }, [enabled, pathname]);

  return null;
}
