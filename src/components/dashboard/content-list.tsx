"use client";

import { MoreHorizontalIcon } from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableHead, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * 后台通用列表卡片外壳：与输入框、按钮统一的微立体外浮质感，
 * 移动端保持两侧留白限位内的容器横向平滑滚动。
 */
export function ListSurface({ className, ...props }: React.ComponentProps<typeof Card>) {
  return (
    <Card
      className={cn(
        "gap-0 rounded-2xl border border-border bg-card px-0 py-0 shadow-[0_1px_2px_rgba(0,0,0,0.04)] ring-0 dark:shadow-none",
        className,
      )}
      {...props}
    />
  );
}

export function ListTable({
  className,
  customDividers = false,
  ...props
}: React.ComponentProps<typeof Table> & { customDividers?: boolean }) {
  return (
    <Table
      className={cn(
        "[&_thead_tr]:border-b [&_thead_tr]:border-border/60 [&_thead_tr]:bg-muted/35 [&_thead_tr]:hover:bg-muted/35",
        "[&_th]:h-10 [&_th]:px-4 [&_th]:text-xs [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-muted-foreground",
        "[&_tbody_td]:px-4 [&_tbody_td]:py-3.5 [&_tbody_td]:whitespace-nowrap",
        "[&_tbody_td:has([data-list-menu])]:pointer-fine:hidden",
        "[&_tbody_tr]:border-0 [&_tbody_tr]:transition-colors [&_tbody_tr]:hover:bg-muted/30",
        !customDividers &&
          "[&_tbody_tr:not(:last-child)>td:not([data-list-cover])]:border-b [&_tbody_tr:not(:last-child)>td]:border-border/60",
        className,
      )}
      {...props}
    />
  );
}

/**
 * 桌面端移除可见的「操作」列（统一改为整行右键菜单），仅在无右键的触屏设备上保留窄触发列。
 */
export function ListActionHeading({ className }: { className?: string }) {
  return (
    <TableHead
      scope="col"
      aria-label="操作"
      className={cn("w-11 pointer-fine:hidden", className)}
    />
  );
}

type RowAnchor = { getBoundingClientRect: () => DOMRect };
type RowMenuState = {
  open: boolean;
  anchor: RowAnchor | null;
  openAt: (anchor: RowAnchor | null) => void;
  setOpen: (open: boolean) => void;
};

const RowMenuContext = React.createContext<RowMenuState | null>(null);

export function ListRow({
  as = "tr",
  className,
  children,
}: {
  as?: "tr" | "li";
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  /*
    注意：关闭右键菜单时绝不立即清空 anchor。
    此前在 onOpenChange(false) 里同步 setAnchor(null)，退场动画尚未播完菜单就被
    重新定位回行尾触发按钮，表现为关闭瞬间「瞬移」到右侧。保留上一次坐标直到下一次
    打开再覆盖，退场动画便停留在鼠标原处淡出。
  */
  const [anchor, setAnchor] = React.useState<RowAnchor | null>(null);

  const openAt = React.useCallback((nextAnchor: RowAnchor | null) => {
    setAnchor(nextAnchor);
    setOpen(true);
  }, []);

  function openContextMenu(event: React.MouseEvent<HTMLElement>) {
    const trigger = event.currentTarget.querySelector<HTMLButtonElement>("[data-list-menu]");
    if (
      event.defaultPrevented ||
      !(event.target instanceof Node) ||
      !event.currentTarget.contains(event.target) ||
      !trigger ||
      trigger.disabled
    ) {
      return;
    }
    event.preventDefault();
    const x = event.clientX;
    const y = event.clientY;
    openAt({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
  }

  const contextValue = React.useMemo<RowMenuState>(
    () => ({ open, anchor, openAt, setOpen }),
    [open, anchor, openAt],
  );

  const Element = as === "tr" ? TableRow : "li";
  return (
    <RowMenuContext.Provider value={contextValue}>
      <Element
        className={cn(
          "group/list-row",
          open && "bg-primary/[0.04]",
          className,
        )}
        onContextMenu={openContextMenu}
      >
        {children}
      </Element>
    </RowMenuContext.Provider>
  );
}

export function ListRowMenu({
  label,
  disabled,
  children,
}: {
  label: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const row = React.useContext(RowMenuContext);
  const [localOpen, setLocalOpen] = React.useState(false);

  const isOpen = row ? row.open : localOpen;
  const anchor = row?.anchor ?? null;

  return (
    <div className="flex shrink-0 justify-end pointer-fine:size-0 pointer-fine:overflow-hidden">
      <DropdownMenu
        open={isOpen}
        onOpenChange={(next) => {
          if (row) {
            if (next) {
              row.openAt(null);
            } else {
              row.setOpen(false);
            }
          } else {
            setLocalOpen(next);
          }
        }}
      >
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={label}
              title="操作"
              disabled={disabled}
              data-list-menu=""
              className="pointer-fine:sr-only"
            >
              <MoreHorizontalIcon aria-hidden />
            </Button>
          }
        />
        <DropdownMenuContent
          anchor={anchor ?? undefined}
          align={anchor ? "start" : "end"}
          className="w-max min-w-44 rounded-xl p-1 shadow-[0_16px_36px_-6px_rgba(0,0,0,0.14),0_4px_12px_-2px_rgba(0,0,0,0.06)] dark:shadow-[0_20px_44px_-8px_rgba(0,0,0,0.72)]"
        >
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function ListStatus({
  tone = "secondary",
  children,
}: {
  tone?: "success" | "secondary" | "warning" | "destructive";
  children: React.ReactNode;
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "shrink-0 whitespace-nowrap bg-transparent tabular-nums",
        tone === "success" && "border-success/55 text-success",
        tone === "secondary" && "border-muted-foreground/35 text-muted-foreground",
        tone === "warning" && "border-warning/55 text-warning",
        tone === "destructive" && "border-destructive/55 text-destructive",
      )}
    >
      {children}
    </Badge>
  );
}
