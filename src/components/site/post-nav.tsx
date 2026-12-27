"use client";

import { EyeIcon } from "lucide-react";
import * as React from "react";

import { CommentJump } from "@/components/site/comment-jump";
import { LikeButton } from "@/components/site/like-button";
import { ReadingFontPicker } from "./reading-font-picker";
import type { LikeTarget } from "@/lib/services/likes";
import { cn } from "@/lib/utils";

/**
 * 文章与随笔详情页顶部的二级导航栏。
 *
 * 为什么另起一条：一级菜单栏是站点级的入口（去哪里），本组件是当前篇目的入口
 * （读到哪里、有什么反应、字族合不合适）。两种读者处境要的东西不同，合成一条两边
 * 都别扭。参照是 space.icerya.com 的产品页，同样是上下两条。
 *
 * 本组件不受后台的滚动行为设置影响，始终吸顶。判据是读者已经读进当前篇目了：读到一半
 * 要跳到评论区，导航不在手边就得先滚回页面顶部。一级菜单栏在文章页与随笔页反过来，
 * 始终不吸顶（见 site-shell.tsx）。
 *
 * 底色与分割线由 globals.css 的 [data-nav-sub] 一组规则驱动。随滚动位置过渡：
 * 顶部时底色与页底同色、分割线只有版心宽；吸住后底色亮一档、分割线拉通屏幕。
 * 两个状态都走滚动时间线，无脚本参与。
 *
 * 高度取自 --subnav-h，与文章页右侧目录的定位偏移同源。固定一行、不折行：标题
 * truncate，字族选择在窄屏收起。
 *
 * 标题显隐（titleFusion）只给文章页开启：第一屏正文里的 h1 承担标题，导航左侧标题
 * 位先留空；当 h1 被滚动到二级导航底边之后（正文标题完全让位），导航标题再上浮渐显；
 * 向上滚回、h1 重新露出时反向收起。h1 本身不参与任何位移，只随页面自然滚出。随笔页
 * 不开，导航标题始终显示。
 */

export type PostNavLike = {
  target: LikeTarget;
  /** 访问者是否赞过。由服务端用 likedByViewer() 取好。 */
  initialLiked: boolean;
  initialCount: number;
};

/**
 * 阈值附近的回差。停在临界线上时，避免导航标题跟着一两个像素的滚动反复闪。
 */
const REVEAL_HYSTERESIS = 8;

type NavTitleRevealOptions = {
  enabled: boolean;
  navRef: React.RefObject<HTMLDivElement | null>;
  titleRef: React.RefObject<HTMLSpanElement | null>;
};

/**
 * 二级导航标题的滚动显隐。
 *
 * 只在越过阈值时切换一个 data 属性，过渡本身交给 CSS（globals.css 的
 * `.subnav-title-fusion`）：时长、曲线与减弱动效的处置集中在该处，本组件不写任何
 * 内联样式。滚动因此不再逐帧触发 React 重渲染，h1 也不再被脚本移动。
 *
 * 阈值取正文标题文字的下边缘越过二级导航吸住后的底边之刻：此时 h1 刚被导航完全
 * 盖住，导航标题接替出现，两者不会同屏重影。h1 是居中文本，元素本身占满版心，
 * 直接取元素框会把左右留白算进去，因此用 Range 取文字外框。
 *
 * 导航吸住后的底边按「粘住位置 + 元素高度」计算，不取当前视口矩形：标题接近导航时
 * 导航必定已经吸住，按视口矩形写会让判据依赖运行时是否处于吸住区间。
 */
