"use client";

import * as React from "react";
import type { LucideIcon } from "lucide-react";

import type { EditorMenuContext } from "./context";
import { createContextMenuRegistry } from "./registry";

export type MenuExecution = {
  context: EditorMenuContext;
  isCurrent: () => boolean;
};

type ActionPresentation = {
  label: string | ((context: EditorMenuContext) => string);
  icon: LucideIcon;
  shortcut?: string;
  enabled?: (context: EditorMenuContext) => boolean;
  checked?: (context: EditorMenuContext) => boolean;
  destructive?: boolean;
};

export type MenuAction = ActionPresentation & { id: string; run: (scope: MenuExecution) => void | Promise<void> };
export type MenuItem = ActionPresentation & {
  id: string;
  group: number;
  order: number;
  visible?: (context: EditorMenuContext) => boolean;
} & ({ run: MenuAction["run"]; children?: never } | { children: readonly MenuAction[]; run?: never });

function createRegistry() {
  return createContextMenuRegistry<EditorMenuContext, MenuItem>();
}

const Registry = React.createContext<ReturnType<typeof createRegistry> | null>(null);

export function EditorContextMenuProvider({ children }: { children: React.ReactNode }) {
  const [registry] = React.useState(createRegistry);
  return <Registry.Provider value={registry}>{children}</Registry.Provider>;
}

export function useEditorMenuRegistry() {
  return React.useContext(Registry);
}

export function useEditorMenuItems(items: readonly MenuItem[]) {
  const registry = useEditorMenuRegistry();
  React.useEffect(() => {
    if (!registry) return;
    const cleanup: Array<() => void> = [];
    try {
      items.forEach((item) => cleanup.push(registry.register(item)));
    } catch (error) {
      cleanup.forEach((unregister) => unregister());
      throw error;
    }
    return () => cleanup.forEach((unregister) => unregister());
  }, [items, registry]);
}
