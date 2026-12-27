"use client";

import { XIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as React from "react";

import {
  getMonumentLockServerSnapshot,
  getMonumentLockSnapshot,
  subscribeMonumentLock,
} from "@/components/site/monument-effect";
import { EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * 纪念日提示。
 *
 * 展示样式由设置决定：banner 为页面顶部横幅区，capsule 为顶部居中的胶囊浮窗，
 * toast 为角落轻提示。三种形态共用同一份内容与关闭行为；关闭只在本次浏览内生效，
 * 不写库。
 *
 * 胶囊不自动消失，由用户手动关闭或继续停留；轻提示仍在一段时间后自动收起。
 * 出现与离场带一次「模糊下沉渐显」与「模糊消散渐隐」，见 `NOTICE_ENTER` 与
 * `NOTICE_EXIT`。
 *
 * 0 级锁屏期间胶囊不提供关闭：右侧关闭位临时让给剩余秒数，解锁后渐变回关闭按钮。
 */

type MonumentNoticeEntry = {
  id: string;
  title: string;
  message: string | null;
};

export type MonumentNoticeStyle = "capsule" | "toast" | "banner";

/** 各形态的自动消失时长（毫秒）。胶囊与横幅驻留，轻提示自动收起。 */
const AUTO_HIDE_MS: Record<MonumentNoticeStyle, number> = {
  capsule: 0,
  toast: 9_000,
  banner: 0,
};

/** 出现与消失时的模糊半径（px）。 */
const BLUR_PX = 10;

/*
 * 出现：从上方轻微下沉落位，同时由模糊转为清晰。
 * 离场：向上收一点并散成模糊。位移与缩放走弹簧，模糊与透明度走短缓动。
 */
const NOTICE_ENTER = {
  initial: { opacity: 0, y: -BLUR_PX, scale: 0.97, filter: `blur(${BLUR_PX}px)` },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    filter: "blur(0px)",
    transition: {
      y: { type: "spring" as const, stiffness: 300, damping: 28, mass: 0.9 },
      scale: { type: "spring" as const, stiffness: 300, damping: 28, mass: 0.9 },
      opacity: { duration: 0.24, ease: EASE.entrance },
      filter: { duration: 0.3, ease: EASE.entrance },
    },
  },
  exit: {
    opacity: 0,
    y: -8,
    scale: 0.97,
    filter: `blur(${BLUR_PX}px)`,
    transition: {
      duration: 0.22,
      ease: EASE.exit,
      opacity: { duration: 0.2, ease: EASE.exit },
      filter: { duration: 0.26, ease: EASE.exit },
    },
  },
};

/*
 * 减弱动效：只保留淡入淡出，不做位移、缩放与模糊。
 */
const NOTICE_ENTER_REDUCED = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.15, ease: EASE.standard } },
  exit: { opacity: 0, transition: { duration: 0.12, ease: EASE.standard } },
};

/** 一个条目的正文。标题与说明在同一行里按阅读顺序排开。 */
function NoticeEntryLines({
  entries,
  className,
  lineClassName,
}: {
  entries: readonly MonumentNoticeEntry[];
  className?: string;
  lineClassName?: string;
}) {
  return (
    <div className={className}>
      {entries.map((entry) => (
        <p key={entry.id} className={cn("text-sm leading-snug", lineClassName)}>
          <span className="font-medium">{entry.title}</span>
          {entry.message ? (
            <span className="ml-2 text-muted-foreground">{entry.message}</span>
          ) : null}
        </p>
      ))}
    </div>
  );
}

/** 关闭按钮。三种形态共用同一枚，尺寸随形态由调用方给出。 */
function NoticeCloseButton({
  onClick,
  className,
}: {
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="关闭纪念日提示"
      className={cn(
        "shrink-0 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        className,
      )}
    >
      <XIcon className="size-3.5" />
    </button>
  );
}

