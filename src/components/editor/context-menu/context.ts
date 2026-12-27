import { $isTableSelection } from "@lexical/table";
import {
  $createNodeSelection, $createRangeSelection, $getNearestNodeFromDOMNode,
  $getRoot, $getSelection, $isDecoratorNode, $isElementNode, $isRangeSelection,
  $isTextNode, $isNodeSelection, type BaseSelection, type LexicalEditor,
  type LexicalNode, type NodeKey,
} from "lexical";

export const TEXT_FORMATS = ["bold", "italic", "underline", "strikethrough"] as const;

export type MenuNode = { key: NodeKey; type: string };
export type EditorMenuContext = {
  editor: LexicalEditor;
  editable: boolean;
  target: HTMLElement;
  nodes: readonly MenuNode[];
  selection: "range" | "node" | "table" | "none";
  hasText: boolean;
  collapsed: boolean;
  hasContent: boolean;
  formats: ReadonlySet<(typeof TEXT_FORMATS)[number]>;
  canUndo: boolean;
  canRedo: boolean;
};

export function menuNode(context: EditorMenuContext, ...types: string[]) {
  return context.nodes.find(({ type }) => types.includes(type));
}

export function selectionContainsPoint(selection: Selection | null, x: number, y: number) {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
  return Array.from(selection.getRangeAt(0).getClientRects()).some(
    (rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom,
  );
}

type Caret = { node: Node; offset: number };
export function caretAtPoint(document: Document, x: number, y: number): Caret | null {
  const position = document.caretPositionFromPoint?.(x, y);
  if (position) return { node: position.offsetNode, offset: position.offset };
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

function $rangeAtCaret(caret: Caret | null, node: LexicalNode) {
  const range = $createRangeSelection();
  if ($isTextNode(node)) {
    const offset = Math.min(caret?.offset ?? 0, node.getTextContentSize());
    range.anchor.set(node.getKey(), offset, "text");
    range.focus.set(node.getKey(), offset, "text");
    range.format = node.getFormat();
    range.style = node.getStyle();
  } else {
    const element = $isElementNode(node) ? node : node.getParent() ?? $getRoot();
    const offset = Math.min(
      caret?.node.nodeType === 1 ? caret.offset : 0,
      element.getChildrenSize(),
    );
    range.anchor.set(element.getKey(), offset, "element");
    range.focus.set(element.getKey(), offset, "element");
  }
  return range;
}

export function $captureMenuContext(
  editor: LexicalEditor,
  target: HTMLElement,
  caret: Caret | null,
  preserve: boolean,
  keyboard: boolean,
  history: { canUndo: boolean; canRedo: boolean },
): { context: EditorMenuContext; selection: BaseSelection } {
  const current = $getSelection();
  const pointed = $getNearestNodeFromDOMNode(target);
  let decorator = pointed;
  while (decorator && !$isDecoratorNode(decorator)) decorator = decorator.getParent();
  const caretNode = caret ? $getNearestNodeFromDOMNode(caret.node) : null;
  const targetNode = decorator ?? caretNode ?? pointed;
  const selectionNodes = current?.getNodes() ?? [];
  const selectedCell = $isTableSelection(current) && selectionNodes.some(
    (node) => node.getType() === "tablecell" && targetNode && (node.is(targetNode) || node.isParentOf(targetNode)),
  );
  let selection: BaseSelection;
  if (current && (preserve || selectedCell)) {
    selection = current.clone();
  } else if (decorator) {
    const nodeSelection = $createNodeSelection();
    nodeSelection.add(decorator.getKey());
    selection = nodeSelection;
  } else {
    selection = $rangeAtCaret(caret, targetNode ?? $getRoot());
  }

  const nodes: MenuNode[] = [];
  const selectedNode = $isRangeSelection(selection) ? selection.anchor.getNode() : selection.getNodes()[0];
  let node: LexicalNode | null = keyboard ? selectedNode ?? targetNode : targetNode ?? selectedNode ?? null;
  while (node) {
    nodes.push({ key: node.getKey(), type: node.getType() });
    node = node.getParent();
  }

  const first = $getRoot().getFirstChild();
  return {
    selection,
    context: {
      editor, editable: editor.isEditable(), target, nodes,
      selection: $isRangeSelection(selection) ? "range" : $isNodeSelection(selection) ? "node"
        : $isTableSelection(selection) ? "table" : "none",
      collapsed: $isRangeSelection(selection) && selection.isCollapsed(),
      hasText: $isRangeSelection(selection) && !selection.isCollapsed() && selection.getTextContent().length > 0,
      hasContent: $getRoot().getTextContentSize() > 0
        || $getRoot().getChildrenSize() > 1
        || (first !== null && (first.getType() !== "paragraph"
          || ($isElementNode(first) && first.getChildrenSize() > 0))),
      formats: new Set(TEXT_FORMATS.filter((format) => $isRangeSelection(selection) && selection.hasFormat(format))),
      ...history,
    },
  };
}
