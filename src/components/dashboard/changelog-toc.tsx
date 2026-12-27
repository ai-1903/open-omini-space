"use client";

import * as React from "react";

import { changelogAnchor } from "@/lib/changelog";
import { cn } from "@/lib/utils";

/**
 * 「通用 → 更新日志」左侧那一栏版本目录。
 *
 * 这一页现在有近六十版，从上往下翻要找某一版只能靠滚动 —— 目录解决的是这件事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么只有高亮是脚本，跳转交给浏览器
 * ══════════════════════════════════════════════════════════════════════════
 * 文章页那个目录（`site/article-toc.tsx`）自己接管了跳转，为的是一段缓动动画 ——
 * 它连 `prefers-reduced-motion` 都判了。这里**不重复那一段**，因为重复它就是两份要
 * 各自维护的滚动实现，而它们迟早会在某个细节上分叉（时长、落点、修饰键）。
 *
 * 用原生锚点还顺手换来三件事：按住 Cmd 点击在新标签页打开、系统开了「减弱动态效果」
 * 时不播放位移动画、地址栏里的 `#` 与浏览器自己的历史记录行为 —— 这些都不必在这里
 * 写一行代码。
 *
 * 配套的是正文每个版本块上的 `scroll-mt-[7.5rem]`：原生锚点跳转的落点由它决定，
 * 而那个数必须与下面的 `READ_LINE` 是同一个（`7.5rem` = 120px）。两处对不上时，
 * 点目录跳过去的高亮项会停在上一版 —— 不报错，只是看起来不对。
 *
 * ── 为什么条目是传进来的，而不是从 DOM 里读 ──────────────────────────────
 * 与文章页那份正好相反。那边标题是 Markdown 渲染出来的、且锚点本来就不存在，所以
 * 只能从 DOM 读；本组件收到的版本号在服务端手上就有，不必先渲染成 DOM 再读回来。
 */

/**
 * 「读者现在读到哪一版」那条线，从视口顶部往下这么多像素。
 *
 * 后台顶栏是 `sticky top-0`，高度由 `--dashboard-header-h` 公布（`3.5rem` / `6rem`）。
 * 取 120px 是让这条线落在**最高的那档顶栏之下**（96px）再留 24px —— 顶栏高度只有两档，
 * 不必为此把 CSS 变量读出来换算成像素，那个换算在服务端渲染时还读不到。
 */
const READ_LINE = 120;

export function ChangelogToc({ versions }: { versions: readonly string[] }) {
  const [active, setActive] = React.useState<string | null>(versions[0] ?? null);

  /*
    ⚠️ 依赖是 `versions` 整个数组。父组件每次渲染都会造一个新数组，所以这个 effect
    可能白跑一次 —— 代价只是重新挂两个监听，可以接受。换成按内容拼的字符串做依赖要
    额外绕一层，而它换来的那点收益不值那个复杂度。
  */
  React.useEffect(() => {
    let frame = 0;

    const measure = () => {
      frame = 0;

      /*
        当前版本 = 最后一个已经越过阅读线的版本块。

        与文章页那份同一条判据（用一条线，而不是 `IntersectionObserver`）：观察者回答
        的是「这个元素在不在视口里」，而目录要回答的是「读者正处在哪一版」—— 一个很长
        的版本块里，标题早就滚出视口顶部了，但它仍然是当前那一版。

        `break` 而不是 `continue`：版本块在页面上是有序的，第一个还没越过阅读线的
        之后都不可能越过。少了它，六十次 `getBoundingClientRect` 每次滚动都要全部走完。
      */
      let current: string | null = null;

      for (const version of versions) {
        const el = document.getElementById(changelogAnchor(version));
        if (!el) continue;
        if (el.getBoundingClientRect().top <= READ_LINE) current = version;
        else break;
      }

      // 还没滚过最新那一版时也算它 —— 否则页面刚打开时目录里一条都不高亮。
      setActive(current ?? versions[0] ?? null);
    };

    /*
      滚动与尺寸变化都走同一条更新，并用 rAF 合并。

      滚动事件一帧里能触发很多次，而这里每次都要读 `getBoundingClientRect` —— 那是一次
      强制布局。合并到每帧一次，读的次数就从「滚动了多少像素」降到「每秒多少帧」。
    */
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(measure);
    };

    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);

    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [versions]);

  if (versions.length === 0) return null;

  return (
    <nav
      aria-label="版本目录"
      /*
        窄屏是正文上方一条可以横向滑的版本条，宽屏才是左侧那一栏。

        两种排布共用一个元素，靠断点切 `flex` 的方向 —— 窄屏另起一个组件的话，
        「当前是哪一版」这份状态要有两份，而它们会在同一时刻各说各话。
      */
      className={cn(
        "-mx-1 flex gap-1 overflow-x-auto px-1 pb-1",
        "lg:mx-0 lg:flex-col lg:gap-0.5 lg:overflow-x-hidden lg:px-0 lg:pb-0",
        // 宽屏吸顶，并从属于它自己的那一列滚动 —— 版本多到超过一屏时目录自己滚。
        "lg:sticky lg:top-[calc(var(--dashboard-header-h,3.5rem)+1.5rem)]",
        "lg:max-h-[calc(100dvh-var(--dashboard-header-h,3.5rem)-3rem)] lg:overflow-y-auto",
      )}
    >
      {versions.map((version) => {
        const current = version === active;

        return (
          <a
            key={version}
            href={`#${changelogAnchor(version)}`}
            /*
              `aria-current` 用 `"location"` 而不是 `"true"`：它表达的是「你在这个
              文档的哪一处」，正是目录高亮的语义。
            */
            aria-current={current ? "location" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors",
              "lg:rounded-none lg:px-0 lg:py-1 lg:text-sm",
              current
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {/*
              一条竖直短条。它占的位置一直留着（非当前项是透明的），否则高亮切换时
              整行文字会左右跳一下。
            */}
            <span
              aria-hidden
              className={cn(
                "h-3 w-0.5 shrink-0 rounded-full transition-colors",
                current ? "bg-primary" : "bg-transparent",
              )}
            />
            {version}
          </a>
        );
      })}
    </nav>
  );
}
