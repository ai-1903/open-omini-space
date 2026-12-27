"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * iOS 滚轮选择器。
 *
 * 滚动交给原生 `overflow-y-auto` + CSS `scroll-snap`：惯性、触摸手感与吸附均为浏览器
 * 行为，组件不计算速度。滚动过程中只做两件事：按离中心的距离给每行加透视/缩放，
 * 停止后把最近的一行报给调用方。
 *
 * 吸附点与中心带都是 44px：上下各留 `(height - 44) / 2` 的内边距，于是第一项与最后
 * 一项也能滚到正中，不用顶着边缘。
 *
 * 键盘：容器是 listbox，Up/Down 换一项、PageUp/PageDown 换五档、Home/End 到两端。
 * 点击任意一行会让该行滚到中心。
 *
 * 减弱动效：关闭透视与平滑滚动，仍保留吸附（位置语义不变，只是不演）。
 */

export type WheelPickerOption<T extends string = string> = {
  value: T;
  label: string;
  disabled?: boolean;
};

/** 中心行高，与 CSS 里的 `--wheel-picker-item-height` 保持一致。 */
const ITEM_HEIGHT = 44;

/** 滚动停止后多久确认选中。要大于一次触摸抽动的间隔，又不能让选择显得迟滞。 */
const SETTLE_DELAY = 140;

const REDUCE_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCE_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getReducedMotion() {
  return window.matchMedia(REDUCE_MOTION_QUERY).matches;
}

function getServerReducedMotion() {
  return false;
}

/** 订阅系统「减少动态效果」；SSR 时按不减少处理，水合后取真实值。 */
function usePrefersReducedMotion(): boolean {
  return React.useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotion,
    getServerReducedMotion,
  );
}

