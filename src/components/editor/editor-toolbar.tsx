"use client";

import { menuNode } from "./context-menu/context";
import { type MenuItem, useEditorMenuItems } from "./context-menu/provider";
import { $createCodeNode } from "@lexical/code";
import { $isLinkNode, type LinkNode } from "@lexical/link";
import {
  INSERT_CHECK_LIST_COMMAND,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
  REMOVE_LIST_COMMAND,
} from "@lexical/list";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $createHeadingNode, $createQuoteNode } from "@lexical/rich-text";
import { $patchStyleText, $setBlocksType } from "@lexical/selection";
import { $createTableCellNode, $createTableRowNode } from "@lexical/table";
import {
  $dfs,
  $findMatchingParent,
  $insertNodeToNearestRoot,
} from "@lexical/utils";

import {
  AlignMenu,
  type AlignMenuEntry,
  type AlignmentValue,
} from "@/components/editor/align-menu";
import { useChatForm } from "@/components/editor/chat-form";
import {
  LinkFormPopover,
  useInsertForm,
  type LinkDismissReason,
  type LinkFormValues,
} from "@/components/editor/insert-form";
import {
  DEFAULT_BLOCK_CONTENT,
  DEFAULT_TAG_TEXT,
} from "@/lib/lexical/block-state";
import { $isLinkCardEnabled } from "@/lib/lexical/node-shapes";
import {
  downloadCardFields,
  toDownloadCard,
} from "@/components/editor/node-renderers/download-card";
import {
  LAYOUT_ROW,
  toGalleryImages,
} from "@/components/editor/node-renderers/gallery";
import { MediaGalleryModal } from "@/components/media/media-gallery-modal";
import { usePickerBridge } from "@/components/media/use-picker";
import { InsertMenu } from "@/components/editor/insert-menu";
import { LinkCardPicker } from "@/components/editor/link-card-picker";
import type { PopoverDocumentRect } from "@/hooks/use-popover-position";
import {
  $createParagraphNode,
  $getSelection,
  $isElementNode,
  $isParagraphNode,
  $isTextNode,
  $setSelection,
  $setState,
  $isRangeSelection,
  FORMAT_TEXT_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  type RangeSelection,
  type TextFormatType,
} from "lexical";
import {
  BoldIcon,
  CodeIcon,
  ItalicIcon,
  ListIcon,
  ListOrderedIcon,
  AlignCenterIcon,
  AlignJustifyIcon,
  AlignLeftIcon,
  AlignRightIcon,
  EyeOffIcon,
  DownloadIcon,
  ImageIcon,
  LinkIcon,
  NewspaperIcon,
  MegaphoneIcon,
  MessageSquareWarningIcon,
  MinusIcon,
  RadicalIcon,
  SigmaIcon,
  TableIcon,
  TagIcon,
  ListChecksIcon,
  StretchHorizontalIcon,
  QuoteIcon,
  RedoIcon,
  StrikethroughIcon,
  UnderlineIcon,
  UndoIcon,
  type LucideIcon,
  ImagesIcon,
  MessagesSquareIcon,
} from "lucide-react";
import * as React from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  INLINE_FORMATS,
  useHasTextSelection,
  useSelectionFormat,
} from "@/components/editor/use-selection-format";
import {
  ALIGN_LAST_VALUE,
  alignLastState,
} from "@/lib/lexical/align-last";
import {
  insertNode as insertNodeAtSelection,
  insertSpoiler,
  type NodeFactory,
} from "@/lib/lexical/blocks";
import { insertKatexNode } from "@/lib/lexical/katex-node";
import { applyLink, readLinkContext } from "@/lib/lexical/links";
import { createHorizontalRuleNode, createImageNode } from "@/lib/lexical/config";
import { ContentTableNode } from "@/lib/lexical/nodes/content-table";
import {
  createAlertQuote,
  createBanner,
  createChat,
  createDownloadCard,
  createGallery,
  createLinkCard,
  createTag,
} from "@/lib/lexical/create-nodes";
import { HighlightMenu } from "@/components/editor/highlight-menu";
import { TextColorMenu } from "@/components/editor/text-color-menu";
import { cn } from "@/lib/utils";

/**
 * 编辑器顶部的统一工具栏。
 *
 * 它是**常驻**的，与「选中文字时浮出来的那一条」分工不同：
 *
 *   · 顶部这一条负责**全部**能力 —— 块类型、历史、插入，一个都不少；
 *   · 浮出来的那一条只放最常按的几个，图的是手不用离开正文。
 *
 * 两者共用 `useSelectionFormat` 的同一份状态，所以不会出现「上面亮着加粗、
 * 下面没亮」这种自相矛盾。
 */

function ToolButton({
  label,
  icon: Icon,
  active = false,
  disabled = false,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  disabled?: boolean;
  /*
    ⚠️ 收事件：有几个按钮要拿它来给浮窗定位（`event.currentTarget` 就是那个按钮）。
    签名写成 `() => void` 的话，那些调用方会被判成「多传了一个参数」。
    现有的调用方一个都不用改 —— 少写参数在 TS 里是允许的。
  */
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      /*
        ⚠️ `onMouseDown` 拦掉默认行为：不拦的话按下时编辑器先失焦、选区消失，
        命令还没派发就已经没有作用对象了 —— 表现是「点一下工具栏，选中状态没了，
        格式也没加上」。
      */
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors",
        disabled
          ? "cursor-not-allowed text-muted-foreground/40"
          : active
            ? "bg-primary/15 text-foreground"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Icon className="size-3.5" />
    </button>
  );
}

/**
 * 下拉里表示「没设过 / 回到默认」的那一项。
 *
 * ⚠️ 不能用空串：Select 组件普遍把空串当成「没有选中任何一项」。
 */
const DEFAULT_STYLE = "__default__";

/**
 * 字族。四种，值是**完整的 CSS 字族表**而不是一个名字 —— 每个都带一串回退，
 * 因为「宋体」在 macOS 上叫 Songti SC、在 Windows 上叫 SimSun、在 Linux 上
 * 可能一个都没有。只写一个名字的话，换个系统就静默退回默认字体，而作者以为
 * 自己设过了。
 *
 * 「常规」表示**清掉这条声明**，让正文回到主题定的字体。用一个具体字族来当
 * 「常规」的话，它会把主题字体钉死，换主题时不跟着变。
 *
 * ⚠️ 「清掉」用一个**哨兵值**表达，不用空串：Select 组件普遍把空串当成
 * 「没有选中任何一项」，用它当 value 会让这一项永远显示不出选中态。
 */
const FONT_FAMILIES: ReadonlyArray<{ value: string; label: string }> = [
  { value: DEFAULT_STYLE, label: "常规" },
  {
    value: "'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', 'SimSun', serif",
    label: "宋体",
  },
  {
    value: "'Kaiti SC', 'KaiTi', 'Noto Serif CJK SC', serif",
    label: "楷体",
  },
  {
    value: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    label: "等宽",
  },
];

