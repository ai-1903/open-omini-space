"use client";

import { $isTableSelection } from "@lexical/table";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $getSelection, $isNodeSelection, $setSelection, CAN_REDO_COMMAND, CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_LOW, type BaseSelection,
} from "lexical";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";

import { BLOCK_MENU_ITEMS } from "./block-actions";
import { $captureMenuContext, caretAtPoint, selectionContainsPoint } from "./context";
import { type MenuAction, useEditorMenuItems, useEditorMenuRegistry } from "./provider";
import { ClipboardAccessError, TEXT_MENU_ITEMS } from "./text-actions";
import { ContextMenuView } from "./view";

const INTERACTIVE = 'input, textarea, select, button, [role="button"], [role="textbox"], [role="combobox"], [role="slider"], [data-editor-context-menu-ignore]';

type OpenMenu = ReturnType<typeof $captureMenuContext> & {
  root: HTMLElement;
  point: { x: number; y: number };
  previous: BaseSelection | null;
  revision: number;
  sequence: number;
};

function isEditorTarget(target: EventTarget | null, root: HTMLElement): target is HTMLElement {
  if (!(target instanceof HTMLElement) || !root.contains(target)) return false;
  const editable = target.closest("[contenteditable]");
  const control = target.closest(INTERACTIVE);
  if (control && control !== root && root.contains(control)) return false;
  return editable === root || (editable?.hasAttribute("data-lexical-decorator") === true
    && editable.parentElement?.closest("[contenteditable]") === root);
}

