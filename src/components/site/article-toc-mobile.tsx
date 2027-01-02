"use client";

import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as React from "react";

import {
  scrollToHeading,
  useArticleTocState,
  type TocItem,
} from "@/lib/article-headings";
import { EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * 文章页窄屏的三级导航。
 *
 * 二级导航下面是一条当前小节的窄栏：左侧序号与标题，右侧展开按钮。目录面板浮在正文
 * 之上，不占文档流，因此展开与收起都不会推动正文。宽屏由右侧固定目录承担同样职责，
 * 两处读同一份标题清单。
 *
 * 窄屏只列两级：二级为章，三级为节。更深的层级由宽屏目录负责，窄屏上会挤成一条
 * 读不出来的缩进。
 */

const CONTENT_SELECTOR = "[data-article-content]";

/** 窄屏只收二级与三级。 */
const MOBILE_LEVELS = [2, 3] as const;

/** 目录面板的 id，供展开按钮的 aria-controls 引用。 */
const PANEL_ID = "article-toc-mobile-panel";

type Section = {
  item: TocItem;
  /** 二级标题在整篇里的序号，从 0 起。 */
  index: number;
  /** 该章下的三级标题。 */
  children: TocItem[];
};

/**
 * 把线性标题清单折成章与节。
 *
 * 第一个二级标题之前的孤立三级标题不进入目录：无章可依附，序号也编不出来。
 */
function buildSections(items: readonly TocItem[]): Section[] {
  const sections: Section[] = [];

  for (const item of items) {
    if (item.level === 2) {
      sections.push({ item, index: sections.length, children: [] });
      continue;
    }

    const current = sections[sections.length - 1];
    if (current === undefined) continue;

    current.children.push(item);
  }

  return sections;
}

/** 两位序号，01 到 99。 */
function padIndex(value: number): string {
  return String(value).padStart(2, "0");
}

function useMobileTocInComments(): boolean {
  const [inComments, setInComments] = React.useState(false);

  React.useEffect(() => {
    let rafId = 0;

    const evaluate = () => {
      rafId = 0;
      const commentsEl = document.getElementById("comments");
      if (!commentsEl) {
        setInComments(false);
        return;
      }
      const rect = commentsEl.getBoundingClientRect();
      setInComments(rect.top <= window.innerHeight * 0.45);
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
    };
  }, []);

  return inComments;
}

export function ArticleTocMobile() {
  const { items, activeId, progress } = useArticleTocState({
    contentSelector: CONTENT_SELECTOR,
    levels: MOBILE_LEVELS,
  });
  const inComments = useMobileTocInComments();
  const reduceMotion = useReducedMotion() ?? false;

  const sections = React.useMemo(() => buildSections(items), [items]);
  const visible = progress > 0 && sections.length > 0 && !inComments;

  /*
    进入正文之后才出现，回到页头或滚入评论区时渐变收起。
  */
  return (
    <AnimatePresence>
      {visible ? (
        <MobileTocBar
          key="mobile-toc-bar"
          sections={sections}
          activeId={activeId}
          reduceMotion={reduceMotion}
        />
      ) : null}
    </AnimatePresence>
  );
}

function MobileTocBar({
  sections,
  activeId,
  reduceMotion,
}: {
  sections: readonly Section[];
  activeId: string | null;
  reduceMotion: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const rootRef = React.useRef<HTMLElement | null>(null);

  /*
    当前章：高亮标题属于某一章时取该章；标题早于全部章时取第一章。滚动时只更新
    窄栏与面板的高亮，不重建面板。
  */
  const activeSectionIndex = React.useMemo(() => {
    if (activeId === null) return 0;

    const index = sections.findIndex(
      (section) =>
        section.item.id === activeId ||
        section.children.some((child) => child.id === activeId),
    );

    return index === -1 ? 0 : index;
  }, [sections, activeId]);

  const activeSection = sections[activeSectionIndex] ?? sections[0];

  /*
    面板打开时注册两个全局监听：点面板外关闭，按 esc 关闭。关闭后立刻摘除监听，
    不留在文档上。
  */
  React.useEffect(() => {
    if (!open) return;

    const closeOnOutside = (event: PointerEvent) => {
      const root = rootRef.current;
      if (
        root !== null &&
        event.target instanceof Node &&
        root.contains(event.target)
      ) {
        return;
      }
      setOpen(false);
    };

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  if (activeSection === undefined) return null;

  const jump = (id: string) => {
    scrollToHeading(id);
    setOpen(false);
  };

  const toggleSection = (id: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <motion.nav
      ref={rootRef}
      aria-label="文章小节"
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
      transition={{
        duration: reduceMotion ? 0.15 : 0.22,
        ease: EASE.standard,
      }}
      className="fixed inset-x-0 z-30 md:hidden"
      style={{
        top: "calc(var(--activation-banner-h,0px) + var(--subnav-h,0px))",
      }}
    >
      <div className="border-b border-border/70 bg-background/95 backdrop-blur-xl">
        <div className="flex h-11 items-center gap-2 pr-2 pl-4">
          <span className="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
            {padIndex(activeSection.index + 1)}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] text-foreground/90">
            {activeSection.item.text}
          </span>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={PANEL_ID}
            aria-label={open ? "收起目录" : "展开目录"}
            onClick={() => setOpen((previous) => !previous)}
            className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ChevronDown
              className={cn(
                "size-4 transition-transform duration-(--duration-base) ease-standard",
                open && "rotate-180",
              )}
              aria-hidden
            />
          </button>
        </div>
      </div>

      {open ? (
        <div
          id={PANEL_ID}
          className="absolute inset-x-0 top-full max-h-[70dvh] overflow-y-auto border-b border-border/70 bg-background/95 shadow-lg backdrop-blur-xl"
        >
          <ul className="py-1">
            {sections.map((section) => {
              const sectionActive = activeSectionIndex === section.index;
              const hasChildren = section.children.length > 0;
              const sectionExpanded = expanded.has(section.item.id);

              return (
                <li key={section.item.id}>
                  <div className="flex items-center gap-1 pr-2">
                    <button
                      type="button"
                      onClick={() => jump(section.item.id)}
                      aria-current={
                        section.item.id === activeId ? "location" : undefined
                      }
                      className={cn(
                        "flex h-11 min-w-0 flex-1 items-center gap-3 rounded-lg pl-4 text-left",
                        sectionActive ? "text-foreground" : "text-foreground/70",
                      )}
                    >
                      <span className="w-4 shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
                        {padIndex(section.index + 1)}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-sm",
                          sectionActive && "font-medium",
                        )}
                      >
                        {section.item.text}
                      </span>
                    </button>

                    {hasChildren ? (
                      <button
                        type="button"
                        aria-expanded={sectionExpanded}
                        aria-label={
                          sectionExpanded ? "收起三级标题" : "展开三级标题"
                        }
                        onClick={() => toggleSection(section.item.id)}
                        className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <ChevronDown
                          className={cn(
                            "size-3.5 transition-transform duration-(--duration-base) ease-standard",
                            sectionExpanded && "rotate-180",
                          )}
                          aria-hidden
                        />
                      </button>
                    ) : null}
                  </div>

                  {hasChildren && sectionExpanded ? (
                    <ul className="pb-1">
                      {section.children.map((child, childIndex) => {
                        const childActive = child.id === activeId;

                        return (
                          <li key={child.id}>
                            <button
                              type="button"
                              onClick={() => jump(child.id)}
                              aria-current={
                                childActive ? "location" : undefined
                              }
                              className={cn(
                                "flex h-9 w-full items-center gap-2 pr-4 pl-12 text-left text-[13px]",
                                childActive
                                  ? "font-medium text-foreground"
                                  : "text-muted-foreground",
                              )}
                            >
                              <span className="w-6 shrink-0 text-[11px] tabular-nums text-muted-foreground/80">
                                {section.index + 1}.{childIndex + 1}
                              </span>
                              <span className="min-w-0 flex-1 truncate">
                                {child.text}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </motion.nav>
  );
}
