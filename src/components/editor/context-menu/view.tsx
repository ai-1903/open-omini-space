"use client";

import { Menu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";

import { useFloatingLayer } from "@/components/ui/floating-layer";
import { cn } from "@/lib/utils";

import type { EditorMenuContext } from "./context";
import type { MenuAction, MenuItem } from "./provider";

const rowClass = "flex min-h-7 cursor-default select-none items-center gap-2 rounded-md px-2 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-50";

function ItemLabel({ action, context, suffix }: {
  action: MenuAction | MenuItem;
  context: EditorMenuContext;
  suffix?: ReactNode;
}) {
  const Icon = action.icon;
  const mac = /Mac|iPhone|iPad/.test(context.target.ownerDocument.defaultView?.navigator.platform ?? "");
  const shortcut = action.shortcut && (mac
    ? `${action.shortcut.includes("Shift+") ? "Shift+" : ""}Cmd+${action.shortcut.replace("Shift+", "")}`
    : `Ctrl+${action.shortcut}`);
  return (
    <>
      <Icon className="size-4 shrink-0 opacity-75" aria-hidden />
      <span className="flex-1">{typeof action.label === "function" ? action.label(context) : action.label}</span>
      {shortcut && <span className="text-xs text-muted-foreground">{shortcut}</span>}
      {suffix}
    </>
  );
}

function ActionItem({ action, context, execute }: {
  action: MenuAction;
  context: EditorMenuContext;
  execute: (action: MenuAction) => void;
}) {
  const disabled = action.enabled?.(context) === false;
  const className = cn(rowClass, action.destructive && "text-destructive data-highlighted:text-destructive");
  if (action.checked) {
    const checked = action.checked(context);
    return (
      <Menu.CheckboxItem className={className} disabled={disabled} checked={checked}
        closeOnClick={false} onClick={() => execute(action)}>
        <ItemLabel action={action} context={context} suffix={checked && <Check className="size-3.5" aria-hidden />} />
      </Menu.CheckboxItem>
    );
  }
  return (
    <Menu.Item className={className} disabled={disabled} closeOnClick={false} onClick={() => execute(action)}>
      <ItemLabel action={action} context={context} />
    </Menu.Item>
  );
}

const popupClass = "min-w-52 max-w-[calc(100vw-1rem)] max-h-(--available-height) overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none";

export function ContextMenuView({ context, items, point, execute, dismiss, owner }: {
  context: EditorMenuContext;
  items: readonly MenuItem[];
  point: { x: number; y: number };
  execute: (action: MenuAction) => void;
  dismiss: (restoreFocus: boolean) => void;
  owner: string;
}) {
  const container = useFloatingLayer();
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    dismiss(true);
  };
  const triggerId = `${owner}-context-trigger`;
  const anchor = { getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) };
  return (
    <Menu.Root open modal={false} triggerId={triggerId} onOpenChange={(open, details) => {
      if (!open) dismiss(details.reason === "escape-key");
    }}>
      {/* Base UI 用触发器登记浮层父子关系，实际定位使用指针锚点。 */}
      <Menu.Trigger id={triggerId} hidden tabIndex={-1} />
      <Menu.Portal container={container ?? undefined}>
        <Menu.Positioner positionMethod="fixed" anchor={anchor} align="start" sideOffset={2}
          collisionPadding={8} className="isolate z-[60] outline-none">
          <Menu.Popup aria-label="编辑器上下文菜单" className={popupClass} finalFocus={false}
            data-editor-context-menu={owner}
            onKeyDownCapture={escape}>
            {items.map((item, index) => (
              <MenuGroupEntry key={item.id} item={item} context={context} execute={execute}
                separator={index > 0 && items[index - 1].group !== item.group} owner={owner} escape={escape} />
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function MenuGroupEntry({ item, context, execute, separator, owner, escape }: {
  item: MenuItem;
  context: EditorMenuContext;
  execute: (action: MenuAction) => void;
  separator: boolean;
  owner: string;
  escape: (event: KeyboardEvent) => void;
}) {
  const container = useFloatingLayer();
  return (
    <>
      {separator && <Menu.Separator className="my-1 border-t border-border" />}
      {item.run ? (
        <ActionItem action={item} context={context} execute={execute} />
      ) : (
        <Menu.SubmenuRoot>
          <Menu.SubmenuTrigger className={rowClass} disabled={item.enabled?.(context) === false}>
            <ItemLabel action={item} context={context} suffix={<ChevronRight className="size-3.5" aria-hidden />} />
          </Menu.SubmenuTrigger>
          <Menu.Portal container={container ?? undefined}>
            <Menu.Positioner positionMethod="fixed" sideOffset={2} collisionPadding={8} className="isolate z-[60]">
              <Menu.Popup className={popupClass} finalFocus={false} data-editor-context-menu={owner}
                onKeyDownCapture={escape}>
                {item.children.map((action) => (
                  <ActionItem key={action.id} action={action} context={context} execute={execute} />
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.SubmenuRoot>
      )}
    </>
  );
}