function useNavTitleReveal({
  enabled,
  navRef,
  titleRef,
}: NavTitleRevealOptions) {
  React.useEffect(() => {
    if (!enabled) return;

    const nav = navRef.current;
    const slot = titleRef.current;
    const heading = document.querySelector<HTMLElement>("[data-article-title]");

    if (nav === null || slot === null || heading === null) return;

    /** 标题文字下边缘的文档坐标。 */
    let titleBottomInDocument = Number.POSITIVE_INFINITY;
    /** 二级导航吸住之后，底边距视口顶部的距离。 */
    let navBottomInViewport = 0;
    let shown = false;

    const measure = () => {
      const range = document.createRange();
      range.selectNodeContents(heading);

      const textRect = range.getBoundingClientRect();
      const stickyTop = Number.parseFloat(getComputedStyle(nav).top) || 0;

      titleBottomInDocument = textRect.bottom + window.scrollY;
      navBottomInViewport = stickyTop + nav.offsetHeight;
    };

    const sync = () => {
      const threshold = titleBottomInDocument - navBottomInViewport;
      const next = shown
        ? window.scrollY > threshold - REVEAL_HYSTERESIS
        : window.scrollY > threshold;

      if (next === shown) return;

      shown = next;
      slot.toggleAttribute("data-nav-title-shown", next);
    };

    const remeasure = () => {
      measure();
      sync();
    };

    remeasure();

    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", remeasure);
    /* 入场动画给 h1 加了 10px 的位移，落定之前量到的坐标会偏高；动画结束补量一次。 */
    heading.addEventListener("animationend", remeasure);

    /*
      首帧量到的位置可能早于页头提示条、字体等上方内容落定：上方内容一变，标题的
      文档坐标整体平移，阈值就会偏。等两帧让布局稳定后再量一次，同时盯住 article 与
      body 的尺寸变化（上方插入元素会改变整体高度）。
    */
    let settleFrame = window.requestAnimationFrame(() => {
      settleFrame = window.requestAnimationFrame(remeasure);
    });

    const article = heading.closest("article");
    const observer = article === null ? null : new ResizeObserver(remeasure);
    if (observer !== null && article !== null) observer.observe(article);
    const bodyObserver = new ResizeObserver(remeasure);
    bodyObserver.observe(document.body);

    const fonts = document.fonts;
    const onFontsReady = () => {
      remeasure();
    };
    void fonts?.ready.then(onFontsReady);

    return () => {
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", remeasure);
      heading.removeEventListener("animationend", remeasure);
      observer?.disconnect();
      bodyObserver.disconnect();
      if (settleFrame !== 0) window.cancelAnimationFrame(settleFrame);
      slot.removeAttribute("data-nav-title-shown");
    };
  }, [enabled, navRef, titleRef]);
}

export function PostNav({
  title,
  viewCount,
  like,
  commentCount,
  containerClassName = "max-w-[60.5rem]",
  titleFusion = false,
}: {
  title: string;
  /** 浏览量。文章与随笔的详情契约都出去该项。 */
  viewCount: number;
  like: PostNavLike;
  /** 评论数。文章与随笔都有评论区，用各自的计数函数取好。 */
  commentCount: number;
  /**
   * 内层栏的宽度类。
   *
   * 默认 60.5rem，与文章页正文栏一致 —— 顶部的分割线与正文左右两端对齐。随笔页的
   * 正文栏是 48rem，从外面传，否则分割线会比正文宽出一截。
   */
  containerClassName?: string;
  /** 是否启用导航标题的滚动显隐。只有文章页传 true。 */
  titleFusion?: boolean;
}) {
  const navRef = React.useRef<HTMLDivElement | null>(null);
  const titleRef = React.useRef<HTMLSpanElement | null>(null);

  useNavTitleReveal({ enabled: titleFusion, navRef, titleRef });

  return (
    <div
      ref={navRef}
      data-nav-sub
      className="sticky top-0 z-40 backdrop-blur-xl"
    >
      <div
        data-nav-sub-line
        className={cn(
          "mx-auto flex h-(--subnav-h) w-full items-center gap-4 px-4 sm:px-6",
          containerClassName,
        )}
      >
        <span
          ref={titleRef}
          /*
            文章页初始不可见（`.subnav-title-fusion`，由脚本越过阈值后写
            `data-nav-title-shown`）；随笔页保持原样、始终显示。
            `aria-hidden` 避免与正文唯一的 h1 重复播报。
          */
          aria-hidden={titleFusion ? true : undefined}
          className={cn(
            "min-w-0 flex-1 truncate text-[17px] font-medium",
            titleFusion && "subnav-title-fusion",
          )}
        >
          {title}
        </span>

        <span className="flex shrink-0 items-center gap-3">
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <EyeIcon className="size-3.5 shrink-0" aria-hidden />
            {viewCount}
          </span>

          {/*
            `inline-flex items-center` 不能省：旁边几格都是 flex 盒，而一行里 flex 盒
            与普通行盒的基线算法不同 —— 普通 span 包着的话，心与数字会比邻居低一点点。
          */}
          <span className="inline-flex items-center text-[11px]">
            <LikeButton
              target={like.target}
              initialLiked={like.initialLiked}
              initialCount={like.initialCount}
            />
          </span>

          <CommentJump count={commentCount} />

          {/*
            字族选择在窄屏收起：四个按钮加三个计数放不进一行，而折行会让固定高度失效。
            阅读偏好不是窄屏上的首要去处，正文本身要紧。
          */}
          <span className="hidden sm:flex">
            <ReadingFontPicker />
          </span>
        </span>
      </div>
    </div>
  );
}
