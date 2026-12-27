"use client";

import * as React from "react";
import { createPortal } from "react-dom";

import {
  popoverStyle,
  usePopoverPosition,
  type PopoverDocumentRect,
} from "@/hooks/use-popover-position";
import { cn } from "@/lib/utils";

/**
 * 通用悬浮卡片。
 *
 * 用于编辑器里跟随锚点出现的非模态浮层。职责只有四件：渲染到 `document.body`、
 * 按锚点定位、给出统一的外观与层级、让卡片本身可聚焦。卡片内部放什么由调用方
 * 决定，子节点原样渲染；关闭方式、表单提交、键盘处理都不在卡片内。
 *
 * 用法示例：
 *
 *   <FloatingCard
 *     anchor={button}
 *     size={{ width: 320, maxHeight: 420 }}
 *     role="dialog"
 *     ariaLabel="插入链接"
 *   >
 *     …
 *   </FloatingCard>
 *
 *   <FloatingCard
 *     anchorRect={frozenDocumentRect}
 *     panelRef={panelRef}
 *     size={{ width: 320, maxWidth: "calc(100vw - 1rem)" }}
 *   >
 *     …
 *   </FloatingCard>
 *
 * `anchor` 与 `anchorRect` 至少给一个：前者是触发按钮一类真实元素，后者是冻结在
 * 文档坐标系里的矩形（光标、选区一类无对应元素的位置）。两者都给时以
 * `anchorRect` 为准。
 *
 * 尺寸约定：
 *
 *   `size.width` 与 `size.height` 写入固定尺寸，`minWidth` / `minHeight` 写入
 *   下限，`maxWidth` / `maxHeight` 写入上限。数值按像素处理，字符串按 CSS 长度
 *   原样写入样式，响应式的上限（例如 `calc(100dvh - 1rem)`）用字符串形式。
 *
 *   横向夹紧需要宽度，而浮层渲染之前量不到自身。`size.width` 传数值时首帧即按该
 *   值夹紧；缺省则等浮层进入 DOM 后按实测宽度夹紧，首帧隐藏，不会看到跳动。
 *   `size.maxHeight` 传数值时同时用作上下翻转的高度上限；传字符串时只约束样式，
 *   翻转判断改用实测高度（样式已经把高度限制住，实测值不会超过上限）。
 *
 *   需要让浮层留在某个元素的可视范围内时传 `stayWithin`，例如编辑器根元素。
 *   缺省只夹视口与右侧悬浮栏。
 *
 * 卡片带有 `data-editor-popover` 标记：页面块编辑器据该标记把焦点进入浮层视为
 * 仍在块内，不会因为失焦而收起正在编辑的正文块。
 */
export const EDITOR_POPOVER_ATTR = "data-editor-popover";

export type FloatingCardSize = {
  width?: number | string;
  height?: number | string;
  minWidth?: number | string;
  minHeight?: number | string;
  maxWidth?: number | string;
  maxHeight?: number | string;
};

export type FloatingCardProps = {
  /** 触发浮层的元素。`anchorRect` 缺席时用该元素定位。 */
  anchor?: HTMLElement | null;
  /** 冻结在文档坐标系里的锚点，优先于 `anchor`。 */
  anchorRect?: PopoverDocumentRect | null;
  /** 浮层自身。需要从外部判断点击是否落在卡片内时传入。 */
  panelRef?: React.RefObject<HTMLDivElement | null>;
  /**
   * 打开后要聚焦的元素。
   *
   * 聚焦放在浮层完成定位之后：定位前卡片是 `visibility: hidden`，隐藏元素收不到
   * 焦点，提交阶段直接调用 `focus()` 会静默失败。输入框类元素同时全选内容，方便
   * 打开即可替换。
   */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  size?: FloatingCardSize;
  /** 横向夹紧的容器。 */
  stayWithin?: HTMLElement | null;
  role?: React.AriaRole;
  ariaLabel?: string;
  className?: string;
  children: React.ReactNode;
};

/** 把数值尺寸写成像素，字符串尺寸原样交给样式。 */
function cssLength(value: number | string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === "number" ? `${value}px` : value;
}

/** 浮层标记的属性表。标记名是对外契约，页面块编辑器按该标记判断焦点去向。 */
const POPOVER_ATTRS = { [EDITOR_POPOVER_ATTR]: "" };

function sizeStyle(size: FloatingCardSize | undefined): React.CSSProperties {
  if (size === undefined) return {};

  return {
    width: cssLength(size.width),
    height: cssLength(size.height),
    minWidth: cssLength(size.minWidth),
    minHeight: cssLength(size.minHeight),
    maxWidth: cssLength(size.maxWidth),
    maxHeight: cssLength(size.maxHeight),
  };
}

export function FloatingCard({
  anchor = null,
  anchorRect = null,
  panelRef,
  initialFocusRef,
  size,
  stayWithin = null,
  role,
  ariaLabel,
  className,
  children,
}: FloatingCardProps) {
  const ownRef = React.useRef<HTMLDivElement | null>(null);
  const cardRef = panelRef ?? ownRef;

  const position = usePopoverPosition({
    anchor,
    anchorRect,
    panelRef: cardRef,
    width: typeof size?.width === "number" ? size.width : undefined,
    maxHeight:
      typeof size?.maxHeight === "number" ? size.maxHeight : undefined,
    stayWithin,
  });

  const measured = position?.measured ?? false;

  React.useEffect(() => {
    if (!measured) return;

    const target = initialFocusRef?.current;

    if (!target) return;

    target.focus();

    if (target instanceof HTMLInputElement) target.select();
  }, [measured, initialFocusRef]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={cardRef}
      role={role}
      aria-label={ariaLabel}
      tabIndex={-1}
      {...POPOVER_ATTRS}
      style={{ ...popoverStyle(position), ...sizeStyle(size) }}
      className={cn(
        "z-50 rounded-xl border border-border bg-popover shadow-lg outline-none",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}
