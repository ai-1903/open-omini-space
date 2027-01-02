"use client";

import { motion, useReducedMotion } from "motion/react";
import * as React from "react";

import {
  scrollToHeading,
  useArticleTocState,
  type TocItem,
} from "@/lib/article-headings";
import { EASE } from "@/lib/motion";
import { hasModifierKey } from "@/lib/modifier-click";
import { cn } from "@/lib/utils";

/**
 * 阅读页右侧的悬浮目录。
 *
 * 文章页与页面模板共用同一份实现：`ArticleToc` 与 `PageToc` 只在「从哪个容器
 * 读标题」与「贴在哪条版心外缘」上不同，收集、高亮、进度与交互完全一致。
 * 两处各写一份的话，迟早会出现「文章页点了会滑动、页面页不会」的分叉。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么目录是从 DOM 里读出来的，而不是服务端算好传进来的
 * ══════════════════════════════════════════════════════════════════════════
 * 正文的 Markdown 渲染器把 `id` 从白名单里去掉了（见 `components/markdown.tsx` 的
 * sanitize 配置），所以服务端产出的标题**一律不带锚点**。想让目录能跳转，锚点总得有人
 * 加上 —— 要么在渲染器里给每个标题造一个 id 并把同一份清单另传给目录，要么在这里从
 * 已经渲染好的 DOM 里读一次。
 *
 * 选了后者。前者要在两个地方各维护一次「哪些标题算标题、重名了怎么编号」这套规则
 *（渲染器数的是 h2/h3，提取正文的那一侧得把 Markdown 再解析一遍），两边一旦不一致，
 * 症状是「点了目录跳到别处」—— 一个很难归因的错误。这里只认 DOM 里真实存在的东西：
 * 看得见几个 `h2`/`h3`，目录里就有几条，id 也现造在同一个元素上。
 *
 * 代价是目录属于客户端渲染：首屏 HTML 里没有它。对一个悬浮导航来说这个代价可以接受，
 * 它不是内容的一部分。
 *
 * ── 为什么要绕一层 store ────────────────────────────────────────────────
 * DOM 是 React 之外的一份状态，而 `useSyncExternalStore` 正是为「读 React 之外的
 * 状态」准备的。直接 `useState` + 在 effect 里赋值也能跑，但那是本项目的 lint 规则
 *（`react-hooks/set-state-in-effect`）明确拦下的写法：在 effect 体里同步 setState 会
 * 引发级联渲染。
 *
 * 这层 store 同时顺手解决了「服务端没有 DOM」：`getServerSnapshot` 返回一个固定的空
 * 快照，服务端与客户端首次渲染都拿到同一个值，水合因此是一致的；React 会在水合之后
 * 重新读一次客户端快照，目录这才出现。这不是绕过水合检查，而是这个 hook 设计的路径。
 *
 * ── 层级 ────────────────────────────────────────────────────────────────
 * 收 H2 到 H4。H1 在正文里等同于「文章标题」，不该出现在目录里；H5 往下细到不值得做成
 * 导航 —— 目录一旦超过一屏就失去了「一眼看到结构」的意义。
 *
 * 三档各画一条对齐线，靠缩进（`LEVEL_INDENT`）区分层级。
 */

/**
 * 版心几何。
 *
 * `left` 贴着版心右缘再往外 16px。文章与页面模板的 `article` 档都是 60.5rem
 * （半宽 484px，取 500px）；`content` 档是 48rem（半宽 384px，取 400px）。
 *
 * 断点由版心宽度推算，而不是挑档位。目录宽 `w-56`（224px），完整落在视口内需要
 * `视口/2 + 半宽偏移 + 224 ≤ 视口`：
 *   · 60.5rem 档：视口 ≥ 1448px
 *   · 48rem 档：视口 ≥ 1248px
 * 再窄就真的放不下。改版心时须同步修改偏移值，否则目录会压到正文上。
 */
const TOC_GEOMETRY = {
  content: {
    leftClass: "left-[calc(50%+25rem)]",
    visibleClass: "min-[1248px]:block",
  },
  article: {
    leftClass: "left-[calc(50%+31.25rem)]",
    visibleClass: "min-[1448px]:block",
  },
} as const;

