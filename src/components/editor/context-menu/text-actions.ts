import { $forEachSelectedTextNode } from "@lexical/selection";
import {
  $getSelection, $isNodeSelection, $isRangeSelection, $selectAll, CUT_TAG, DELETE_CHARACTER_COMMAND,
  FORMAT_TEXT_COMMAND, PASTE_COMMAND, PASTE_TAG,
  REDO_COMMAND, UNDO_COMMAND,
} from "lexical";
import {
  Bold, Clipboard, ClipboardPaste, Copy, Eraser, Italic, Redo2, Scan,
  Scissors, Strikethrough, Underline, Undo2,
} from "lucide-react";

import { TEXT_FORMATS } from "./context";
import type { MenuExecution, MenuItem } from "./provider";

export class ClipboardAccessError extends Error {}

const COPY_HELP = "请使用系统快捷键复制，或检查浏览器的剪贴板权限。";
const CUT_HELP = "请使用系统快捷键剪切，或检查浏览器的剪贴板权限。";
const PASTE_HELP = "请使用系统快捷键粘贴，或检查浏览器的剪贴板权限。";
const PLAIN_PASTE_HELP = "请使用浏览器的纯文本粘贴快捷键，或检查剪贴板权限。";

async function copyOrCut({ context, isCurrent }: MenuExecution, cut: boolean) {
  const document = context.target.ownerDocument;
  const { editor } = context;
  const message = cut ? CUT_HELP : COPY_HELP;
  let copied = false;
  try {
    copied = document.execCommand?.("copy") ?? false;
  } catch {
    // 部分浏览器会抛出权限异常，仍可尝试 Clipboard API 的文本路径。
  }
  if (!copied) {
    const text = editor.getEditorState().read(() => $getSelection()?.getTextContent() ?? "");
    if (!text || context.selection !== "range") throw new ClipboardAccessError(message);
    const clipboard = document.defaultView?.navigator.clipboard;
    if (!clipboard) throw new ClipboardAccessError(message);
    try {
      await clipboard.writeText(text);
    } catch {
      throw new ClipboardAccessError(message);
    }
  }
  if (!cut) return;
  if (!isCurrent()) throw new ClipboardAccessError("选区已变化。已复制文字，请重新选择要剪切的内容。");
  editor.update(() => {
    const selection = $getSelection();
    if ($isRangeSelection(selection)) selection.removeText();
    else if ($isNodeSelection(selection)) selection.deleteNodes();
    else if (context.selection === "table") editor.dispatchCommand(DELETE_CHARACTER_COMMAND, true);
  }, { tag: CUT_TAG });
}

async function paste({ context, isCurrent }: MenuExecution, plain: boolean) {
  const browser = context.target.ownerDocument.defaultView;
  const message = plain ? PLAIN_PASTE_HELP : PASTE_HELP;
  if (!browser?.navigator.clipboard) throw new ClipboardAccessError(message);
  const clipboard = browser.navigator.clipboard;
  const data = new DataTransfer();
  try {
    if (plain || typeof clipboard.read !== "function") {
      data.setData("text/plain", await clipboard.readText());
    } else {
      const items = await clipboard.read();
      const item = items.find(({ types }) => types.includes("text/html") || types.includes("text/plain"));
      if (item) {
        for (const type of ["text/plain", "text/html"]) {
          if (item.types.includes(type)) data.setData(type, await (await item.getType(type)).text());
        }
      }
    }
  } catch {
    throw new ClipboardAccessError(message);
  }
  if (data.types.length === 0) throw new ClipboardAccessError("剪贴板无可粘贴的文字或富文本。");
  if (!isCurrent()) throw new ClipboardAccessError("选区已变化。请重新选择粘贴位置。");
  if (plain) {
    context.editor.update(() => $getSelection()?.insertRawText(data.getData("text/plain")), { tag: PASTE_TAG });
  } else if (!context.editor.dispatchCommand(PASTE_COMMAND, new ClipboardEvent("paste", { clipboardData: data }))) {
    throw new ClipboardAccessError(message);
  }
}

const FORMAT_ITEMS = [
  { label: "加粗", icon: Bold, shortcut: "B" },
  { label: "斜体", icon: Italic, shortcut: "I" },
  { label: "下划线", icon: Underline, shortcut: "U" },
  { label: "删除线", icon: Strikethrough },
];

export const TEXT_MENU_ITEMS: readonly MenuItem[] = [
  { id: "undo", group: 10, order: 0, label: "撤销", icon: Undo2, shortcut: "Z",
    enabled: (context) => context.canUndo,
    run: ({ context }) => { context.editor.dispatchCommand(UNDO_COMMAND, undefined); } },
  { id: "redo", group: 10, order: 1, label: "重做", icon: Redo2, shortcut: "Shift+Z",
    enabled: (context) => context.canRedo,
    run: ({ context }) => { context.editor.dispatchCommand(REDO_COMMAND, undefined); } },
  { id: "cut", group: 20, order: 0, label: "剪切", icon: Scissors, shortcut: "X",
    visible: (context) => context.hasText || context.selection === "node" || context.selection === "table",
    run: (scope) => copyOrCut(scope, true) },
  { id: "copy", group: 20, order: 1, label: "复制", icon: Copy, shortcut: "C",
    visible: (context) => context.hasText || context.selection === "node" || context.selection === "table",
    run: (scope) => copyOrCut(scope, false) },
  { id: "paste", group: 20, order: 2, label: "粘贴", icon: Clipboard, shortcut: "V",
    visible: (context) => context.selection === "range",
    run: (scope) => paste(scope, false) },
  { id: "paste-plain", group: 20, order: 3, label: "粘贴为纯文本", icon: ClipboardPaste,
    visible: (context) => context.selection === "range",
    run: (scope) => paste(scope, true) },
  { id: "select-all", group: 20, order: 4, label: "全选", icon: Scan, shortcut: "A",
    enabled: (context) => context.hasContent,
    run: ({ context }) => { context.editor.update(() => $selectAll()); } },
  ...TEXT_FORMATS.map((format, order): MenuItem => ({
    ...FORMAT_ITEMS[order], id: format, group: 30, order,
    visible: (context) => context.selection === "range",
    checked: (context) => context.formats.has(format),
    run: ({ context }) => { context.editor.dispatchCommand(FORMAT_TEXT_COMMAND, format); },
  })),
  { id: "clear-format", group: 30, order: 4, label: "清除格式", icon: Eraser,
    visible: (context) => context.selection === "range",
    run: ({ context }) => {
      context.editor.update(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return;
        if (!selection.isCollapsed()) $forEachSelectedTextNode((node) => node.setFormat(0).setStyle(""));
        selection.setFormat(0);
        selection.setStyle("");
      });
    } },
];
