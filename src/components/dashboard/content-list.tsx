"use client";

import { MoreHorizontalIcon } from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableHead, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export function ListSurface({ className, ...props }: React.ComponentProps<typeof Card>) {
  return <Card className={cn("gap-0 rounded-2xl px-4 py-1 sm:px-6 sm:pb-3", className)} {...props} />;
}

export function ListTable({
  className,
  customDividers = false,
  ...props
}: React.ComponentProps<typeof Table> & { customDividers?: boolean }) {
  return (
    <Table
      className={cn(
        "[&_thead_tr]:hover:bg-transparent [&_th]:text-xs [&_th]:text-muted-foreground [&_th:first-child]:pl-0",
        "[&_tbody_td]:py-3 [&_tbody_td:first-child]:pl-0 [&_tbody_td:last-child]:pr-0",
        "[&_tbody_tr]:border-0",
        !customDividers && "[&_tbody_tr:not(:last-child)>td:not([data-list-cover])]:border-b [&_tbody_tr:not(:last-child)>td]:border-border/70",
        className,
      )}
      {...props}
    />
  );
}

export function ListActionHeading({ className }: { className?: string }) {
  return <TableHead scope="col" aria-label="操作" className={cn("w-11", className)} />;
}

type RowAnchor = { getBoundingClientRect: () => DOMRect };
const RowMenuContext = React.createContext<{
  anchor: RowAnchor | null;
  setAnchor: (value: RowAnchor | null) => void;
} | null>(null);

export function ListRow({
  as = "tr",
  className,
  children,
}: {
  as?: "tr" | "li";
  className?: string;
  children: React.ReactNode;
}) {
  const [anchor, setAnchor] = React.useState<RowAnchor | null>(null);

  function openContextMenu(event: React.MouseEvent<HTMLElement>) {
    const trigger = event.currentTarget.querySelector<HTMLButtonElement>("[data-list-menu]");
    if (
      event.defaultPrevented ||
      !(event.target instanceof Node) ||
      !event.currentTarget.contains(event.target) ||
      !trigger ||
      trigger.disabled
    ) return;
    event.preventDefault();
    const bounds = trigger.getBoundingClientRect();
    const x = event.clientX || bounds.left;
    const y = event.clientY || bounds.bottom;
    setAnchor({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
  }

  const Element = as === "tr" ? TableRow : "li";
  return (
    <RowMenuContext.Provider value={{ anchor, setAnchor }}>
      <Element
        className={cn("group/list-row", className)}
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
  const [open, setOpen] = React.useState(false);

  return (
    <div className="flex shrink-0 justify-end">
      <DropdownMenu
        open={open || Boolean(row?.anchor)}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) row?.setAnchor(null);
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
              className="pointer-fine:opacity-0 pointer-fine:group-hover/list-row:opacity-100 pointer-fine:group-focus-within/list-row:opacity-100 pointer-fine:aria-expanded:opacity-100"
            >
              <MoreHorizontalIcon aria-hidden />
            </Button>
          }
        />
        <DropdownMenuContent
          anchor={row?.anchor ?? undefined}
          align={row?.anchor ? "start" : "end"}
          className="w-max min-w-40"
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
        "bg-transparent tabular-nums",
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