/** 页面模板里带目录的两档宽度。`wide` 无版心外缘，不带目录。 */
export type PageTocWidth = keyof typeof TOC_GEOMETRY;

/** 圆环半径与线宽。尺寸小到只当指示器用，所以不写数字进去 —— 那种字号读不出来。 */
const RING_SIZE = 26;
const RING_STROKE = 2.5;

/** 目录收的标题层级。顺序即缩进顺序，第 2 级在最左。 */
const LEVELS = [2, 3, 4] as const;

/** 一条引导线的宽度，也就是一级缩进。 */
const RAIL_WIDTH = "w-3";

/**
 * 每条目要画哪几条引导线。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  线是「族谱」，不是「自己那一条」
 * ══════════════════════════════════════════════════════════════════════════
 * 一个三级小节的上方如果还有二级小节的上下文，那两条线都要画：二级那条**穿过**这个
 * 三级条目继续往下走，直到下一个二级标题出现才收束。四级同理，向上递归到所有还开着的
 * 层级。
 *
 * 只画「自己那一条」的话，二级的线会在第一个三级标题处断开 —— 读起来像是那个二级
 * 小节到这里就结束了，而它其实还在继续。
 *
 * ── 怎么算「还开着」 ────────────────────────────────────────────────────
 * 一个栈：遇到比栈顶更深（数字更大）的层级就压进去，遇到同级或更浅的就先弹到合适为止。
 * 栈里剩下的就是这一条目的全部祖先。这是括号匹配的一个特例 —— 标题层级本身就是嵌套
 * 结构，而序号大小恰好就是它的进出条件。
 *
 * 第一个标题就是 H3 时栈是空的，于是它只有自己那一条线、没有二级那条：正文里确实没有
 * 一个二级小节在罩着它，画一条凭空开始的线反而在说假话。
 */
function ancestorLevels(items: readonly TocItem[]): number[][] {
  const stack: number[] = [];

  return items.map((item) => {
    while (stack.length > 0 && (stack[stack.length - 1] ?? 0) >= item.level) {
      stack.pop();
    }

    const ancestors = [...stack];
    stack.push(item.level);

    return ancestors;
  });
}

/** 隐藏目录块进入目录底沿前提前开始淡出的缓冲距离（像素）。 */
const BLOCK_APPROACH_LEAD = 64;

/** 评论区顶沿进入目录底沿前开始隐藏目录的缓冲距离（像素）。 */
const COMMENTS_APPROACH_LEAD = 48;

