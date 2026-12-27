"use client";

import { AnimatePresence, motion } from "motion/react";
import { usePathname } from "next/navigation";
import * as React from "react";

import { FullscreenLoader } from "@/components/perf/brand-loader";
import { EASE, motionDurationMs } from "@/lib/motion";

/**
 * 换页：旧内容退场、新内容按块浮现。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两件事各靠一个机制，两个机制都不监听路由事件
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 进场靠路径当 `key`：路径变了这一层就重挂载、CSS 动画重跑；路径没变就不重挂载。
 * 于是 RSC 刷新与定位到 `#` 都不会触发它。
 *
 * 退场靠点击时把目标地址记下来：
 *
 *   pendingHref   用户点下去的那个地址
 *   pathname      地址栏里现在这个（框架给的）
 *   正在导航 = pendingHref 有值，且与 pathname 不同
 *
 * ⚠️ 那个比较**在渲染时做**，不写「地址变了就把 pending 清掉」的 effect ——
 * 地址追上来之后它自己就变成 false 了，不需要任何人去清。这不只是省一行：
 * 在 effect 里同步 setState 会触发一轮级联渲染，React 19 的 lint 直接判错。
 *
 * ── 为什么不能等到「知道换页了」再让旧内容退场 ──────────────────────────
 * App Router 换掉孩子是一步到位的。等我们知道的那一刻，旧内容已经不在了 ——
 * 那时再想让它淡出来不及。点击是唯一早于那一步的时机，而点击时我们就已经知道
 * 要去哪了。
 *
 * ── 旧内容只是变透明，高度留着 ──────────────────────────────────────────
 * 这一条是这个组件里最要紧的一处。旧内容一塌，底下的页脚就当场窜上来 ——
 * 那比不做退场还难看。所以退场态用 `opacity` 与 `visibility`，盒子照旧占着位置。
 * 新内容接手高度是在它真正渲染出来之后，中间没有「两边都不占位」的空档。
 *
 * `inert` 是给键盘与读屏的：退场中的旧内容不该还能被 Tab 到、被点到。
 * （Safari 16.4 以下不认这个属性，所以 `aria-hidden` 也一起给上。）
 */
/** 整屏加载至少显示这么久。见 `holding` 那一段。 */
const MIN_VISIBLE_MS = 100;

export function PageEnter({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  /*
    ⚠️ 状态放在被 key 住的那一层里面。

    路径一变这一层就重挂载，`pendingHref` 于是自动回到 null —— 不需要一个
    「路径变了就复位」的 effect，那会触发级联渲染。能靠重挂载表达的状态，
    不要再写一个 effect 去维护它。
  */
  return (
    <PageEnterInner key={pathname} pathname={pathname}>
      {children}
    </PageEnterInner>
  );
}

/**
 * 该不该把「点了一个站内链接」当成一次换页。是则返回目标路径，否则 `null`。
 *
 * ⚠️ 判据比看上去多。少判一条的后果都是「明明没换页，内容却退场了」：
 *
 *   按住 ⌘ / Ctrl / Shift / Alt   那是「新开一个标签页」，当前这一页不走
 *   不是鼠标左键                   中键点击是另一个行为
 *   外链、下载、`target="_blank"`  不是我们这一页的事
 *   同一个地址                     点了也没什么可换的
 *   只有 `#` 不同                   定位到锚点，不是换页
 *
 * 最后那一条尤其要挑出来：路径一样、只有 hash 不同时，`usePathname()` 根本不返回
 * 新值，于是退场之后再也不会回来。那是个死得很安静的 bug —— 页面停在半透明上，
 * 而刷新一下就好了，谁也不会想到是这里。
 */
function navigationTarget(
  anchor: HTMLAnchorElement,
  pathname: string,
): string | null {
  if (anchor.target && anchor.target !== "_self") return null;
  if (anchor.hasAttribute("download")) return null;

  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === pathname) return null;
  if (url.pathname === window.location.pathname) return null;

  return url.pathname;
}

function PageEnterInner({
  pathname,
  children,
}: {
  pathname: string;
  children: React.ReactNode;
}) {
  const [pendingHref, setPendingHref] = React.useState<string | null>(null);

  /*
    最短显示时间。

    ⚠️ 没有它的话，一次快到看不见的导航会让整屏闪一下 —— 那比不做还糟，
    读者看到的是「屏幕抖了一下」。站主定的是至少 0.1 秒。

    用一个状态而不是拿 `Date.now()` 去比：在渲染里读时钟是副作用，React 的
    纯度规则直接判错（这一条在 `lib/site-tint.ts` 上也踩过）。定时器在**事件
    处理里**设，回调里改状态 —— 两处都合法。
  */
  const [holding, setHolding] = React.useState(false);

  const swapSeconds = motionDurationMs("--duration-slow", 300) / 1000;

  /* 见文件头：这个比较在渲染时做，所以没有「清 pending」的 effect。 */
  const pending = pendingHref !== null && (pendingHref !== pathname || holding);

  React.useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const anchor = (event.target as Element | null)?.closest("a");
      if (!anchor) return;

      const target = navigationTarget(anchor, pathname);
      if (!target) return;

      setPendingHref(target);
      setHolding(true);
      window.setTimeout(() => setHolding(false), MIN_VISIBLE_MS);
    };

    /*
      捕获阶段。有些链接的点击会被自己的处理函数 `preventDefault` 掉（「登录后
      跳转」那类），那时不该开始退场 —— 用捕获才拿得到处理之前的原状，
      而回调里那句 `defaultPrevented` 判的就是它。
    */
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [pathname]);

  return (
    <div className="relative min-w-0">
      <div
        className="page-enter transition-opacity duration-(--duration-base) ease-exit motion-reduce:transition-none"
        data-pending={pending ? "true" : undefined}
        inert={pending || undefined}
        aria-hidden={pending || undefined}
      >
        {children}
      </div>

      {/*
        整屏那一层加载。

        ⚠️ 它**盖住整个屏幕**，而不只是在旧内容上铺一枚小转圈 —— 站主要的
        是「加载独占屏幕，期间不显示别的」。

        退场动画用 `AnimatePresence` 的 `exit`：路径追上来之后 `pending` 变假，
        这一层**淡出**而不是当场消失，淡完之后正好接上 `page-enter` 那套按块浮现。
      */}
      <AnimatePresence>
        {pending ? (
          <motion.div
            key="page-loader"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: swapSeconds, ease: EASE.standard }}
          >
            <FullscreenLoader />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