/**
 * 块级：正文与五级标题。
 *
 * ⚠️ 它取代了先前那两样东西 —— 一组平铺的「正文 / H1 / H2 / H3」按钮，
 * 以及一个独立的大中小字号下拉。两样并存时，作者要在两个地方决定「这段是什么
 * 级别」：一处改语义（`h2`）、一处改外观（`1.3em`）。而**语义与外观是同一件事
 * 的两面** —— 一个 18px 的普通段落和一个 `<h2>` 在屏幕上可能一样大，但它们在
 * 目录、锚点、导出、搜索里的地位完全不同。
 *
 * 收成一个下拉之后，那件事只剩一个入口。字号也不再需要单独存在：标题的级差本来
 * 就由各级标题自己的字号表达。
 *
 * ⚠️ 取值要与 Lexical 的节点类型对得上 —— 见 `setBlock` 那张映射。
 */
const BLOCK_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "paragraph", label: "正文" },
  { value: "h1", label: "标题 1" },
  { value: "h2", label: "标题 2" },
  { value: "h3", label: "标题 3" },
  { value: "h4", label: "标题 4" },
  { value: "h5", label: "标题 5" },
];

/**
 * 五种对齐。
 *
 * ⚠️ 「两端分散」的取值 `distributed` **不是 Lexical 的** —— 它只有 left / start /
 * center / right / end / justify。这一个靠叠加 `text-align-last: justify` 实现，
 * 见 `setAlign` 那段说明。
 *
 * 该定义由「排版」下拉（`AlignMenu`）消费，但保留在此处：取值与 `alignActive`
 * 判据属于同一件事，分开书写必然漂移 —— 漂移后的表现是「下拉里亮着居中，
 * 正文却是两端对齐」。
 */
const ALIGNMENTS: ReadonlyArray<AlignMenuEntry> = [
  { value: "left", label: "居左", icon: AlignLeftIcon },
  { value: "center", label: "居中", icon: AlignCenterIcon },
  { value: "right", label: "居右", icon: AlignRightIcon },
  { value: "justify", label: "两端对齐", icon: AlignJustifyIcon },
  { value: "distributed", label: "两端分散", icon: StretchHorizontalIcon },
];

/** 一组按钮之间的竖线。 */
function Divider() {
  return <span className="mx-1 h-4 w-px shrink-0 bg-border" />;
}

/**
 * 链接卡片的选择器是**唯一**还需要自己定位的浮层。
 *
 * 它不是一个「填几个字段」的表单（那种已经交给项目的 Modal 了），而是一个要去
 * 服务端搜内容的检索界面：有自己的输入框、自己的加载与失败状态、以及一个返回
 * 结构化数据的回调。把它塞进 `FORM_SPECS` 那张「字段名到字符串」的表里，等于
 * 把两种东西压成一种。
 *
 * ⚠️ 它仍然贴近触发按钮弹，而不是弹在屏幕中间 —— 它是「挑一条」，与正文的位置
 * 关系比与屏幕中心的关系更要紧。代价是它要自己处理不出界（见
 * `hooks/use-popover-position.ts`）。
 */
type OpenPicker = { anchor: HTMLElement } | null;

/**
 * 打开中的链接表单。定位、预填与卡片开关都在打开时定下，浮窗打开期间不再读选区。
 */
type OpenLinkForm = {
  token: number;
  mode: "create" | "edit";
  initialUrl: string;
  initialText: string;
  initialCard: boolean;
  cardAvailable: boolean;
  selection: RangeSelection | null;
  anchor: PopoverDocumentRect;
  editorRoot: HTMLElement | null;
};

/** 元素当前视口矩形换算成文档坐标。 */
function documentRectOfElement(
  element: HTMLElement | null,
): PopoverDocumentRect | null {
  if (element === null) return null;

  const box = element.getBoundingClientRect();

  return {
    left: box.left + window.scrollX,
    top: box.top + window.scrollY,
    bottom: box.bottom + window.scrollY,
  };
}

/**
 * 光标所在的块级元素。
 *
 * 空段落里光标落在元素容器上，折叠范围量不出高度，需要退回块的行盒。选择器与
 * `editor-height.tsx` 的块判据一致：行盒就是块盒。
 */
const CARET_BLOCK_SELECTOR =
  "p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th";

function caretBlockOf(node: Node): HTMLElement | null {
  const element =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;

  const block = element?.closest(CARET_BLOCK_SELECTOR);

  return block instanceof HTMLElement ? block : null;
}

/**
 * 折叠范围在文档坐标系里的位置。
 *
 * 量不出行盒时退回光标所在块的行盒：空段落里焦点落在元素容器上，浏览器不会为
 * 该位置生成行盒，量出来是零高度。两者都量不到返回 `null`。
 *
 * 给出 `remeasure` 之后，改窗口引起的换行由钩子按同一判据重算，浮层仍贴着该行。
 */
function caretRectOf(
  range: Range,
  block: HTMLElement | null,
): PopoverDocumentRect | null {
  if (!range.startContainer.isConnected) return null;

  const box = range.getBoundingClientRect();

  if (box.height > 0) {
    return {
      left: box.right + window.scrollX,
      top: box.top + window.scrollY,
      bottom: box.bottom + window.scrollY,
    };
  }

  if (block === null || !block.isConnected) return null;

  const blockBox = block.getBoundingClientRect();

  if (blockBox.height === 0) return null;

  return {
    left: blockBox.left + window.scrollX,
    top: blockBox.top + window.scrollY,
    bottom: blockBox.bottom + window.scrollY,
  };
}

/**
 * 选区光标在文档坐标系里的位置。
 *
 * 优先取焦点一侧的折叠范围：非折叠选区里，作者最后落点就是焦点。
 *
 * 量不到光标时不能拿编辑器根元素代替：根元素的底边在正文末端，浮窗会落到离光标
 * 很远的地方。调用方在返回 `null` 时改用触发按钮定位。
 */
function frozenCaretAnchor(
  root: HTMLElement | null,
): PopoverDocumentRect | null {
  if (root === null) return null;

  const selection = window.getSelection();

  if (selection === null || selection.rangeCount === 0) return null;

  const focusNode = selection.focusNode;

  if (focusNode === null || !root.contains(focusNode)) return null;

  const caret = document.createRange();

  caret.setStart(focusNode, selection.focusOffset);
  caret.collapse(true);

  const block = caretBlockOf(focusNode);
  const frozen = caretRectOf(caret, block);

  if (frozen === null) return null;

  return { ...frozen, remeasure: () => caretRectOf(caret, block) };
}

/**
 * 宿主元素与给定元素相同的链接节点。
 *
 * Lexical 只提供节点到元素的方向，反向查找靠遍历节点再比对元素。装饰节点里也
 * 可能出现 `<a>`，该类元素不归链接编辑入口管，比对不上就返回 `null`。
 *
 * 只能在 `editor.read()` 或 `editor.update()` 里调用。
 */
function $linkNodeAtElement(
  editor: LexicalEditor,
  element: Element,
): LinkNode | null {
  for (const { node } of $dfs()) {
    if (!$isLinkNode(node)) continue;
    if (editor.getElementByKey(node.getKey()) === element) return node;
  }

  return null;
}