function useTocAutoHide(
  contentSelector: string,
  navRef: React.RefObject<HTMLElement | null>,
): boolean {
  const [hidden, setHidden] = React.useState(false);

  React.useEffect(() => {
    let rafId = 0;

    const evaluate = () => {
      rafId = 0;

      const navRect = navRef.current?.getBoundingClientRect();
      const hasNavRect = Boolean(navRect && navRect.height > 0);
      const tocTop = hasNavRect ? navRect!.top : 80;
      const tocBottom = hasNavRect ? navRect!.bottom : window.innerHeight * 0.55;

      // 1. 滑动到评论区后自动隐藏（文章、随笔、页面共用 #comments 锚点）。
      const commentsEl = document.getElementById("comments");
      if (commentsEl) {
        const commentsRect = commentsEl.getBoundingClientRect();
        const commentsThreshold = Math.max(
          tocBottom + COMMENTS_APPROACH_LEAD,
          window.innerHeight * 0.45,
        );
        if (commentsRect.top <= commentsThreshold) {
          setHidden(true);
          return;
        }
      }

      // 2. 页面中的「隐藏目录块」：实时读取块与目录高度，块顶沿接近目录底沿时提前淡出，
      // 直到块底沿彻底划过目录最顶部（rangeBottom < tocTop）后才重新显示。
      const root = document.querySelector(contentSelector);
      if (!root) {
        setHidden(false);
        return;
      }

      const blocks = Array.from(
        root.querySelectorAll<HTMLElement>("[data-page-block]"),
      );
      if (blocks.length === 0) {
        setHidden(false);
        return;
      }

      let isHiddenByBlock = false;
      let rangeTop: number | null = null;
      let rangeBottom: number | null = null;

      const checkRange = () => {
        if (rangeTop !== null && rangeBottom !== null) {
          if (
            rangeTop <= tocBottom + BLOCK_APPROACH_LEAD &&
            rangeBottom >= tocTop
          ) {
            isHiddenByBlock = true;
          }
        }
        rangeTop = null;
        rangeBottom = null;
      };

      // 合并连续相邻的 data-hide-toc="true" 块为单一区间，杜绝块边界闪现。
      for (const el of blocks) {
        if (el.dataset.hideToc === "true") {
          const rect = el.getBoundingClientRect();
          if (rangeTop === null) {
            rangeTop = rect.top;
            rangeBottom = rect.bottom;
          } else {
            rangeBottom = Math.max(rangeBottom ?? rect.bottom, rect.bottom);
          }
        } else {
          checkRange();
          if (isHiddenByBlock) break;
        }
      }
      if (!isHiddenByBlock) checkRange();

      setHidden(isHiddenByBlock);
    };

    const schedule = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(evaluate);
    };

    evaluate();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(schedule);
      if (navRef.current) resizeObserver.observe(navRef.current);
      const root = document.querySelector(contentSelector);
      if (root) resizeObserver.observe(root);
      const commentsEl = document.getElementById("comments");
      if (commentsEl) resizeObserver.observe(commentsEl);
    }

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      resizeObserver?.disconnect();
    };
  }, [contentSelector, navRef]);

  return hidden;
}

function ContentToc({
  contentSelector,
  leftClass,
  visibleClass,
  layoutId,
}: {
  /** 从哪个容器里读标题。页面模板与文章页各有一个标记。 */
  contentSelector: string;
  leftClass: string;
  visibleClass: string;
  /** 当前项标记的 layoutId。两处各用一个；同页渲染两个目录时不至于互相动画。 */
  layoutId: string;
}) {
  const { items, activeId, progress } = useArticleTocState({
    contentSelector,
  });
  const navRef = React.useRef<HTMLElement | null>(null);
  const autoHidden = useTocAutoHide(contentSelector, navRef);
  const reduceMotion = useReducedMotion() ?? false;

  // 无标题的短文不需要目录。返回 null 要在 hook 之后：状态 hook 仍需运行，
  // 标题清单由该 hook 填出。
  if (items.length === 0) return null;

  return (
    <motion.nav
      ref={navRef}
      aria-label="目录"
      aria-hidden={autoHidden}
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 14 }}
      animate={{
        opacity: autoHidden ? 0 : 1,
        x: autoHidden && !reduceMotion ? 8 : 0,
      }}
      transition={
        reduceMotion
          ? { duration: 0.15, ease: EASE.standard }
          : { duration: 0.28, ease: EASE.standard }
      }
      /*
        定位贴着正文的右边缘，而不是贴视口右边缘。

        文章页的版心由 `--article-page-width` 设置为 `60.5rem`（968px，见 `posts/[slug]/page.tsx`），半宽
        484px；`50% + 31.25rem`（500px）落在版心右边缘再往外 16px，也就是正文文字
        （再减去 24px 内边距）右侧 40px。**这个数是从版心里的 60.5rem 推出来的，
        改版心必须一起改这里**，否则目录会直接压到文字上。

        ── 断点为什么是 1448px 这个奇怪的数 ──────────────────────────────────
        目录自己是 `w-56`（224px）。要让它完整落在视口内，需要
        `视口/2 + 500 + 224 ≤ 视口`，即视口 ≥ **1448px**。

        这是**算出来的**阈值，不是挑的档位，所以用 `min-[1448px]` 而不是 `xl`/`2xl`：
        版心变宽之后 `xl`（1280px）已经不够（1280–1447px 会把目录挤出屏幕右边），
        而 `2xl`（1536px）又太保守 —— 1448–1535px 之间目录本来放得下，用 `2xl` 会让
        它在 14 寸 MacBook（默认 1512px）上凭空消失，那是白白丢掉的功能。

        再窄的屏就真的放不下了：版心 968px 已经占掉大半，目录要么压住文字，要么被挤成
        一条。读者靠滚动位置自己判断，本来也读得下去。
      */
      className={cn(
        "pointer-events-none fixed top-[calc(var(--site-header-h,3.5rem)+var(--subnav-h,0px)+1.5rem)] z-30 hidden w-56",
        leftClass,
        visibleClass,
      )}
    >
      {/*
        外层 `pointer-events-none` + 内层 `auto`：`nav` 那一层只是为了定位，它铺开的
        区域比看得见的内容大；不关掉命中测试的话，正文右侧一片空白处会吃掉点击。
      */}
      <div className={autoHidden ? "pointer-events-none" : "pointer-events-auto"}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[15px] font-medium tracking-[0.08em] text-muted-foreground">
            目录
          </p>
          <ProgressRing value={progress} />
        </div>

        <TocList
          items={items}
          activeId={activeId}
          reduceMotion={reduceMotion}
          layoutId={layoutId}
        />
      </div>
    </motion.nav>
  );
}

