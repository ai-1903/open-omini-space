"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { AuthPanel } from "@/components/auth/auth-panel";
import { cn } from "@/lib/utils";

/**
 * 登录与注册对话框。
 *
 * 表单主体在 `auth-panel.tsx`，独立登录页共用；此处只负责对话形式的一层：
 * Base UI 的 Dialog 提供焦点陷阱、Esc 关闭、滚动锁定与 `aria-modal`。
 */
export function AuthDialog({
  open,
  onOpenChange,
  ...panel
}: ComponentProps<typeof AuthPanel> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          className={cn(
            "surface-scrim fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm",
            "transition-opacity",
            "data-[starting-style]:opacity-0 data-[ending-style]:opacity-0",
          )}
        />

        <DialogPrimitive.Viewport className="fixed inset-0 z-[110] flex items-center justify-center overflow-y-auto p-4">
          <DialogPrimitive.Popup
            /* 进出场与标准弹窗共用 `.modal-motion` 一处定义，见 src/styles/motion.css 第五节。 */
            className={cn(
              "modal-motion relative w-full max-w-md rounded-2xl border border-border/70 bg-popover shadow-2xl",
              "transition-all",
            )}
          >
            <DialogPrimitive.Close
              render={
                <button
                  type="button"
                  aria-label="关闭"
                  className="absolute right-3 top-3 z-10 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-4" />
                </button>
              }
            />

            <AuthPanel
              {...panel}
              onSuccess={() => onOpenChange(false)}
              renderTitle={(title) => (
                <DialogPrimitive.Title className="text-base font-semibold tracking-tight">
                  {title}
                </DialogPrimitive.Title>
              )}
              renderDescription={(description) => (
                <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">
                  {description}
                </DialogPrimitive.Description>
              )}
            />
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