export function WheelPicker<T extends string = string>({
  value,
  onChange,
  options,
  ariaLabel,
  height = ITEM_HEIGHT * 5,
  disabled = false,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly WheelPickerOption<T>[];
  /** 无障碍名称，例如「评价」。 */
  ariaLabel: string;
  /** 可视高度，默认 5 行（220px）；中心行固定 44px。 */
  height?: number;
  disabled?: boolean;
  className?: string;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const [scrollOffset, setScrollOffset] = React.useState(
    selectedIndex * ITEM_HEIGHT,
  );
  const settleTimer = React.useRef<number | null>(null);
  const programmaticScroll = React.useRef(false);
  const programmaticTimer = React.useRef<number | null>(null);

  const enabledIndexes = options
    .map((option, index) => (option.disabled ? -1 : index))
    .filter((index) => index >= 0);
  const pageSize = Math.max(1, Math.round(height / ITEM_HEIGHT));

  /** 从 index 出发走 step 个可用项（跳过禁用项）。 */
  function stepIndex(from: number, step: number): number {
    if (enabledIndexes.length === 0) return from;

    const current = enabledIndexes.indexOf(from);
    const base = current >= 0 ? current : 0;
    return enabledIndexes[
      Math.min(Math.max(base + step, 0), enabledIndexes.length - 1)
    ];
  }

  function settleAt(nextOffset: number) {
    const nextIndex = Math.min(
      Math.max(Math.round(nextOffset / ITEM_HEIGHT), 0),
      options.length - 1,
    );
    const option = options[nextIndex];

    if (option !== undefined && nextIndex !== selectedIndex) {
      onChange(option.value);
    }
  }

  function clearProgrammaticScroll() {
    if (programmaticTimer.current !== null) {
      window.clearTimeout(programmaticTimer.current);
      programmaticTimer.current = null;
    }
    programmaticScroll.current = false;
  }

  function jumpTo(index: number, focusViewport = false) {
    const viewport = viewportRef.current;
    const option = options[index];
    if (viewport === null || option === undefined || option.disabled) return;

    onChange(option.value);
    const top = index * ITEM_HEIGHT;

    programmaticScroll.current = true;
    if (reduceMotion) {
      viewport.scrollTop = top;
      setScrollOffset(top);
      clearProgrammaticScroll();
    } else {
      viewport.scrollTo({ top, behavior: "smooth" });
      setScrollOffset(top);
      if (programmaticTimer.current !== null) {
        window.clearTimeout(programmaticTimer.current);
      }
      programmaticTimer.current = window.setTimeout(
        clearProgrammaticScroll,
        450,
      );
    }

    if (focusViewport) viewport.focus({ preventScroll: true });
  }

  /*
    外部 value 变化（包括首屏）把滚轮同步到对应行。
    首屏必须在绘制前落位，否则会先看到列表顶端再跳一下。
  */
  React.useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    /*
      点击或键盘已发起平滑滚动，此处不要用 auto 改为瞬移。
      外部 value 变化不带 programmatic 标记，仍在绘制前落位。
    */
    if (programmaticScroll.current) {
      setScrollOffset(selectedIndex * ITEM_HEIGHT);
      return;
    }

    const top = selectedIndex * ITEM_HEIGHT;
    if (Math.abs(viewport.scrollTop - top) < 1) {
      setScrollOffset(top);
      return;
    }

    programmaticScroll.current = true;
    viewport.scrollTo({ top, behavior: "auto" });
    setScrollOffset(top);
    clearProgrammaticScroll();
  }, [selectedIndex]);

  React.useEffect(() => {
    return () => {
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
      if (programmaticTimer.current !== null) {
        window.clearTimeout(programmaticTimer.current);
      }
    };
  }, []);

  function onScroll(event: React.UIEvent<HTMLDivElement>) {
    const offset = event.currentTarget.scrollTop;
    setScrollOffset(offset);

    if (programmaticScroll.current) return;

    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      settleAt(viewportRef.current?.scrollTop ?? offset);
    }, SETTLE_DELAY);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (disabled || options.length === 0) return;

    let next: number | null = null;

    if (event.key === "ArrowDown") next = stepIndex(selectedIndex, 1);
    else if (event.key === "ArrowUp") next = stepIndex(selectedIndex, -1);
    else if (event.key === "PageDown")
      next = stepIndex(selectedIndex, pageSize);
    else if (event.key === "PageUp")
      next = stepIndex(selectedIndex, -pageSize);
    else if (event.key === "Home") next = enabledIndexes[0] ?? 0;
    else if (event.key === "End")
      next = enabledIndexes[enabledIndexes.length - 1] ?? options.length - 1;

    if (next === null) return;

    event.preventDefault();
    jumpTo(next);
  }

  const center = scrollOffset + height / 2;
  const padding = Math.max(0, (height - ITEM_HEIGHT) / 2);

  return (
    <div
      className={cn("wheel-picker relative", className)}
      style={{ height }}
      data-disabled={disabled || undefined}
    >
      <div aria-hidden className="wheel-picker__band" />

      <div
        ref={viewportRef}
        role="listbox"
        aria-label={ariaLabel}
        aria-activedescendant={
          options[selectedIndex]
            ? `wheel-option-${selectedIndex}`
            : undefined
        }
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : 0}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        className="wheel-picker__viewport relative z-10 h-full overflow-y-auto focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <div style={{ paddingBlock: padding }}>
          {options.map((option, index) => {
            const active = index === selectedIndex;
            const distance = (index * ITEM_HEIGHT + padding - center) / ITEM_HEIGHT;
            const clamped = Math.max(-2, Math.min(2, distance));
            const scale = reduceMotion ? 1 : 1 - Math.abs(clamped) * 0.07;
            const opacity = reduceMotion ? 1 : 1 - Math.abs(clamped) * 0.28;
            const rotate = reduceMotion ? 0 : clamped * -16;

            return (
              <div
                key={option.value}
                id={`wheel-option-${index}`}
                role="option"
                aria-selected={active}
                aria-disabled={option.disabled || undefined}
                onClick={() => jumpTo(index, true)}
                className={cn(
                  "wheel-picker__row snap-center",
                  active && "wheel-picker__row-active",
                  option.disabled && "wheel-picker__row-disabled",
                )}
                style={
                  reduceMotion
                    ? undefined
                    : {
                        transform: `perspective(600px) rotateX(${rotate}deg) scale(${scale})`,
                        opacity,
                      }
                }
              >
                {option.label}
              </div>
            );
          })}
        </div>
      </div>

      <div aria-hidden className="wheel-picker__mask wheel-picker__mask-top" />
      <div
        aria-hidden
        className="wheel-picker__mask wheel-picker__mask-bottom"
      />
    </div>
  );
}