/**
 * 文章页目录。
 *
 * 正文容器标记由文章页打上（`[data-article-content]`），几何贴 60.5rem 版心右缘 ——
 * 与改造前逐字一致，文章页行为不变。
 */
export function ArticleToc() {
  return (
    <ContentToc
      contentSelector="[data-article-content]"
      leftClass={TOC_GEOMETRY.article.leftClass}
      visibleClass={TOC_GEOMETRY.article.visibleClass}
      layoutId="article-toc-active-line"
    />
  );
}

/**
 * 页面模板目录。
 *
 * 正文容器标记是 `[data-page-content]`（由 page-renderer 打在内容容器上）。几何随
 * 模板宽度档位：`content` 档贴 48rem 版心右缘，`article` 档贴 60.5rem 版心右缘。
 * `wide` 档不渲染目录，判据在 `shouldRenderPageToc()`。
 */
export function PageToc({ width }: { width: PageTocWidth }) {
  const geometry = TOC_GEOMETRY[width];

  return (
    <ContentToc
      contentSelector="[data-page-content]"
      leftClass={geometry.leftClass}
      visibleClass={geometry.visibleClass}
      layoutId="page-toc-active-line"
    />
  );
}

/**
 * 条目清单。
 *
 * 单独抽出来并用 `memo` 包住：滚动时每帧都会更新的是进度，而进度变化不该让这二十来个
 * 条目重新渲染一遍。`items` 只在挂载后确定一次，`activeId` 只在跨小节时变 —— 两者都没动
 * 的时候这里直接跳过。
 */
