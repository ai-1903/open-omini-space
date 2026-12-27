"use client";

import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as React from "react";

import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

/**
 * 移动端底部抽屉（iOS UISheetPresentationController 风格）。
 *
 * 只在 `<md` 渲染；桌面调用方保持原有布局。遮罩淡入、面板自下而上弹簧入场，
 * 减弱动效只淡入。内容可滚动，打开时锁 body 滚动；点击遮罩 / Esc / 左上角关闭，
 * 右上角高亮胶囊按钮确认后收起。
 */

export type MobileSheetConfirm = {
  label: string;
  icon?: React.ReactNode;
  onConfirm?: () => void;
  disabled?: boolean;
};

export type MobileSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  /** 右上角高亮胶囊。省略则不渲染确认按钮。 */
  confirm?: MobileSheetConfirm;
  /** 左上角关闭按钮的无障碍名称。 */
  cancelLabel?: string;
  onCancel?: () => void;
  ariaLabel?: string;
  children: React.ReactNode;
  className?: string;
};

/** 桌面断点与 Tailwind `md` 一致。 */
function useIsCompact(): boolean {
  return useMediaQuery("(min-width: 768px)");
}

export function MobileSheet({
  open,
  onOpenChange,
  title,
  description,
  confirm,
  cancelLabel,
  onCancel,
  ariaLabel,
  children,
  className,
}: MobileSheetProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const atLeastMd = useIsCompact();
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const previousFocus = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (!open || atLeastMd) return;

    const body = document.body;
    const root = document.documentElement;
    const previous = {
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
      rootOverflow: root.style.overflow,
    };

    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    root.style.overflow = "hidden";

    return () => {
      body.style.overflow = previous.bodyOverflow;
      body.style.overscrollBehavior = previous.bodyOverscroll;
      root.style.overflow = previous.rootOverflow;
    };
  }, [open, atLeastMd]);

  React.useEffect(() => {
    if (!open || atLeastMd) return;

    previousFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const panel = panelRef.current;
    const focusables = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );

    const frame = window.requestAnimationFrame(() => {
      (focusables()[0] ?? panel)?.focus({ preventScroll: true });
    });

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel?.();
        onOpenChange(false);
        return;
      }

      if (event.key !== "Tab") return;

      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        panel?.focus();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || !panel?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panel?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);

    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      previousFocus.current?.focus({ preventScroll: true });
    };
  }, [open, atLeastMd, onCancel, onOpenChange]);

  if (atLeastMd) return null;

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="mobile-sheet"
          className="mobile-sheet fixed inset-0 z-[120] flex items-end justify-center md:hidden"
          initial={false}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.2 }}
          role="presentation"
        >
          <motion.button
            type="button"
            aria-label="关闭"
            className="mobile-sheet__scrim absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.2 }}
            onClick={() => onOpenChange(false)}
          />

          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel ?? title ?? "选项"}
            tabIndex={-1}
            initial={reduceMotion ? { opacity: 0 } : { y: "100%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.15 } }
                : {
                    y: "100%",
                    opacity: 0,
                    transition: { duration: 0.24, ease: [0.4, 0, 1, 1] },
                  }
            }
            transition={
              reduceMotion
                ? { duration: 0.15 }
                : { type: "spring", stiffness: 320, damping: 34, mass: 0.9 }
            }
            className={cn("mobile-sheet__panel", className)}
          >
            <div className="mobile-sheet__handle" aria-hidden />
            <div className="mobile-sheet__header">
              <button
                type="button"
                className="mobile-sheet__leading"
                aria-label={cancelLabel ?? "关闭"}
                onClick={() => {
                  onCancel?.();
                  onOpenChange(false);
                }}
              >
                <XIcon className="size-5" aria-hidden />
              </button>

              <div className="mobile-sheet__heading">
                {title === undefined ? null : (
                  <p className="mobile-sheet__title">{title}</p>
                )}
                {description === undefined ? null : (
                  <p className="mobile-sheet__description">{description}</p>
                )}
              </div>

              {confirm === undefined ? (
                <span className="mobile-sheet__leading-spacer" aria-hidden />
              ) : (
                <button
                  type="button"
                  className="mobile-sheet__trailing"
                  aria-label={confirm.label}
                  title={confirm.label}
                  disabled={confirm.disabled}
                  onClick={() => {
                    confirm.onConfirm?.();
                    onOpenChange(false);
                  }}
                >
                  {confirm.icon ?? (
                    <span className="text-sm font-semibold">{confirm.label}</span>
                  )}
                </button>
              )}
            </div>

            <div className="mobile-sheet__content">{children}</div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/* 抽屉内的三行下拉选项卡 */

export type MobileSheetSelectOption<T extends string = string> = {
  value: T;
  label: string;
  disabled?: boolean;
};

export type MobileSheetSelectRowProps<T extends string = string> = {
  label: string;
  value: T;
  options: readonly MobileSheetSelectOption<T>[];
  onChange: (value: T) => void;
  /** 受控展开。多行同时使用时由调用方保证同一时间只 open 一行。 */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
};

/**
 * 一行「标签 / 当前值 / chevron」。点击行在原地展开选项列表；选项选中即时回调，
 * 不关闭抽屉。行与选项都放在 iOS 分组卡内（卡由调用方统一包一层）。
 */
export function MobileSheetSelectRow<T extends string = string>({
  label,
  value,
  options,
  onChange,
  open,
  onOpenChange,
  className,
}: MobileSheetSelectRowProps<T>) {
  const reduceMotion = useReducedMotion() ?? false;
  const optionsId = React.useId();
  const current = options.find((option) => option.value === value);

  return (
    <div className={cn("mobile-sheet-select", className)}>
      <button
        type="button"
        className="mobile-sheet-select__trigger"
        aria-expanded={open}
        aria-controls={optionsId}
        onClick={() => onOpenChange(!open)}
      >
        <span className="mobile-sheet-select__label">{label}</span>
        <span className="mobile-sheet-select__value">{current?.label ?? ""}</span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "mobile-sheet-select__chevron",
            open && "mobile-sheet-select__chevron--open",
          )}
        />
      </button>

      <motion.div
            className="mobile-sheet-select__options"
            id={optionsId}
            initial={false}
            animate={{ height: open ? "auto" : 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.3, ease: [0.22, 1, 0.36, 1] }}
            style={{ overflow: "hidden" }}
            inert={!open || undefined}
            aria-hidden={!open || undefined}
          >
            <motion.div role="radiogroup" aria-label={label}
              initial={false}
              animate={{ opacity: open ? 1 : 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.2, delay: open && !reduceMotion ? 0.04 : 0 }}
            >
            {options.map((option) => {
              const selected = option.value === value;

              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={option.disabled}
                  className="mobile-sheet-select__option"
                  onClick={() => onChange(option.value)}
                >
                  <span className="mobile-sheet-select__option-label">
                    {option.label}
                  </span>
                  {selected ? (
                    <CheckIcon aria-hidden className="size-4 text-primary" />
                  ) : null}
                </button>
              );
            })}
            </motion.div>
          </motion.div>
    </div>
  );
}
