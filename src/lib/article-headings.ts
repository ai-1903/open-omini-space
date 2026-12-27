"use client";

import * as React from "react";

import { scrollToY } from "@/lib/scroll";

/**
 * 文章标题的收集、定位与高亮状态。
 *
 * 文章页的侧栏目录与窄屏三级导航读同一份标题清单。收集规则、当前小节判据与跳转落点
 * 集中在模块里，两个入口的序号、高亮和落点才会一致；界面层只负责怎么画。
 */

export type TocItem = { id: string; text: string; level: 2 | 3 | 4 };

/** 目录默认收的层级。顺序即缩进顺序，第二级在最左。 */
export const TOC_LEVELS = [2, 3, 4] as const;

/**
 * 判定当前读入哪一节的线，位置在视口顶部向下 120px 处。
 *
 * 正文标题带 scroll-mt-20（5rem = 80px），跳转后标题停在 80px 处；阅读线位于落点
 * 下方一点，跳转目标节因此立刻成为高亮项，不会停在上一节。
 */
export const READ_LINE = 120;

/** 跳转后标题停在离视口顶部多远。与正文标题上的 scroll-mt-20 是同一个数。 */
const HEADING_OFFSET = 80;

/** 首屏收集延后，给分段入场留出时间。 */
const ENTRY_SETTLE_MS = 460;

type TocSnapshot = {
  items: readonly TocItem[];
  activeId: string | null;
  /** 0 到 1。 */
  progress: number;
};

const EMPTY_SNAPSHOT: TocSnapshot = { items: [], activeId: null, progress: 0 };

/**
 * 目录的状态。
 *
 * 每次变化换一个新快照对象，无变化时返回同一个：useSyncExternalStore 按引用比较
 * 判断要不要重渲染，每次造新对象都会陷入无限重渲染。
 */
function createTocStore() {
  let snapshot: TocSnapshot = EMPTY_SNAPSHOT;
  const listeners = new Set<() => void>();

  const emit = (patch: Partial<TocSnapshot>) => {
    const next = { ...snapshot, ...patch };

    if (
      next.items === snapshot.items &&
      next.activeId === snapshot.activeId &&
      next.progress === snapshot.progress
    ) {
      return;
    }

    snapshot = next;
    for (const listener of listeners) listener();
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => EMPTY_SNAPSHOT,
    setItems: (items: TocItem[]) => emit({ items }),
    setReading: (activeId: string | null, progress: number) =>
      emit({ activeId, progress }),
  };
}

/**
 * 由标题文字造一个锚点 id。
 *
 * 保留中文与字母数字，其余压成连字符。正则带 u 标志，否则中文会被抹掉，
 * 全站小节 id 一起退化成 section、section-2 之类。
 */
function slugifyHeading(text: string): string {
  const base = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}-]/gu, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");

  return base === "" ? "section" : base;
}

/**
 * 收出正文里的标题，并补上锚点 id。
 *
 * 返回元素本身而不只是数据：滚动时每帧都要量元素在视口里的位置，再查一次选择器
 * 属于白费。
 *
 * 锚点由正文渲染器补：渲染器 sanitize 之后标题不带 id，重名时加编号而不是覆盖，
 * 否则同一篇里的重复小标题会让后一个锚点跳错位置。
 */
export function collectHeadings(
  content: HTMLElement,
  levels: readonly (2 | 3 | 4)[] = TOC_LEVELS,
): { el: HTMLElement; item: TocItem }[] {
  const selector = levels.map((level) => `h${level}`).join(", ");
  const used = new Set<string>();
  const collected: { el: HTMLElement; item: TocItem }[] = [];

  for (const el of content.querySelectorAll<HTMLElement>(selector)) {
    const text = (el.textContent ?? "").trim();
    if (text === "") continue;

    if (!el.id) {
      const slug = slugifyHeading(text);
      let candidate = slug;
      let suffix = 1;
      while (used.has(candidate)) {
        suffix += 1;
        candidate = `${slug}-${suffix}`;
      }
      el.id = candidate;
    }
    used.add(el.id);

    collected.push({
      el,
      item: {
        id: el.id,
        text,
        level: el.tagName === "H2" ? 2 : el.tagName === "H3" ? 3 : 4,
      },
    });
  }

  return collected;
}