const TocList = React.memo(function TocList({
  items,
  activeId,
  reduceMotion,
  layoutId,
}: {
  items: readonly TocItem[];
  activeId: string | null;
  reduceMotion: boolean;
  layoutId: string;
}) {
  /*
    一次算完整份祖先表，而不是在每个条目里各回溯一遍。

    这个组件被 `memo` 包着，所以它只在 `items` 真的变了（挂载后确定一次）或 `activeId`
    跨小节时才重新执行 —— 滚动时每帧变化的是进度，走不到这里。
  */
  const ancestry = ancestorLevels(items);

  return (
    /*
      条目之间不留垂直间隙 —— 引导线靠相邻条目的边框首尾相接才连成一条，中间断开就
      变成一串短横。间距改由每个链接自己的 `py-1` 提供。
    */
    <ul className="mt-3 max-h-[calc(100dvh-var(--site-header-h,3.5rem)-var(--subnav-h,0px)-7rem)] overflow-y-auto pl-3">
      {items.map((item, index) => {
        const active = item.id === activeId;
        const ancestors = ancestry[index] ?? [];

        /*
          到它自己这一级为止，每条一级缩进一格。二级一条、三级两条、四级三条。

          每一格都是一个撑满行高的空元素，`border-l` 画在它身上；行与行紧挨着，于是
          同一条线在多个条目之间是连起来的。
        */
        const rails = LEVELS.slice(0, item.level - 1);

        return (
          <li key={item.id} className="relative flex">
            {/*
              当前项的标记：列表左侧一条短线。布局动画让短线在条目之间滑动，
              而不是逐项闪变；位置只随条目高度变化，横坐标固定在同一列。
              减弱动效时短线直接落在目标条目上，不做位移动画。
            */}
            {active ? (
              reduceMotion ? (
                <span
                  aria-hidden
                  className="absolute -left-3 h-4 w-0.5 rounded-full bg-foreground/60"
                  style={{ top: "calc(50% - 0.5rem)" }}
                />
              ) : (
                <motion.span
                  aria-hidden
                  layoutId={layoutId}
                  className="absolute -left-3 h-4 w-0.5 rounded-full bg-foreground/60"
                  style={{ top: "calc(50% - 0.5rem)" }}
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                />
              )
            ) : null}
            {rails.map((level) => (
              <span
                key={level}
                aria-hidden
                className={cn(
                  RAIL_WIDTH,
                  "shrink-0",
                  /*
                    画线的两种情形：这一格是它自己那一级，或者是某个还开着的祖先级。
                    后者正是「二级的线穿过三级条目继续往下走」。
                  */
                  (level === item.level || ancestors.includes(level)) &&
                    "border-l border-border/70",
                )}
              />
            ))}

            <a
              href={`#${item.id}`}
              aria-current={active ? "location" : undefined}
              onClick={(event) => {
                /*
                  按住修饰键时不接管，整个交给浏览器。被挡在这里的正是最容易漏掉
                  的一条：Cmd/Ctrl+点击 = 在新标签页打开这个锚点。Shift 与 Alt 同理
                  （新窗口 / 下载）—— 四个键的判据集中在 `hasModifierKey` 里。

                  ⚠️ 这一条**不能靠读代码确认**：不按修饰键时两种分支看起来一样，
                  要真的按住 Cmd 点一次，看它是新开标签页还是原地缓动滚动。
                */
                if (hasModifierKey(event)) return;

                // 自己接管跳转，为的是那一段缓动动画 —— 见 `scrollToHeading`。
                event.preventDefault();
                scrollToHeading(item.id);
              }}
              /*
                链接**没有**内边距，文字紧挨着自己那一格的右边界，中间只隔着上一格。

                这一点是对齐的关键：加了内边距之后，文字会比它所在格的边界再往右一点，
                于是下一级那条线（画在下一格的左边界上）就与它错开了。去掉内边距之后，
                三档的位置是——二级文字在 1 格处、三级线在 1 格处、三级文字在 2 格处、
                四级线在 2 格处——每一级的线都正好落在上一级文字的左侧。
              */
              className={cn(
                "relative z-10 block py-1 text-sm leading-snug transition-colors",
                active
                  ? "font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {item.text}
            </a>
          </li>
        );
      })}
    </ul>
  );
});

/**
 * 阅读进度环。
 *
 * `stroke-dasharray` 取整圈周长、`stroke-dashoffset` 取「还没读的那部分」，于是环的缺口
 * 正好等于剩余进度。整圈从 12 点方向开始，所以外面套了一层 `-rotate-90`。
 */
function ProgressRing({ value }: { value: number }) {
  const clamped = Math.min(Math.max(value, 0), 1);
  const radius = (RING_SIZE - RING_STROKE) / 2;
  const circumference = 2 * Math.PI * radius;

  return (
    <span
      role="img"
      title={`已读 ${Math.round(clamped * 100)}%`}
      aria-label={`阅读进度 ${Math.round(clamped * 100)}%`}
      className="grid shrink-0 place-items-center"
      style={{ width: RING_SIZE, height: RING_SIZE }}
    >
      <svg
        width={RING_SIZE}
        height={RING_SIZE}
        viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
        className="-rotate-90"
      >
        <circle
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={radius}
          fill="none"
          stroke="var(--border)"
          strokeWidth={RING_STROKE}
        />
        <circle
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={radius}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={RING_STROKE}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
        />
      </svg>
    </span>
  );
}
