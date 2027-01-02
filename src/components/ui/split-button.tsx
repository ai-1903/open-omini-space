"use client";

import { ChevronDownIcon } from "lucide-react";
import * as React from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type SplitButtonItem = {
  key: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  onSelect: () => void;
};

/**
 * 组合操作按钮：单一完整外框内分为主操作与右侧展开菜单，中间以单像素细线分隔。
 */
export function SplitButton({
  label,
  icon,
  onClick,
  items,
  variant = "default",
  disabled = false,
  menuLabel = "更多操作",
  align = "end",
  className,
}: {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  items: readonly SplitButtonItem[];
  variant?: "default" | "outline";
  disabled?: boolean;
  menuLabel?: string;
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);

  const isPrimary = variant === "default";

  const shellClass = isPrimary
    ? "border-[color-mix(in_oklch,var(--primary),black_18%)] bg-primary bg-gradient-to-b from-white/14 to-transparent text-primary-foreground shadow-[inset_0_1px_0_oklch(1_0_0/28%),0_1px_2px_oklch(0_0_0/14%)]"
    : "border-border bg-card text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:border-input dark:bg-input/30 dark:shadow-none";

  const halfHoverClass = isPrimary
    ? "hover:bg-white/10 active:bg-black/10"
    : "hover:bg-muted active:bg-muted/80";

  const dividerClass = isPrimary
    ? "bg-primary-foreground/22"
    : "bg-border";

  return (
    <div
      className={cn(
        "inline-flex h-10 shrink-0 items-stretch overflow-hidden rounded-lg border bg-clip-padding transition-shadow sm:h-(--form-control-height)",
        shellClass,
        disabled && "pointer-events-none opacity-50",
        className,
      )}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 px-3.5 text-[15px] font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:text-sm [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
          halfHoverClass,
        )}
      >
        {icon}
        <span>{label}</span>
      </button>

      <span aria-hidden className={cn("w-px shrink-0 self-stretch", dividerClass)} />

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              disabled={disabled}
              aria-label={menuLabel}
              className={cn(
                "inline-flex w-9 items-center justify-center transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                halfHoverClass,
              )}
            >
              <ChevronDownIcon
                className={cn(
                  "size-4 transition-transform duration-150",
                  open && "rotate-180",
                )}
                aria-hidden
              />
            </button>
          }
        />
        <PopoverContent align={align} sideOffset={6} className="w-60 p-1.5">
          <div className="flex flex-col gap-0.5">
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45"
              >
                {item.icon ? (
                  <span className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden>
                    {item.icon}
                  </span>
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-foreground">
                    {item.label}
                  </span>
                  {item.description ? (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {item.description}
                    </span>
                  ) : null}
                </span>
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