/**
 * 只看不带修饰键的主键单击。
 *
 * 带修饰键的点击留给浏览器处理（例如在新标签页打开链接），不进入链接编辑流程。
 */
function isPlainPrimaryClick(event: MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/**
 * 指针落在编辑器内的哪一个链接元素上。
 *
 * 只认元素层级；是否对应一条链接节点由调用方再查一次编辑器状态，避免把装饰节点
 * 里的链接当成可编辑链接。
 */
function linkAnchorOfEvent(
  editor: LexicalEditor,
  event: MouseEvent,
): HTMLAnchorElement | null {
  const target = event.target;

  if (!(target instanceof Element)) return null;

  const root = editor.getRootElement();
  const anchor = target.closest("a");

  if (root === null || !(anchor instanceof HTMLAnchorElement)) return null;
  if (!root.contains(anchor)) return null;

  return anchor;
}

/** 空白文本节点不参与「段落里只有链接」的判定。 */
function $blankText(node: LexicalNode): boolean {
  return $isTextNode(node) && node.getTextContent().trim() === "";
}

function $blockOf(node: LexicalNode): ElementNode | null {
  const parent = $findMatchingParent(
    node,
    (candidate) => $isElementNode(candidate) && !candidate.isInline(),
  );

  return $isElementNode(parent) ? parent : null;
}

function $linkAloneInParagraph(link: LexicalNode): boolean {
  const parent = link.getParent();

  if (parent === null || !$isParagraphNode(parent)) return false;

  return parent
    .getChildren()
    .every((child) => child === link || $blankText(child));
}

/**
 * 目标段落能否启用卡片开关。
 *
 * 前台只把「段落里只有一条链接」渲染成卡片（见 `rich-content/core.tsx` 的
 * `bareUrlOf`）。新建时按选区落点预判：折叠选区要求段落不含其它内容；非折叠选区
 * 要求选中的文字覆盖段落全部内容。编辑时要求链接的父节点为段落，且段落里除该链接
 * 之外只有空白文本。
 */
function $cardTargetAvailable(): boolean {
  const selection = $getSelection();

  if (!$isRangeSelection(selection)) return false;

  const link = $findMatchingParent(selection.anchor.getNode(), $isLinkNode);

  if (link !== null) return $linkAloneInParagraph(link);

  const block = $blockOf(selection.anchor.getNode());

  if (block === null || !$isParagraphNode(block)) return false;

  const focusBlock = $blockOf(selection.focus.getNode());

  if (focusBlock === null || focusBlock.getKey() !== block.getKey()) {
    return false;
  }

  if (selection.isCollapsed()) {
    return block.getChildren().every($blankText);
  }

  return (
    selection.getTextContent() === block.getTextContent() &&
    block.getChildren().every((child) => $isTextNode(child))
  );
}

/**
 * 把焦点与选区还原到打开浮窗时的位置。
 *
 * 浮窗打开期间正文仍可编辑，节点可能已被删除；两个端点都还在时才恢复，否则保留
 * 当前选区。
 */
function restoreSelection(
  editor: LexicalEditor,
  selection: RangeSelection | null,
): void {
  if (selection === null) return;

  const current = editor.getEditorState().read(() => $getSelection());

  if (current !== null && current.is(selection)) return;

  editor.update(
    () => {
      try {
        if (!selection.anchor.getNode().isAttached()) return;
        if (!selection.focus.getNode().isAttached()) return;
        $setSelection(selection.clone());
      } catch {
        // 节点已被删除，保留当前选区。
      }
    },
    { discrete: true },
  );
}


export function EditorToolbar() {
  const [editor] = useLexicalComposerContext();

  /*
    「挑一个地址填进弹窗那一格」的桥。

    ⚠️ 它要在这里创建一次、而不是每个用它的动作各建一个：选择器是**模态**的，
    同一时刻只可能有一个开着。各建各的话，两处同时打开会叠在一起，而关掉上面那个
    之后下面那个仍然等在那里 —— 那种状态没有办法从界面上看出来。
  */
  const picker = usePickerBridge();
  const {
    formats,
    blockType,
    blockTag,
    elementFormat,
    listType,
    fontFamily,
    distributedStyle,
  } = useSelectionFormat();

  /*
    剧透一项按本值置灰：作用于选中的文字，未选中时按下去无任何结果。
    见 `lib/lexical/blocks.ts` 的 `insertSpoiler`。
  */
  const hasTextSelection = useHasTextSelection();

  const has = (format: TextFormatType) => formats.includes(format);

  /*
    多字段插入表单走项目 Modal，不用浏览器原生输入框。

    Modal 打开期间编辑器的焦点会丢，而插入靠当前选区决定位置。`insertNode` 里
    `editor.focus()` 的作用就是把焦点要回来。链接浮窗在打开时另存选区，提交前
    由工具栏还原。
  */
  const openInsertForm = useInsertForm();
  const openChatForm = useChatForm();

  const [openPicker, setOpenPicker] = React.useState<OpenPicker>(null);
  /** 相册选择器。它自带弹窗，所以只用一个开关，不需要记锚点。 */
  const [openGallery, setOpenGallery] = React.useState(false);
  /** 打开中的链接浮窗。`null` 表示未打开。 */
  const [linkForm, setLinkForm] = React.useState<OpenLinkForm | null>(null);
  const linkFormSeq = React.useRef(0);

  /**
   * 把节点插到光标处。
   *
   * ⚠️ 真正的插入在 `lib/lexical/blocks.ts` 的 `insertNode` 里 —— 它要按
   * `isInline()` 分派，块级节点不能插在选区处。那一段的完整理由写在那边，
   * 探针也钉着它。
   *
   * 这里只多做一件事：**先把焦点要回来**。
   *
   * 表单与选择器那几路都带一个输入框，它一定抢走了编辑器的焦点。而插入依赖
   * 当前选区 —— 焦点不在编辑器上时，选区要么已经没了、要么停在上一处，落点
   * 就是错的。这个症状与「块级节点插错位置」一模一样（都是点了没反应），
   * 但成因完全不同，所以两处都要留着说明。
   *
   * ⚠️ `focus()` 必须在插入**之前**。
   */
  const insertNode = React.useCallback(
    (create: NodeFactory) => {
      editor.focus();
      insertNodeAtSelection(editor, create);
    },
    [editor],
  );

  /** 把选中的块换成另一种；已经是的就换回普通段落。 */
  const setBlock = React.useCallback(
    (next: "paragraph" | "h1" | "h2" | "h3" | "h4" | "h5" | "quote" | "code") => {
      editor.update(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return;

        const current =
          next === "paragraph"
            ? null
            : next === "quote"
              ? "quote"
              : next === "code"
                ? "code"
                : blockType === "heading" && blockTag === next
                  ? null
                  : next;

        $setBlocksType(selection, () => {
          if (current === null) return $createParagraphNode();
          if (current === "quote") return $createQuoteNode();
          if (current === "code") return $createCodeNode();

          return $createHeadingNode(current);
        });
      });
    },
    [editor, blockType, blockTag],
  );

  /**
   * 给选区套一条 CSS 声明（字族、字号、两端分散都走这里）。
   *
   * ⚠️ 用 `$patchStyleText` 而不是 `FORMAT_TEXT_COMMAND`：后者只能表达 Lexical
   * 自己那七种位标记格式（粗体、斜体……），**字体和字号不在其中**。它们存在文本
   * 节点的 `style` 字符串里，正是 `$patchStyleText` 管的那一块。
   *
   * ⚠️ 传 `null` 是**清除**这条声明，不是设成空串 —— 空串会写进 style 里，
   * 而它和「没设过」在表现上不同（前者会盖掉继承来的值）。
   */
  const patchStyle = React.useCallback(
    (property: string, value: string | null) => {
      editor.update(() => {
        $patchStyleText($getSelection()!, { [property]: value });
      });
    },
    [editor],
  );

  /**
   * 设置块的对齐。
   *
   * ⚠️ 这里**用命令而不是 `$patchStyleText`**：对齐是**块的属性**（`format`），
   * 不是某几个字的样式。写成文本样式的话，同一段里选中一半再对齐，那一段会
   * 裂成两半 —— 一半居中一半左对齐。
   *
   * ⚠️ 「两端分散」不是 Lexical 的对齐取值（它只有 left / start / center /
   * right / end / justify）。它靠**两条声明叠加**：`text-align: justify` 由
   * 块属性给，`text-align-last: justify` 由文本样式补。所以选它时要先把块设成
   * justify，再补上后一条；而选其余几个时要**把后一条清掉**，否则它留在那儿，
   * 一个左对齐的段落最后一行仍然会被拉满。
   */
  const setAlign = React.useCallback(
    (align: "left" | "center" | "right" | "justify" | "distributed") => {
      const distributed = align === "distributed";

      editor.update(() => {
        const selection = $getSelection();

        if (!$isRangeSelection(selection)) return;

        /*
          取选中的**顶层块**并去重。

          用 `selection.getNodes()` 而不是只取 anchor 那一块：跨段落选中时，
          作者期望的是「选中的这几段都对成这样」，而不是只有光标那一截。
        */
        const blocks = new Map<string, ElementNode>();

        /*
          ⚠️ `getTopLevelElement()` 的返回类型是 `ElementNode | DecoratorNode`，
          要自己收窄。装饰节点（表格、公式、照片组……）没有对齐可言 —— 它整个是
          一个原子块，没有「文字怎么分布」这件事。
        */
        const consider = (node: LexicalNode | null) => {
          const block = node?.getTopLevelElement();

          if ($isElementNode(block)) blocks.set(block.getKey(), block);
        };

        if (selection.isCollapsed()) {
          consider(selection.anchor.getNode());
        } else {
          for (const node of selection.getNodes()) consider(node);
        }

        for (const block of blocks.values()) {
          /*
            两端分散 = 两个格式要素：
              · 块的对齐设成 justify —— 除最后一行外的行都铺满
              · 在块的 __style 上挂一条标记 —— 由 AlignLastPlugin 同步成 DOM 属性，
                CSS 接住之后最后一行也铺满

            ⚠️ 切到其余四种时要把那条标记**清掉**。不清的话，一个左对齐的段落
            最后一行仍然会被拉满 —— 而它看起来像是「左对齐坏了」。
          */
          block.setFormat(distributed ? "justify" : align);
          $setState(
            block,
            alignLastState,
            distributed ? ALIGN_LAST_VALUE : "",
          );
        }
      });
    },
    [editor],
  );

  /**
   * 插入一张表格。
   *
   * ⚠️ **不能派发 `INSERT_TABLE_COMMAND`。** 那个命令内部走 `$createTableNode()`，
   * 而那个工厂里硬编码了 `@lexical/table` 的官方类 —— 与注册表里的
   * `ContentTableNode` 对不上，Lexical 会直接抛「type 与注册的节点不匹配」。
   *
   * 自己建节点是继承官方节点之后必须付的代价：所有官方的创建入口都不能再用了。
   */
  const insertTable = React.useCallback(() => {
    editor.update(() => {
      const table = new ContentTableNode();
      const rows = 3;
      const columns = 3;

      for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
        const row = $createTableRowNode();

        for (let columnIndex = 0; columnIndex < columns; columnIndex += 1) {
          // 第一行是表头 —— 三线表认的就是它下面那条粗线。
          const cell = $createTableCellNode(rowIndex === 0 ? 1 : 0);

          cell.append($createParagraphNode());
          row.append(cell);
        }

        table.append(row);
      }

      $insertNodeToNearestRoot(table);
    });
  }, [editor]);

  /**
   * 插入一张下载卡片。
   *
   * ⚠️ 走表单（`useModal` 那套），不是「插一个空的再编辑」。
   *
   * 与提示区、横幅、标签那三个相反 —— 那三个的正文是短文本、语气是个枚举，
   * 插进去看着它改就行。而一张下载卡片有八项，且**没有一项在插入时看得出来对不对**：
   * 资源名、地址、提取码、解压密码，全都得填。插一个空壳再逐项补，等于让作者
   * 先看到一张写着「未命名资源」的空卡片。
   *
   * 表单还挡得住「地址为空就插进去」——必填那一条是弹窗给的，比事后发现一张
   * 点不动的卡片要好。
   */
  /**
   * 插一块相册。
   *
   * ⚠️ **取消时什么都不做** —— 不是「插一块空的」。
   *
   * 空相册块在编辑器里只是一行「空相册」，作者还得再点开它去挑 —— 而刚才那一次
   * 选择器里他明明可以直接挑。取消的语义是「这一趟不算数」。
   */
  const insertGallery = React.useCallback(async () => {
    const picked = await picker.pickMany("images");

    if (picked === null) return;

    insertNode(() => createGallery(toGalleryImages(picked), LAYOUT_ROW));
  }, [insertNode, picker]);

  /**
   * 插一段对话。
   *
   * ⚠️ 表单**预填两个人**，不是空的。
   *
   * 之前预填的是一段两行的示例文字（「甲：\n乙：」），因为那时表单是一个多行框、
   * 而那套写法不写出来猜不到。现在表单是结构化的 —— 预填两个名字，作者往下敲字
   * 就行，比让他先学会一个格式再删掉那个格式容易。
   */
  const insertChat = React.useCallback(async () => {
    const next = await openChatForm({
      participants: [
        { id: "p1", name: "甲" },
        { id: "p2", name: "乙" },
      ],
      messages: [],
    });

    // 取消 = 这一趟不算数。
    if (next === null) return;

    // 一句都没写就别插 —— 一个空对话框在正文里只是一块占地方的边框。
    if (next.messages.length === 0) return;

    insertNode(() => createChat(next.participants, next.messages));
  }, [insertNode, openChatForm]);

  const insertDownloadCard = React.useCallback(async () => {
    const values = await openInsertForm({
      title: "插入下载卡片",
      // 下载地址与图标那两格各带一个挑选按钮 —— 哪一格配哪个选择器只有那一处说了算。
      fields: downloadCardFields(picker.pick),
    });

    // ⚠️ 取消时什么都不做 —— 不是「用空值插一个」。
    if (values === null) return;

    insertNode(() => createDownloadCard(toDownloadCard(values)));
  }, [insertNode, openInsertForm, picker.pick]);

  /**
   * 插一条公式，并让它自己进入编辑态。
   *
   * 行内与居中走**同一个**动作，只差 `displayMode` —— 那两种的数据完全同形，差别只在
   * 排版。给它们各写一个入口函数的话，将来给「插入公式」再加一步（比如记住上次用的
   * 是行内还是块级）就得改两处。
   */
  const insertFormula = React.useCallback(
    (displayMode: boolean) => {
      /*
        ⚠️ 插进去就完事，不需要告诉谁「请进入编辑态」。

        空的公式**自己就是输入框**（见 `node-renderers/katex.tsx` 里那个判据），
        所以作者放下光标就能写。给这件事另做一套跨模块的信号是多余的。
      */
      insertKatexNode(editor, displayMode);
    },
    [editor],
  );

  /**
   * 打开链接浮窗。打开时的选区、预填与锚点由调用方算好；浮动层打开期间不再读
   * 正文选区，因此作者在正文里移动光标不会改变提交落点。
   */
  const openLinkForm = React.useCallback(
    (input: Omit<OpenLinkForm, "token" | "editorRoot">) => {
      const root = editor.getRootElement();

      if (root === null) return;

      linkFormSeq.current += 1;
      setLinkForm({
        ...input,
        token: linkFormSeq.current,
        editorRoot: root,
      });
    },
    [editor],
  );

  /**
   * 正文里点击已有链接时打开编辑浮窗。
   *
   * 判据分两步：指针落在 `<a>` 上，且该元素正是某条链接节点的宿主元素。装饰节点
   * 里的链接不在此列，行为保持原样。
   *
   * `mousedown` 先拦默认行为：不拦的话浏览器会先落一次光标与选区，随后浮窗再开，
   * 同一个点击看起来发生两次动作。`click` 才真正打开，并把选区落到链接末尾，
   * 供提交、取消与 Esc 沿用既有路径还原。
   *
   * 代价是链接上起拖不能做局部选择；需要选中链接里的文字时，从链接外起拖。
   */
  const prepareLinkClick = React.useCallback(
    (event: MouseEvent) => {
      if (!isPlainPrimaryClick(event)) return;

      const anchor = linkAnchorOfEvent(editor, event);

      if (anchor === null) return;

      const matched = editor
        .getEditorState()
        .read(() => $linkNodeAtElement(editor, anchor) !== null);

      if (!matched) return;

      event.preventDefault();
    },
    [editor],
  );

  const openLinkOnClick = React.useCallback(
    (event: MouseEvent) => {
      if (!isPlainPrimaryClick(event)) return;

      const anchorElement = linkAnchorOfEvent(editor, event);

      if (anchorElement === null) return;

      const frozen = documentRectOfElement(anchorElement);

      if (frozen === null) return;

      /*
        链接元素还在文档里时按当前位置重测，滚动与改窗口都跟得住；链接被删除后
        退回最后一次量到的位置，浮层不会跳到别处。
      */
      const anchor: PopoverDocumentRect = {
        ...frozen,
        remeasure: () =>
          anchorElement.isConnected
            ? documentRectOfElement(anchorElement)
            : null,
      };

      editor.update(
        () => {
          const link = $linkNodeAtElement(editor, anchorElement);

          if (link === null) return;

          event.preventDefault();

          link.selectEnd();

          const selection = $getSelection();

          if (!$isRangeSelection(selection)) return;

          openLinkForm({
            mode: "edit",
            initialUrl: link.getURL(),
            initialText: link.getTextContent(),
            initialCard: $isLinkCardEnabled(link),
            cardAvailable: $cardTargetAvailable(),
            selection: selection.clone(),
            anchor,
          });
        },
        { discrete: true },
      );
    },
    [editor, openLinkForm],
  );

  /*
    链接编辑入口绑定在编辑器根元素上，而不是工具栏自身：根元素由 ContentEditable
    在挂载后交给编辑器，注册监听要等根元素出现，切换根元素时要换到新元素上。
  */
  React.useEffect(() => {
    let attached: HTMLElement | null = null;

    const detach = () => {
      if (attached === null) return;

      attached.removeEventListener("mousedown", prepareLinkClick);
      attached.removeEventListener("click", openLinkOnClick);
      attached = null;
    };

    const unregister = editor.registerRootListener((root) => {
      detach();

      if (root === null) return;

      attached = root;
      root.addEventListener("mousedown", prepareLinkClick);
      root.addEventListener("click", openLinkOnClick);
    });

    return () => {
      unregister();
      detach();
    };
  }, [editor, openLinkOnClick, prepareLinkClick]);

  /**
   * 链接：新建、包住选中的一段字、或者改已有的那一条。
   *
   * 三种处境走同一个浮窗，只有预填不同。表单里的「显示文字」预填选中的原文
   * （新建时）或链接当前的文字（编辑时），作者只填地址就能用。
   *
   * 与自动识别是两件事：作者打出来的地址由 AutoLinkPlugin 认成链接，属于常态；
   * 该入口服务的是「给一段已经写好的文字配上地址」。
   *
   * 浮窗在打开时读一次选区与卡片判据，并冻结光标位置；提交、取消与 Esc 关闭时
   * 把焦点交还编辑器。于是浮窗开着、作者在正文里点过之后，落点仍按打开时的选区
   * 决定。
   */
  const insertLink = React.useCallback(
    (trigger: HTMLElement) => {
      const root = editor.getRootElement();

      if (root === null) return;

      const target = editor.getEditorState().read(() => {
        const context = readLinkContext();

        if (context === null) return null;

        const selection = $getSelection();

        if (!$isRangeSelection(selection)) return null;

        return {
          context,
          selection: selection.clone(),
          cardAvailable: $cardTargetAvailable(),
        };
      });

      if (target === null) return;

      /*
        锚点优先取光标。量不到光标时退回触发按钮：编辑器根元素的底边在正文末端，
        以根元素定位会让浮窗落在离光标很远的位置。
      */
      const anchor = frozenCaretAnchor(root) ?? documentRectOfElement(trigger);

      if (anchor === null) return;

      const context = target.context;

      openLinkForm({
        mode: context.mode,
        initialUrl: context.mode === "edit" ? context.url : "",
        initialText: context.text,
        initialCard: context.mode === "edit" ? context.card : true,
        cardAvailable: target.cardAvailable,
        selection: target.selection,
        anchor,
      });
    },
    [editor, openLinkForm],
  );

  const linkMenuItems = React.useMemo<readonly MenuItem[]>(() => [{
    id: "edit-link", group: 50, order: 0, icon: LinkIcon,
    label: (context) => menuNode(context, "link", "autolink") ? "编辑链接" : "添加链接",
    visible: (context) => context.selection === "range" && !menuNode(context, "code"),
    run: ({ context }) => insertLink(context.target),
  }], [insertLink]);
  useEditorMenuItems(linkMenuItems);

  const dismissLink = React.useCallback(
    (reason: LinkDismissReason) => {
      const saved = linkForm?.selection ?? null;

      setLinkForm(null);

      /*
        点外部关闭时只把焦点交还编辑器，不还原打开时的选区：浮窗打开期间正文仍
        可编辑，作者可能在正文里移动过光标。

        焦点要等本轮事件走完再交还：浏览器在 mousedown 之后才执行默认动作，
        点中不可聚焦的区域会把焦点落到 body。落在别的控件上说明作者要点该控件，
        此时不抢焦点。
      */
      if (reason === "outside") {
        window.setTimeout(() => {
          const active = document.activeElement;

          if (active === null || active === document.body) editor.focus();
        }, 0);
        return;
      }

      restoreSelection(editor, saved);
      editor.focus();
    },
    [editor, linkForm],
  );

  const submitLink = React.useCallback(
    (values: LinkFormValues) => {
      const saved = linkForm?.selection ?? null;

      setLinkForm(null);
      restoreSelection(editor, saved);
      editor.focus();
      applyLink(editor, {
        url: values.url,
        text: values.text,
        card: values.card,
      });
    },
    [editor, linkForm],
  );

  /**
   * 插入一个提示区。
   *
   * ⚠️ 它**不问表单**：插进去就是一块活的，语气先给 `note`、正文留空（块上会
   * 显示一个占位提示），随后用块旁边那个省略号按钮改。
   *
   * 理由是「先看到再决定」：走表单的话，作者在按下插入之前看不到这一块长什么样，
   * 语气选错了要插完再看、看完再删、删了重来。
   *
   * ⚠️ 正文是节点上的**纯文本**字段，不是子节点 —— 见
   * `node-renderers/alert-quote.tsx` 那段说明。DecoratorNode 不接收键盘输入，
   * 所以改内容走的是省略号面板里的输入框，而不是光标进去敲。
   */
  const insertCallout = React.useCallback(() => {
    insertNode(() => createAlertQuote("note", DEFAULT_BLOCK_CONTENT));
  }, [insertNode]);

  /**
   * 插入图片：打开相册选择器，选中的媒体记录落成块级图片节点。
   *
   * ⚠️ 这里先前弹的是 `window.prompt`，问一个图片地址。那条路的毛病不只是难看：
   *
   *   · 它只认地址，而作者手上通常是一个**已经在站内**的文件 —— 逼人先去别处
   *     复制出地址再回来粘，而站内明明已经有相册；
   *   · 它给不出尺寸、缩略图、上传时间，选错一张只有贴进正文才发现；
   *   · 它阻塞整个页面，而且样式完全不受我们控制。
   *
   * 换成项目里标准的相册弹窗之后，选中的是一条媒体记录 —— 于是 `url` 与
   * 尺寸都是确定的，不需要作者提供。
   */
  const insertImage = React.useCallback(() => {
    setOpenGallery(true);
  }, []);

  // ⚠️ `blockType` 对两种列表都是 `list`，要分开高亮只能看标签名。
  const isBulletList = blockType === "list" && blockTag === "ul";
  const isOrderedList = blockType === "list" && blockTag === "ol";
  // 待办列表的标签名与无序列表相同（都是 ul），区分它的是 listType。
  const isCheckList = isBulletList && listType === "check";

  /*
    当前块在这个下拉里对应哪一项。

    ⚠️ 判据是「**当前这个块是什么**」，不是「上一段选中过什么」—— 下拉的收起态
    是常驻显示的，光标移进一个标题时它必须跟着变。`blockType` 只说 `heading`，
    具体是几级在 `blockTag` 上（见 `use-selection-format.ts`）。
  */
  const currentBlockValue =
    blockType === "heading" && blockTag !== null
      ? blockTag
      : blockType === "paragraph"
        ? "paragraph"
        : "";

  /**
   * 当前块采用哪一种对齐 —— 「排版」下拉的选中标记与触发按钮图标均读取该值。
   *
   * 判据中须计入 `text-align-last`：「两端分散」在 Lexical 中无对应取值，
   * 实际落成 `justify` 加一条附加声明（见 `setAlign`）。因此：
   *
   *   · 先看该附加声明 —— 存在即「两端分散」；
   *   · `justify` 一项须排除分散，否则两项会同时亮起；
   *   · 其余三项直接比较块属性。
   *
   * 先前此处仅写入 `justify` 的排除逻辑，`distributed` 会落到
   * `elementFormat === value`，而块属性从不取 `distributed` —— 于是「两端分散」
   * 一项永不亮起，作者无法看出当前为分散对齐。
   */
  const alignActive = (value: AlignmentValue) => {
    if (value === "distributed") return distributedStyle;

    if (value === "justify") {
      return elementFormat === "justify" && !distributedStyle;
    }

    return elementFormat === value;
  };

  return (
    <div className="flex flex-wrap items-center gap-0.5">
      {/* 历史 */}
      <ToolButton
        label="撤销"
        icon={UndoIcon}
        onClick={() => editor.dispatchCommand(UNDO_COMMAND, undefined)}
      />
      <ToolButton
        label="重做"
        icon={RedoIcon}
        onClick={() => editor.dispatchCommand(REDO_COMMAND, undefined)}
      />

      <Divider />

      {/*
        字体与字号。

        ⚠️ 它们不回显成两排按钮，而是两个下拉 —— 字族有四种、字号有六档，
        全部摊开要占掉十几个按钮位，而这一条工具栏里比它们常按的东西多得多。
        下拉里仍然显示当前值，所以「现在是什么」这条信息没有丢。
      */}
      <Select
        mobile="menu"
        /*
          ⚠️ `items` 不是可选的。

          Base UI 的文档原话：指定之前，`Select.Value` 渲染的是**原始值**而不是
          标签。字族那几个原始值是一整串 CSS 字族表，不传这个的话，收起态显示的是
          `'Songti SC', 'SimSun', …` 那一长条。
        */
        items={FONT_FAMILIES}
        value={fontFamily === "" ? DEFAULT_STYLE : fontFamily}
        onValueChange={(value) =>
          patchStyle("font-family", value === DEFAULT_STYLE ? null : value)
        }
      >
        <SelectTrigger
          size="sm"
          aria-label="字体"
          className="h-7 w-[4.5rem] shrink-0 border-none px-1.5 text-xs text-muted-foreground shadow-none"
        >
          <SelectValue placeholder="字体" />
        </SelectTrigger>
        <SelectContent>
          {FONT_FAMILIES.map((item) => (
            <SelectItem key={item.label} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/*
        ⚠️ 这一个下拉**就是**块级选择器 —— 它取代了先前那四个平铺的按钮
        （正文 / 一级标题 / 二级标题 / 三级标题），以及一个独立的大中小字号。

        选它就等于把光标所在的块换成那一级，不是一个只改外观的字号。
      */}
      <Select
        mobile="menu"
        items={BLOCK_OPTIONS}
        value={currentBlockValue}
        onValueChange={(value) =>
          setBlock(value as Parameters<typeof setBlock>[0])
        }
      >
        <SelectTrigger
          size="sm"
          aria-label="段落级别"
          className="h-7 w-[5.5rem] shrink-0 border-none px-1.5 text-xs text-muted-foreground shadow-none"
        >
          <SelectValue placeholder="正文" />
        </SelectTrigger>
        <SelectContent>
          {BLOCK_OPTIONS.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Divider />

      {/* 块类型 */}
      <ToolButton
        label="引用"
        icon={QuoteIcon}
        active={blockType === "quote"}
        onClick={() => setBlock("quote")}
      />
      <ToolButton
        label="代码块"
        icon={CodeIcon}
        active={blockType === "code"}
        onClick={() => setBlock("code")}
      />

      {/*
        提示区与图片自插入菜单移至此处，紧邻引用 / 代码块。

        理由与插入菜单的分类原则相反：配图、添加提示区在写作过程中反复出现，
        一篇文章里可能不止一次；插入菜单收纳表格、公式、相册等一次性动作。
        两者均属于「先落一个可直接使用的内容」——

          · 提示区插入后即为可编辑块，语气先给 note、正文留空并以占位提示引导
            （见下方 `insertCallout` 说明）；
          · 图片直接打开相册选择器，选中的媒体记录即确定的地址与尺寸。

        留在「+」里时，作者须先想起插入菜单内另有图片入口，而该入口本应随手可达。
      */}
      <ToolButton
        label="提示区"
        icon={MessageSquareWarningIcon}
        onClick={() => insertCallout()}
      />
      <ToolButton
        label="图片"
        icon={ImageIcon}
        onClick={() => insertImage()}
      />

      <Divider />

      {/* 列表 */}
      <ToolButton
        label="无序列表"
        icon={ListIcon}
        active={isBulletList}
        onClick={() =>
          isBulletList
            ? editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined)
            : editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined)
        }
      />
      <ToolButton
        label="有序列表"
        icon={ListOrderedIcon}
        active={isOrderedList}
        onClick={() =>
          isOrderedList
            ? editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined)
            : editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined)
        }
      />
      <ToolButton
        label="待办列表"
        icon={ListChecksIcon}
        active={isCheckList}
        onClick={() =>
          isCheckList
            ? editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined)
            : editor.dispatchCommand(INSERT_CHECK_LIST_COMMAND, undefined)
        }
      />

      <Divider />

      {/* 行内格式 */}
      {/*
        文字颜色与荧光笔。机制一样（都是给选中的文字加一条行内样式），
        **但色不是同一套**，所以是两个组件：

          文字颜色  `--palette-*`，十二档饱和色
          荧光笔    `--hl-*`，五档低饱和底色，浅色 24%、深色 48%

        ⚠️ 荧光笔**不再用** `FORMAT_TEXT_COMMAND, "highlight"` 那个格式位。
        格式位是一个布尔值，表达不了「高亮成哪一种颜色」。
      */}
      <TextColorMenu />
      <HighlightMenu />

      {INLINE_FORMATS.map((item) => {
        const icons: Record<string, LucideIcon> = {
          bold: BoldIcon,
          italic: ItalicIcon,
          underline: UnderlineIcon,
          strikethrough: StrikethroughIcon,
          code: CodeIcon,
        };

        return (
          <ToolButton
            key={item.format}
            label={item.label}
            icon={icons[item.format] ?? BoldIcon}
            active={has(item.format)}
            onClick={() =>
              editor.dispatchCommand(FORMAT_TEXT_COMMAND, item.format)
            }
          />
        );
      })}

      {/*
        ⚠️ 链接**从插入菜单挪到了这里**（站主 2026-09-19 明确），就摆在行内代码后面。

        理由与插入菜单那条相反：插入菜单收的是「一次性」的东西（表格、公式、相册），
        而链接是行内格式 —— 它作用于选中的文字，与加粗、行内代码是同一类动作，也会
        在写作过程中反复用到。摆在插入菜单里，作者得先想起来「插入」里还有个链接。

        图标与文章卡片**必须不同**。两者先前都是 `LinkIcon`，而一个是挑本站文章、
        一个是给选中文字挂地址，长得一样只让人点错。
      */}
      <ToolButton
        label="链接"
        icon={LinkIcon}
        onClick={(event) => insertLink(event.currentTarget)}
      />

      <Divider />

      {/*
        五个对齐按钮收进一个「排版」下拉。

        五者属于同一个决定（一段文字只能有一种对齐），平铺为五个按钮相当于把
        一条单选组拆成五次点击；其中「两端分散」使用频率很低，却长期占用一个
        常驻位置。收起后工具栏宽度减少，常驻按钮仍须说明「当前是什么对齐」——
        图标跟随当前项、存在选中项时高亮，见 `align-menu.tsx`。

        菜单的弹出层处理（不夺焦、夹进视口、Esc 与点外部收起）全部位于
        `align-menu.tsx`；此处仅把 `ALIGNMENTS` 与 `alignActive` 传入 —— 五个
        选项的定义与选中判据仍只有一份。
      */}
      <AlignMenu entries={ALIGNMENTS} isActive={alignActive} onAlign={setAlign} />

      <Divider />

      {/*
        插入类的东西收进一个溢出菜单。

        它们是**一次性的** —— 一篇文章里插几次表格、几次公式就完了，而加粗、列表
        那些是边写边按的。十来个插入按钮平铺在工具栏上，占掉的是每一次写作都要经过
        的位置，换来的却是偶尔才按一次的东西。

        本表不含提示区与图片：两者属于反复出现的动作，已移至常驻工具栏
        引用 / 代码块旁边（见上方说明）。后续若需移动其他项，先判断其类别 ——
        一处少一项、别处多一项，作者才不会在同一个动作的两个入口之间犹豫。
      */}
      <InsertMenu
        entries={[
          {
            id: "banner",
            label: "横幅",
            icon: MegaphoneIcon,
            onPick: () =>
              insertNode(() => createBanner("note", DEFAULT_BLOCK_CONTENT)),
          },
          {
            id: "tag",
            label: "标签",
            icon: TagIcon,
            onPick: () => insertNode(() => createTag(DEFAULT_TAG_TEXT)),
          },
          {
            id: "katex-inline",
            label: "行内公式",
            icon: SigmaIcon,
            /*
              ⚠️ 不弹表单 —— 插一条空的，光标直接进编辑态。

              公式是边写边看的东西：先弹一个框让作者盲填一段 LaTeX、确定之后才看到
              结果，等于把「写」与「看」分成两步，而他本来只需要一步。见
              `lib/lexical/katex-node.ts` 的 `insertKatexNode`。
            */
            onPick: () => insertFormula(false),
          },
          {
            id: "katex-block",
            label: "居中公式",
            icon: RadicalIcon,
            onPick: () => insertFormula(true),
          },
          {
            id: "spoiler",
            label: "剧透",
            icon: EyeOffIcon,
            /*
              剧透无表单，且仅在选中文字时可用（站主 2026-09-20 定）。

              先前保留过「放一个空的，让光标落进去接着打字」一条路径，实做不成：
              空的行内元素节点在 Lexical 里无位置可落光标，进去也写不出字，屏幕上
              只剩一条盖着的细边 —— 作者看到的是「按了没反应，还多出一条删不掉的黑
              条」，正文里平白多出一块排版。去掉之后，正文里不会再出现无内容的剧透。

              未选中文字时置灰，把「为何按不动」提前说出来。
            */
            /*
              剧透走的是 `insertSpoiler`，不是 `insertNode`。

              选中文字之后按下去有两个方向：选中的文字本就被剧透包着即拆掉，否则即
              包上。该函数把两种一起管了，见 `blocks.ts`。
            */
            /*
              插入之后必须把焦点还给编辑器，与浮层几处同一个规矩。

              点菜单会让可编辑区失焦（菜单在 `onMouseDown` 里拦了默认行为，选区还在，
              但浏览器里的真光标停在触发按钮上）。不还回去的话，接着敲的字哪儿也去
              不了。
            */
            disabled: !hasTextSelection,
            onPick: () => {
              insertSpoiler(editor);
              editor.focus();
            },
          },
          {
            id: "gallery",
            label: "相册",
            icon: ImagesIcon,
            /*
              ⚠️ 插进来的默认是**横排**（`LAYOUT_ROW`），不是网格。

              相册在文章里的作用是「一次给几张」，横着一条读起来像带子、看不完可以
              滑；网格会让它变成一块占满屏幕的方块，把正文冲散。作者想要网格可以去
              块上的省略号里改，而反过来（默认网格、想变横排）更多的是一种修正。

              📌 选择器是**多选**的，顺序就是作者点选的顺序 —— 而那就是图片在
              这一块里的排列顺序。
            */
            onPick: () => void insertGallery(),
          },
          {
            id: "chat",
            label: "对话",
            icon: MessagesSquareIcon,
            onPick: () => void insertChat(),
          },
          /*
            本项是文章卡片，不是链接卡片。

            两个东西技术上同源（都落成一张带图带字的卡），但属于两个功能、两种版式：

              文章卡片  从本站挑一篇（文章 / 随笔 / 瞬息），左边固定 4:3 封面
              链接卡片  一条孤立的站外地址，前台现去抓 SEO 信息，不带图标位

            本项先前叫「链接卡片」，而且图标与下面真正的「链接」一项是同一个。
            作者点进去看到的是「挑一篇本站文章」，与名字对不上。
          */
          {
            id: "article-card",
            label: "文章卡片",
            icon: NewspaperIcon,
            onPick: (anchor) => setOpenPicker({ anchor }),
          },
          {
            id: "download-card",
            label: "下载卡片",
            icon: DownloadIcon,
            onPick: () => void insertDownloadCard(),
          },
          {
            id: "table",
            label: "表格",
            icon: TableIcon,
            onPick: () => insertTable(),
          },
          {
            id: "hr",
            label: "分隔线",
            icon: MinusIcon,
            /*
              ⚠️ 直接造节点，**不**派发 `INSERT_HORIZONTAL_RULE_COMMAND`。
              那条命令本仓没人监听 —— 见 `config.ts` 里 `createHorizontalRuleNode`
              那段。派发出去只会静默失败。
            */
            onPick: () => insertNode(() => createHorizontalRuleNode()),
          },
        ]}
      />

      {openPicker ? (
        <LinkCardPicker
          anchor={openPicker.anchor}
          onCancel={() => {
            setOpenPicker(null);
            // 与表单那条一样：关掉要把焦点还回编辑器。
            editor.focus();
          }}
          onPick={(target) => {
            /*
              ⚠️ 顺序：**先插入，再把焦点还给编辑器**。

              这个浮层里有一个输入框，它一定抢走了编辑器的焦点。而插入依赖编辑器的
              选区 —— 反过来写的话，焦点回来之前选区已经被换掉了，命令落在空处，
              症状是「点了没反应」。

              节点的字段全部来自 `target`，所以卡片**不发任何请求** —— 那是
              `node-renderers/link-card.tsx` 里定下的形状。
            */
            insertNode(() =>
              createLinkCard({
                url: target.url,
                source: target.source,
                id: target.id,
                title: target.title,
                description: target.description ?? undefined,
                cover: target.cover ?? undefined,
                views: target.views,
                likes: target.likes,
                comments: target.comments,
              }),
            );

            setOpenPicker(null);
            editor.focus();
          }}
        />
      ) : null}

      {openGallery ? (
        <MediaGalleryModal
          collectionLabel="相册"
          onClose={() => {
            setOpenGallery(false);
            // 与另两个浮层一样：关掉要把焦点还回编辑器，否则下一次插入落点不对。
            editor.focus();
          }}
          onPick={(media) => {
            /*
              ⚠️ 图片是块级节点，交给 `insertNode` 分派 —— 它会把节点提到最近的
              根级位置，并补一个空段落好让光标有地方待。

              ⚠️ 不用 `media.alt`：媒体表里没有这一列（见 schema 的 media 表）。
              拿文件名当替代文字，至少比空串有信息量。
            */
            insertNode(() => createImageNode(media.url, media.filename));

            setOpenGallery(false);
            editor.focus();
          }}
        />
      ) : null}

      {linkForm === null ? null : (
        <LinkFormPopover
          key={linkForm.token}
          mode={linkForm.mode}
          anchor={linkForm.anchor}
          editorRoot={linkForm.editorRoot}
          initialUrl={linkForm.initialUrl}
          initialText={linkForm.initialText}
          initialCard={linkForm.initialCard}
          cardAvailable={linkForm.cardAvailable}
          onSubmit={submitLink}
          onDismiss={dismissLink}
        />
      )}

      {picker.element}
    </div>
  );
}

/**
 * 三种插入表单的规格：问哪些字段、填完之后造一个什么节点。
 *
 * ⚠️ 把「问什么」与「造什么」放在一起，而不是在 JSX 里按 kind 写一串 if ——
 * 那样每加一种插入要改三处（状态联合类型、按钮、表单分支），而漏改其中一处的
 * 表现是「点了没反应」。
 */
/**
 * 一条插入规格：问什么、填完之后造什么。
 *
 * ⚠️ `insert` 收的是**工厂**，不是造好的节点。
 *
 * 造节点这件事必须在 `editor.update()` 里发生（见 `blocks.ts` 的 `insertNode`），
 * 所以这里只交出「怎么造」，不交出「造好的东西」。
 */

/**
 * 提示区。
 *
 * ⚠️ 它不在 `FORM_SPECS` 里：那些规格的 `apply` 走的是 `insertNode`（按
 * `isInline()` 分派），而提示区的节点是用它**自己的 `importJSON`** 造的，
 * 插入方式也不同。硬并进去要在 `apply` 里塞一个分支，那比单独放一份更难读。
 */