export function MonumentNotice({
  entries,
  style,
}: {
  entries: MonumentNoticeEntry[];
  style: MonumentNoticeStyle;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [hidden, setHidden] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const lock = React.useSyncExternalStore(
    subscribeMonumentLock,
    getMonumentLockSnapshot,
    getMonumentLockServerSnapshot,
  );

  const duration = AUTO_HIDE_MS[style];

  /*
   * 自动消失。悬停展开期间暂停计时，收起后重新计满；关闭之后不再启动。
   */
  React.useEffect(() => {
    if (duration === 0 || hidden || expanded) return;

    const timer = window.setTimeout(() => setHidden(true), duration);
    return () => window.clearTimeout(timer);
  }, [duration, hidden, expanded]);

  const dismiss = React.useCallback(() => setHidden(true), []);

  const motionState = reduceMotion ? NOTICE_ENTER_REDUCED : NOTICE_ENTER;

  const firstEntry = entries[0];

  if (!firstEntry) return null;

  if (style === "banner") {
    return (
      <AnimatePresence>
        {hidden ? null : (
          <motion.div
            key="monument-banner"
            {...motionState}
            className="relative flex items-center gap-3 border-b border-border/60 bg-muted/60 px-4 py-2 backdrop-blur-sm sm:px-6"
          >
            <NoticeEntryLines entries={entries} className="min-w-0 flex-1" />
            {lock.locked ? null : <NoticeCloseButton onClick={dismiss} />}
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  if (style === "toast") {
    return (
      <AnimatePresence>
        {hidden ? null : (
          <motion.div
            key="monument-toast"
            role="status"
            {...motionState}
            className="pointer-events-auto fixed bottom-4 right-4 z-40 flex max-w-sm items-start gap-3 rounded-xl border border-border/60 bg-popover/95 p-3 text-popover-foreground shadow-lg backdrop-blur sm:right-6"
          >
            <NoticeEntryLines
              entries={entries}
              className="min-w-0 flex-1 space-y-1"
            />
            {lock.locked ? null : <NoticeCloseButton onClick={dismiss} />}
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  const moreCount = entries.length - 1;

  /*
   * 顶部胶囊。默认只显示一个紧凑的单行：首条标题、剩余条数与关闭入口；悬停或
   * 键盘聚焦时向下展开全部条目。
   */
  return (
    <div className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4 monument-notice-top">
      <AnimatePresence>
        {hidden ? null : (
          <motion.div
            key="monument-capsule"
            role="status"
            {...motionState}
            className="pointer-events-auto"
          >
            {/*
             * 悬停展开、离开收起由容器统一判定；关闭按钮与条目都在容器内部，
             * 指针移过去时容器仍处于悬停状态，不会在点击前收回。
             */}
            <div
              data-expanded={expanded ? "true" : "false"}
              className="monument-capsule relative overflow-hidden rounded-full border border-border/60 bg-popover/90 text-popover-foreground shadow-lg backdrop-blur-xl"
              onMouseEnter={() => setExpanded(true)}
              onMouseLeave={() => setExpanded(false)}
              onFocusCapture={() => setExpanded(true)}
              onBlurCapture={(event) => {
                const next = event.relatedTarget;
                if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
                  setExpanded(false);
                }
              }}
            >
              {/*
               * 基础宽度与厚度：宽度取视口与固定上限之间的较小值，并给一个最小
               * 宽度下限，避免短标题把胶囊压成一根窄条；高度由内边距与最小高度
               * 共同保证，读起来是一枚厚实的胶囊而不是一行细条。
               */}
              <div className="relative z-10 flex min-h-11 w-[min(88vw,20rem)] min-w-60 items-center gap-2.5 px-4 py-2.5">
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full bg-primary"
                />
                <p className="min-w-0 flex-1 truncate text-sm font-medium">
                  {firstEntry.title}
                </p>
                {moreCount > 0 ? (
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] leading-none text-muted-foreground">
                    +{moreCount}
                  </span>
                ) : null}
                {/*
                 * 关闭位：正常显示关闭按钮；0 级锁屏期间换成剩余秒数，读秒结束
                 * 后两者交叉渐变，位置与尺寸保持一致，因此看起来是同一枚控件
                 * 从读数变为关闭按钮。
                 */}
                <span className="relative -mr-1.5 grid size-7 shrink-0 place-items-center">
                  <AnimatePresence initial={false}>
                    {lock.locked ? (
                      <motion.span
                        key="countdown"
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        transition={{ duration: 0.18, ease: EASE.standard }}
                        aria-hidden
                        className="absolute inset-0 grid place-items-center rounded-full bg-foreground text-[11px] font-semibold leading-none tabular-nums text-background"
                      >
                        {lock.remaining}
                      </motion.span>
                    ) : (
                      <motion.span
                        key="close"
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        transition={{ duration: 0.24, ease: EASE.standard }}
                        className="absolute inset-0 grid place-items-center"
                      >
                        <NoticeCloseButton onClick={dismiss} />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </span>
              </div>

              <AnimatePresence initial={false}>
                {expanded ? (
                  <motion.div
                    key="monument-capsule-detail"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : {
                            height: {
                              type: "spring",
                              stiffness: 320,
                              damping: 32,
                              mass: 0.9,
                            },
                            opacity: { duration: 0.16, ease: EASE.standard },
                          }
                    }
                    className="relative z-10 overflow-hidden"
                  >
                    <div className="border-t border-border/50 px-4 py-2.5">
                      <NoticeEntryLines
                        entries={entries}
                        className="space-y-1.5"
                        lineClassName="text-xs"
                      />
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