/**
 * 滚到某个标题。
 *
 * 落点自行计算，不交给 CSS 的 scroll-margin：HEADING_OFFSET 与正文标题的
 * scroll-mt-20 是同一个数，写在代码里便于核对。
 *
 * 曲线、时长与减弱动效判据在 lib/scroll.ts；二级导航的评论入口走同一个函数，
 * 同一页的两种跳转因此手感一致。
 */
export function scrollToHeading(id: string) {
  const target = document.getElementById(id);
  if (!target) return;

  // 立刻写进地址栏：动画期间 URL 就该是新的，也让人能直接复制该节的链接。
  // 用 replaceState 而不是给 location.hash 赋值，后者会立刻触发一次原生跳转。
  window.history.replaceState(null, "", `#${id}`);

  scrollToY(target.getBoundingClientRect().top + window.scrollY - HEADING_OFFSET);
}

/**
 * 读正文标题，并跟随滚动更新当前小节与阅读进度。
 *
 * 收集放在 effect 里，因为标题来自渲染后的 DOM。store 经 useSyncExternalStore
 * 暴露快照：服务端无 DOM，getServerSnapshot 返回固定空快照，水合因此一致；
 * React 在水合之后重新读一次客户端快照，标题随后出现。
 */
export function useArticleTocState({
  contentSelector,
  levels = TOC_LEVELS,
  settleMs = ENTRY_SETTLE_MS,
}: {
  /** 从哪个容器里读标题。文章页与页面模板各有一个标记。 */
  contentSelector: string;
  /** 收哪几级标题。窄屏三级导航只收两级。 */
  levels?: readonly (2 | 3 | 4)[];
  /** 首屏收集的延后。 */
  settleMs?: number;
}): TocSnapshot {
  const [store] = React.useState(createTocStore);

  const snapshot = React.useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );

  React.useEffect(() => {
    let cancelled = false;
    let timer = 0;
    let cleanup: (() => void) | undefined;

    const collect = () => {
      const content = document.querySelector<HTMLElement>(contentSelector);
      if (cancelled || !content) return;

      const headings = collectHeadings(content, levels);
      if (headings.length === 0) return;

      // 更新外部系统，不是 setState，属于该 effect 的职责。
      store.setItems(headings.map((entry) => entry.item));

      /*
        滚动与尺寸变化走同一条更新，并且用 rAF 合并。

        滚动事件在一帧里可触发多次，每次都要读 getBoundingClientRect，每次都是
        一次强制布局。合并到每帧一次，读的次数就从滚动次数降到帧数。
      */
      let frame = 0;

      const measure = () => {
        frame = 0;

        /*
          当前小节 = 最后一个已经越过阅读线的标题。

          比 IntersectionObserver 更适合此处：观察者回答的是元素在不在视口里，
          而目录要高亮的是读者正处在哪个小节；小节很长时标题早已滚出视口顶部，
          读者仍在该节内。用一条线判断，语义正好对得上。
        */
        let current: string | null = null;
        for (const { el, item } of headings) {
          if (el.getBoundingClientRect().top <= READ_LINE) current = item.id;
          else break;
        }

        /*
          阅读进度 = 正文里已经越过阅读线的部分占全文高度的比例。

          用越过阅读线而不是滚动距离：滚动距离与正文字数无关，同样滚 500px，
          长文才读了开头，短文已经读完。以正文自身高度作分母，进度才对应
          读了全文的多少。正文比一屏还短时高度为 0，直接算读完。
        */
        const height = content.offsetHeight;
        const read =
          height === 0
            ? 1
            : Math.min(
                Math.max(READ_LINE - content.getBoundingClientRect().top, 0),
                height,
              ) / height;

        store.setReading(current, read);
      };

      const schedule = () => {
        if (frame === 0) frame = window.requestAnimationFrame(measure);
      };

      schedule();
      window.addEventListener("scroll", schedule, { passive: true });
      window.addEventListener("resize", schedule);

      cleanup = () => {
        window.removeEventListener("scroll", schedule);
        window.removeEventListener("resize", schedule);
        if (frame !== 0) window.cancelAnimationFrame(frame);
      };
    };

    timer = window.setTimeout(collect, settleMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      cleanup?.();
    };
  }, [store, contentSelector, levels, settleMs]);

  return snapshot;
}
