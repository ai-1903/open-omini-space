"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import * as React from "react";

import { MobileSheet } from "@/components/ui/mobile-sheet";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

/**
 * 右侧抽屉。**受控**，不是一个 promise 式的门面。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  与 Modal 的三处不同，都是刻意的
 * ══════════════════════════════════════════════════════════════════════════
 *
 * **一、层级在 Modal 之下。** 抽屉是 `z-[100]`，Modal 是 `z-[110]`。
 * 所以从抽屉里可以再开一个确认框，而那个框压在抽屉上面 —— 这条顺序是有判据的，
 * 反过来会得到「确认框被抽屉盖住、点不到」这种看起来像卡死的现象。
 * （「Modal 不能叠层」那条老限制管的是 Modal 与 Modal；抽屉不参与那一套。）
 *
 * **二、内容归调用方。** Modal 收的是一组声明式的 `fields`，因为它要自己画表单；
 * 抽屉只画**壳**（遮罩、面板、标题、关闭），里面放什么由调用方给。这就是
 * 「比 Modal 自由度更高」那句的落法 —— 抽屉里放的常常不是一个表单，而是一整块界面。
 *
 * **三、受控，不走 Context。** Modal 是 promise 式门面（`await modal.confirm()`），
 * 那个形状适合「问一句、拿一个布尔」。抽屉里装的是一块**逗留**的界面，它有自己的
 * 状态与生命周期，把开关交给调用方的 `useState` 更顺 —— 也让「同一页有两个抽屉」
 * 这种情形自然成立（Modal 那套一次只允许一个）。
 *
 * ── 无障碍与行为交给 Base UI ─────────────────────────────────────────────
 * 焦点圈定、Esc 关闭、滚动锁定、`aria-modal` 这些自己写很容易差一点，所以与
 * `modal.tsx` 用同一个 Dialog 原语。差别只在**落点与宽度**：那个居中，这个贴右。
 *
 * ── 动效 ─────────────────────────────────────────────────────────────────
 * 面板与遮罩各挂一个类（`.drawer-motion` / `.drawer-scrim`，见 `motion.css` 第六节），
 * 时长与曲线都在那边一处给。**不要在这个文件里写 `duration-*` / `ease-*`** ——
 * 两个方向必须用不同曲线，而散在调用点上时，那条区别是最先被写丢的东西。
 *
 * ⚠️ 遮罩不挂 `surface-scrim`。那个类服务的是居中模态，进出同速；抽屉进场比退场慢一档，
 * 挂在同一个类上会让遮罩与面板对不齐。观感仍是同一套（`bg-black/40` + 毛玻璃）。
 *
 * ⚠️ 宽度分三档，默认 `md`。
 */

const WIDTHS = {
  /** 窄 —— 一两行说明加一个开关。 */
  sm: "sm:max-w-md",
  /** 默认 —— 一块设置界面。 */
  md: "sm:max-w-xl",
  /** 宽 —— 需要并排两列的内容。 */
  lg: "sm:max-w-3xl",
} as const;

export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  width = "md",
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** 标题下面那一行。**不是必填** —— 一句话说不清时，不写比写更好。 */
  description?: string;
  width?: keyof typeof WIDTHS;
  children: React.ReactNode;
}) {
  /*
    移动端把同一个右抽屉换成 iOS 上浮 Sheet；桌面仍是右侧抽屉。
    只替换壳，标题、说明、关闭与 children 全部沿用调用方现有 API。
  */
  const isMobile = useMediaQuery("(max-width: 767px)");

  if (isMobile) {
    return (
      <MobileSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        cancelLabel="关闭"
        ariaLabel={title}
        className="mobile-sheet--drawer"
      >
        {children}
      </MobileSheet>
    );
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        {/*
          ⚠️ 压暗的是**左侧**那一片，而遮罩本身铺满全屏 —— 面板贴在右缘，
          所以视觉上压暗的就是面板之外的部分。不给遮罩单独做「只盖左边一半」：
          那要跟着面板的宽度算，而宽度是响应式的。
        */}
        <DialogPrimitive.Backdrop className="drawer-scrim fixed inset-0 z-[100] bg-black/40 backdrop-blur-sm" />

        {/*
          进出场的形状与速率由 `.drawer-motion` 一处给（src/styles/motion.css 第六节）：
          slow + entrance 进、base + exit 出。这里只声明「要过渡」，不再写具体的位移值。
        */}
        <DialogPrimitive.Popup
          className={cn(
            "drawer-motion fixed inset-y-0 right-0 z-[100] flex w-full flex-col border-l border-border bg-background shadow-xl",
            WIDTHS[width],
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-border/70 px-6 py-4">
            <div className="min-w-0">
              <DialogPrimitive.Title className="text-base font-medium">
                {title}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {description}
                </DialogPrimitive.Description>
              ) : null}
            </div>

            <DialogPrimitive.Close
              aria-label="关闭"
              className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <XIcon aria-hidden className="size-4" />
            </DialogPrimitive.Close>
          </header>

          {/* 内容自己滚，标题栏与关闭按钮留在原地。 */}
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {children}
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