export function EditorContextMenuPlugin() {
  const [editor] = useLexicalComposerContext();
  const toast = useToast();
  const registry = useEditorMenuRegistry();
  useEditorMenuItems(TEXT_MENU_ITEMS);
  useEditorMenuItems(BLOCK_MENU_ITEMS);
  const [menu, setMenu] = React.useState<OpenMenu | null>(null);
  const active = React.useRef<OpenMenu | null>(null);
  const revision = React.useRef(0);
  const sequence = React.useRef(0);
  const history = React.useRef({ canUndo: false, canRedo: false });
  const owner = React.useId();
  React.useSyncExternalStore(registry?.subscribe ?? subscribeEmpty, registry?.revision ?? zero, zero);

  const close = React.useCallback((restoreFocus: boolean) => {
    const previous = active.current;
    if (!previous) return;
    active.current = null;
    setMenu(null);
    if (restoreFocus && editor.isEditable() && editor.getRootElement() === previous.root) {
      previous.root.focus({ preventScroll: true });
      if (revision.current === previous.revision && previous.previous) {
        editor.update(() => $setSelection(previous.previous?.clone() ?? null), { discrete: true });
      }
    }
  }, [editor]);

  React.useEffect(() => {
    const removeUndo = editor.registerCommand(CAN_UNDO_COMMAND, (canUndo) => {
      history.current.canUndo = canUndo;
      return false;
    }, COMMAND_PRIORITY_LOW);
    const removeRedo = editor.registerCommand(CAN_REDO_COMMAND, (canRedo) => {
      history.current.canRedo = canRedo;
      return false;
    }, COMMAND_PRIORITY_LOW);
    const removeUpdate = editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
      if (!dirtyElements.size && !dirtyLeaves.size) return;
      revision.current += 1;
      close(false);
    });
    const removeEditable = editor.registerEditableListener((editable) => {
      if (!editable) close(false);
    });
    return () => {
      removeUndo();
      removeRedo();
      removeUpdate();
      removeEditable();
    };
  }, [close, editor]);

  React.useEffect(() => {
    let detach: (() => void) | undefined;
    const removeRoot = editor.registerRootListener((root) => {
      detach?.();
      detach = undefined;
      close(false);
      if (!root) return;
      const document = root.ownerDocument;
      const window = document.defaultView;
      if (!window) return;

      function open(target: HTMLElement, x: number, y: number, keyboard: boolean) {
        if (!root) return;
        const domSelection = document.getSelection();
        const inside = domSelection?.anchorNode && root.contains(domSelection.anchorNode)
          && domSelection.focusNode && root.contains(domSelection.focusNode);
        const preserve = keyboard || Boolean(inside && selectionContainsPoint(domSelection, x, y));
        const caret = keyboard ? null : caretAtPoint(document, x, y);
        const next = editor.read(() => ({
          ...$captureMenuContext(editor, target, caret && root.contains(caret.node) ? caret : null,
            preserve, keyboard, history.current),
          previous: $getSelection()?.clone() ?? active.current?.previous ?? null,
        }));
        const snapshot = { ...next, root, point: { x, y }, revision: revision.current, sequence: ++sequence.current };
        active.current = snapshot;
        setMenu(snapshot);
      }

      function contextmenu(event: MouseEvent) {
        if (!root || event.defaultPrevented || event.shiftKey || !editor.isEditable() || editor.isComposing()
          || !isEditorTarget(event.target, root)) return;
        event.preventDefault();
        open(event.target, event.clientX, event.clientY, false);
      }

      function mousedown(event: MouseEvent) {
        if (!root || event.button !== 2 || event.shiftKey || !editor.isEditable() || editor.isComposing()
          || !isEditorTarget(event.target, root)) return;
        const selection = document.getSelection();
        if (selection?.anchorNode && root.contains(selection.anchorNode)
          && selectionContainsPoint(selection, event.clientX, event.clientY)) event.preventDefault();
      }

      function keydown(event: KeyboardEvent) {
        if (!root || event.defaultPrevented || event.isComposing || !editor.isEditable() || editor.isComposing()
          || !isEditorTarget(event.target, root)
          || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) return;
        event.preventDefault();
        event.stopPropagation();
        const selection = document.getSelection();
        const anchor = selection?.focusNode;
        const element = anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
        const selected = editor.read(() => {
          const selection = $getSelection();
          const node = $isTableSelection(selection) ? selection.focus.getNode()
            : $isNodeSelection(selection) ? selection.getNodes()[0] : null;
          return node ? editor.getElementByKey(node.getKey()) : null;
        });
        const target = selected ?? (element && isEditorTarget(element, root) ? element : event.target);
        const range = !selected && selection?.rangeCount && anchor && root.contains(anchor) ? selection.getRangeAt(0) : null;
        const rect = range?.getBoundingClientRect();
        const fallback = target.getBoundingClientRect();
        open(target, rect?.width || rect?.height ? rect.left : fallback.left,
          rect?.width || rect?.height ? rect.bottom : fallback.top, true);
      }

      function outside(event: Event) {
        if (!active.current) return;
        const popup = event.target instanceof Element && event.target.closest("[data-editor-context-menu]");
        if (popup && popup.getAttribute("data-editor-context-menu") === owner) return;
        if (event.type === "contextmenu" && root && isEditorTarget(event.target, root)
          && event instanceof MouseEvent && !event.shiftKey && editor.isEditable()) return;
        close(event.type === "scroll" || event.type === "resize");
      }

      root.addEventListener("mousedown", mousedown);
      root.addEventListener("contextmenu", contextmenu);
      root.addEventListener("keydown", keydown);
      document.addEventListener("pointerdown", outside, true);
      document.addEventListener("contextmenu", outside, true);
      window.addEventListener("scroll", outside, true);
      window.addEventListener("resize", outside);
      detach = () => {
        root.removeEventListener("mousedown", mousedown);
        root.removeEventListener("contextmenu", contextmenu);
        root.removeEventListener("keydown", keydown);
        document.removeEventListener("pointerdown", outside, true);
        document.removeEventListener("contextmenu", outside, true);
        window.removeEventListener("scroll", outside, true);
        window.removeEventListener("resize", outside);
      };
    });
    return () => {
      detach?.();
      removeRoot();
      active.current = null;
    };
  }, [close, editor, owner]);

  if (!menu || !registry) return null;

  function execute(action: MenuAction) {
    const snapshot = active.current;
    if (!snapshot || snapshot !== menu || !editor.isEditable()
      || snapshot.revision !== revision.current || editor.getRootElement() !== snapshot.root
      || action.enabled?.(snapshot.context) === false) return;
    close(false);
    snapshot.root.focus({ preventScroll: true });
    editor.update(() => $setSelection(snapshot.selection.clone()), { discrete: true });
    const selected = editor.read(() => $getSelection()?.clone() ?? null);

    function isCurrent() {
      return snapshot?.revision === revision.current && snapshot.sequence === sequence.current && editor.isEditable()
        && editor.getRootElement() === snapshot.root
        && snapshot.root.ownerDocument.activeElement === snapshot.root
        && editor.read(() => selected !== null && ($getSelection()?.is(selected) ?? false));
    }

    async function run() {
      if (!snapshot) return;
      try {
        await action.run({ context: snapshot.context, isCurrent });
      } catch (error) {
        toast.error("操作失败", error instanceof ClipboardAccessError ? error.message : "请重试。");
        if (!(error instanceof ClipboardAccessError)) console.error("编辑器上下文菜单操作失败", error);
      }
    }

    void run();
  }

  return <ContextMenuView key={menu.sequence} context={menu.context}
    items={registry.items(menu.context)} point={menu.point} execute={execute} dismiss={close} owner={owner} />;
}

function subscribeEmpty() { return () => {}; }
function zero() { return 0; }
