"use client";

import { Dialog } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 后台右侧抽屉，基于 Base UI Dialog 提供焦点管理、遮罩与 Esc 关闭。
 */
export function SideDrawer({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  keepMounted = false,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  keepMounted?: boolean;
  className?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal keepMounted={keepMounted}>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 data-[closed]:pointer-events-none data-[closed]:opacity-0 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-border bg-card text-foreground shadow-2xl transition-transform duration-200 data-[closed]:pointer-events-none data-[closed]:translate-x-full data-[ending-style]:translate-x-full data-[starting-style]:translate-x-full",
            className,
          )}
        >
          <div
            className={cn(
              "flex min-h-14 shrink-0 items-center justify-between gap-4 border-b border-border/60 px-6",
              description && "py-2.5",
            )}
          >
            <div className="min-w-0">
              <Dialog.Title className="text-base font-semibold tracking-tight text-foreground">
                {title}
              </Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-0.5 text-xs text-muted-foreground">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close
              aria-label="关闭抽屉"
              className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-4" aria-hidden />
            </Dialog.Close>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>

          {footer ? (
            <div className="shrink-0 border-t border-border/75 bg-card/80 px-6 py-4 backdrop-blur-xl supports-[backdrop-filter]:bg-card/75 max-sm:grid max-sm:grid-cols-2 max-sm:gap-2.5 [&>button]:max-sm:w-full [&>button:only-child]:max-sm:col-span-2 sm:flex sm:items-center sm:justify-end sm:gap-2 dark:bg-card/85">
              {footer}
            </div>
          ) : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
