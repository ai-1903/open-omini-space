import {
  INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND, REMOVE_LIST_COMMAND,
} from "@lexical/list";
import { $createHeadingNode } from "@lexical/rich-text";
import { $setBlocksType } from "@lexical/selection";
import {
  $createParagraphNode, $getSelection, $isRangeSelection, FORMAT_ELEMENT_COMMAND,
} from "lexical";
import { AlignCenter, AlignLeft, AlignRight, Heading, List, ListOrdered, Pilcrow } from "lucide-react";

import { menuNode } from "./context";
import type { MenuExecution, MenuItem } from "./provider";

export const BLOCK_MENU_ITEMS: readonly MenuItem[] = [
  {
    id: "convert-block", group: 40, order: 0, label: "转换为", icon: Pilcrow,
    visible: (context) => context.selection === "range" && !menuNode(context, "code", "table"),
    children: [
      {
        id: "paragraph", label: "正文", icon: Pilcrow,
        checked: (context) => !menuNode(context, "list", "heading") && Boolean(menuNode(context, "paragraph")),
        run: ({ context }) => {
          if (menuNode(context, "list")) context.editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined);
          else context.editor.update(() => $setBlocksType($getSelection(), $createParagraphNode));
        },
      },
      ...(["h1", "h2", "h3"] as const).map((tag, index) => ({
        id: tag, label: `标题 ${index + 1}`, icon: Heading,
        run: ({ context }: MenuExecution) => {
          if (menuNode(context, "list")) context.editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined);
          context.editor.update(() => $setBlocksType($getSelection(), () => $createHeadingNode(tag)));
        },
      })),
      {
        id: "unordered-list", label: "无序列表", icon: List,
        run: ({ context }) => { context.editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined); },
      },
      {
        id: "ordered-list", label: "有序列表", icon: ListOrdered,
        run: ({ context }) => { context.editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined); },
      },
    ],
  },
  {
    id: "align-block", group: 40, order: 1, label: "段落对齐", icon: AlignLeft,
    visible: (context) => context.selection === "range" && Boolean(menuNode(context, "paragraph", "heading")),
    children: ([
      { label: "左对齐", icon: AlignLeft, value: "left" },
      { label: "居中", icon: AlignCenter, value: "center" },
      { label: "右对齐", icon: AlignRight, value: "right" },
    ] as const).map(({ label, icon, value }) => ({
      id: value, label, icon,
      run: ({ context }: MenuExecution) => {
        context.editor.update(() => {
          if ($isRangeSelection($getSelection())) {
            context.editor.dispatchCommand(FORMAT_ELEMENT_COMMAND, value);
          }
        });
      },
    })),
  },
];
