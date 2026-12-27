"use client";

import { INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND } from "@lexical/list";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $createHeadingNode, $createQuoteNode } from "@lexical/rich-text";
import { $setBlocksType } from "@lexical/selection";
import {
  $createParagraphNode,
  $getSelection,
  $isRangeSelection,
  FORMAT_TEXT_COMMAND,
  getNearestEditorFromDOMNode,
  type TextFormatType,
} from "lexical";
import {
  BoldIcon,
  CodeIcon,
  ExpandIcon,
  Heading1Icon,
  Heading2Icon,
  ImageIcon,
  ItalicIcon,
  ListIcon,
  ListOrderedIcon,
  PenLineIcon,
  QuoteIcon,
  StrikethroughIcon,
  UnderlineIcon,
  WandSparklesIcon,
  type LucideIcon,
} from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { HighlightMenu } from "@/components/editor/highlight-menu";
import { TextColorMenu } from "@/components/editor/text-color-menu";
import { INLINE_FORMATS, useSelectionFormat } from "@/components/editor/use-selection-format";
import { cn } from "@/lib/utils";

/**
 * 选中一段文字时浮出来的快捷工具条。
 *
 * ── 它与顶部那条常驻工具栏的分工 ────────────────────────────────────────
 * 这一条只放最常按的几个（行内格式 + 标题 + 引用 + 列表），图的是**手不离开
 * 正文**；全部能力在顶部那一条里。两者共用 `useSelectionFormat` 的同一份状态，
 * 所以不会出现「上面亮着加粗、下面没亮」这种自相矛盾。
 *
 * ── 定位的两个细节，都不是可选的 ────────────────────────────────────────
 * 1. **挂在 `document.body` 上**（portal）。编辑器外面套着一层带 `overflow`
 *    的容器，直接在原地渲染会被裁掉 —— 表现为工具条只露出上半截。
 * 2. **用 `position: fixed` + 视口坐标**。`getBoundingClientRect()` 给的本来
 *    就是视口坐标，换成绝对定位就得把它换算回文档坐标，而页面一滚动那份换算
 *    会立刻过期。
 *
 * 工具栏只随文本选区显示。光标位置的写作操作由上下文菜单承载。
 */
type Placement = { left: number; top: number } | null;

/** 工具条上的 AI 动作。用途键与 `05-capabilities` 的写作+、文笔提升、内容配图一致。 */
export type FloatingToolbarAiAction = "expand" | "continue" | "polish" | "image";

const AI_ACTIONS: {
  action: FloatingToolbarAiAction;
  label: string;
  icon: LucideIcon;
}[] = [
  { action: "expand", label: "扩写", icon: ExpandIcon },
  { action: "continue", label: "续写", icon: PenLineIcon },
  { action: "polish", label: "文笔提升", icon: WandSparklesIcon },
  { action: "image", label: "配图", icon: ImageIcon },
];

export type FloatingToolbarProps = {
  /**
   * AI 动作入口。给出时在工具条末段追加「扩写」「续写」「文笔提升」三项，缺省时
   * 保持原有格式按钮。请求由调用方发起，工具条只上报动作名。
   */
  onAiAction?: (action: FloatingToolbarAiAction) => void;
  /** 只渲染列出的动作，按能力开关分别隐藏。缺省渲染三项。 */
  aiActions?: readonly FloatingToolbarAiAction[];
};

function ToolbarButton({
  label,
  icon: Icon,
  active,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  /** 切换型按钮的按下态。纯动作按钮省略，避免被读成开关。 */
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      /*
        ⚠️ 按下时不能让它抢走焦点 —— 否则编辑器失焦、选区消失，
        格式还没应用上就已经没有作用对象了。
      */
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex size-7 items-center justify-center rounded-md transition-colors",
        active
          ? "bg-primary/15 text-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Icon className="size-3.5" />
    </button>
  );
}

const INLINE_ICONS: Record<string, LucideIcon> = {
  bold: BoldIcon,
  italic: ItalicIcon,
  underline: UnderlineIcon,
  strikethrough: StrikethroughIcon,
  code: CodeIcon,
};

export function FloatingToolbar({
  onAiAction,
  aiActions,
}: FloatingToolbarProps = {}) {
  const [editor] = useLexicalComposerContext();
  const { formats, blockType, blockTag } = useSelectionFormat();
  const [placement, setPlacement] = React.useState<Placement>(null);

  /*
    浮层贴边。窄屏上的按钮可能排成多行。渲染后按实际宽度与高度把中心收进视口，宽度不够时由
    容器折行 —— 折行后的宽度受 `max-w-[calc(100vw-1rem)]` 约束，因此两行一定在屏内。
  */
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const [clamped, setClamped] = React.useState<{ left: number; top: number } | null>(null);

  React.useLayoutEffect(() => {
    /* 浮层收起时不必清空：下一次出现由同一段量取在图前改到正确位置。 */
    if (placement === null) return;

    const element = panelRef.current;

    if (element === null) return;

    const measure = () => {
      const rect = element.getBoundingClientRect();
      const margin = 8;
      const half = rect.width / 2;
      const minLeft = margin + half;
      const maxLeft = Math.max(minLeft, window.innerWidth - margin - half);
      const left = Math.min(Math.max(placement.left, minLeft), maxLeft);
      /* 锚点是浮层底边（`translate(..., -100%)`），高度超出视口上缘时向下压。 */
      const top = Math.max(placement.top, rect.height + margin);

      setClamped((current) =>
        current !== null &&
        Math.abs(current.left - left) < 0.5 &&
        Math.abs(current.top - top) < 0.5
          ? current
          : { left, top },
      );
    };

    measure();
    window.addEventListener("resize", measure);

    const observer = new ResizeObserver(measure);
    observer.observe(element);

    return () => {
      window.removeEventListener("resize", measure);
      observer.disconnect();
    };
  }, [placement]);

  /*
    Portal 的目标只有浏览器里有 —— 组件虽然是 Client Component，Next 仍会在
    服务端预渲染一遍，那一次 `document` 不存在。

    ⚠️ 用 `useSyncExternalStore` 而不是「effect 里 setState」：后者在 React 19
    的 lint 里是一条错误（在 effect 里同步改状态会多渲染一轮），而这个 API 的
    第三个参数本来就是为「服务端快照」准备的。
  */
  const mounted = React.useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  // 使用选区的 DOM 矩形定位，避免在长段落中把浮层锚到段落首行。
  React.useEffect(() => editor.registerUpdateListener(() => {
    const selected = editor.getEditorState().read(() => {
      const selection = $getSelection();
      return $isRangeSelection(selection) && !selection.isCollapsed();
    });
    const domSelection = window.getSelection();
    const rect = selected && domSelection?.rangeCount && !domSelection.isCollapsed
      && getNearestEditorFromDOMNode(domSelection.anchorNode) === editor
      && getNearestEditorFromDOMNode(domSelection.focusNode) === editor
      ? domSelection.getRangeAt(0).getBoundingClientRect() : null;
    setPlacement(rect && (rect.width || rect.height)
      ? { left: rect.left + rect.width / 2, top: rect.top - 8 } : null);
  }), [editor]);

  React.useEffect(() => {
    const hide = () => setPlacement(null);
    const hideStaleSelection = () => {
      const selection = document.getSelection();
      const owner = getNearestEditorFromDOMNode(selection?.anchorNode ?? null);
      if (owner && (owner !== editor || selection?.isCollapsed)) hide();
    };
    document.addEventListener("selectionchange", hideStaleSelection);
    window.addEventListener("blur", hide);
    return () => {
      document.removeEventListener("selectionchange", hideStaleSelection);
      window.removeEventListener("blur", hide);
    };
  }, [editor]);

  const formatInline = React.useCallback(
    (format: TextFormatType) => {
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, format);
    },
    [editor],
  );

  /** 把选中的块换成另一种；再点一次回到普通段落。 */
  const setBlock = React.useCallback(
    (next: "h1" | "h2" | "quote") => {
      const already =
        next === "quote"
          ? blockType === "quote"
          : blockType === "heading" && blockTag === next;

      editor.update(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return;

        $setBlocksType(selection, () => {
          if (already) return $createParagraphNode();
          if (next === "quote") return $createQuoteNode();

          return $createHeadingNode(next);
        });
      });
    },
    [editor, blockType, blockTag],
  );

  if (!mounted || placement === null) return null;

  const aiItems =
    onAiAction === undefined
      ? []
      : aiActions === undefined
        ? AI_ACTIONS
        : AI_ACTIONS.filter((item) => aiActions.includes(item.action));

  // ⚠️ `blockType` 对两种列表都是 `list`，要分开高亮只能看标签名。
  const isBulletList = blockType === "list" && blockTag === "ul";
  const isOrderedList = blockType === "list" && blockTag === "ol";

  /*
    SSR 守卫。createPortal 的第二个参数在渲染期求值，而服务端没有 document。
    缺了该判断，编辑器整页在服务端渲染时抛 ReferenceError，浏览器拿到 500，
    而现场看到的是工具栏点了没反应，与根因隔得很远。
  */
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      /*
        ⚠️ `translate(-50%, -100%)` 让这个框以「选区中点」为锚 ——
        只设 left/top 的话，框的左上角会落在中点，看起来偏右下。
      */
      ref={panelRef}
      style={{
        left: clamped?.left ?? placement.left,
        top: clamped?.top ?? placement.top,
        transform: "translate(-50%, -100%)",
      }}
      className={cn(
        "fixed z-50 flex max-w-[calc(100vw-1rem)] flex-wrap items-center justify-center gap-0.5 rounded-lg border border-border",
        "bg-popover p-1 shadow-md",
      )}
    >
      {INLINE_FORMATS.map((item) => (
        <ToolbarButton
          key={item.format}
          label={item.label}
          icon={INLINE_ICONS[item.format] ?? BoldIcon}
          active={formats.includes(item.format)}
          onClick={() => formatInline(item.format)}
        />
      ))}

      {/*
        文字颜色与荧光笔（站主 2026-09-19 明确要放到此处）。

        它们与上面那几个是同一类动作 —— 都作用于选中的文字，也都是边写边用的，
        而不是「插一个块进去」那种一次性操作。

        ⚠️ `prefer="top"`：这一条浮在**选中文字的上方**，面板若按默认往下开，
        就会盖住刚选中的那一行 —— 而作者正看着那一行决定上什么色。
      */}
      <TextColorMenu prefer="top" />
      <HighlightMenu prefer="top" />

      <span className="mx-0.5 h-4 w-px bg-border" />

      <ToolbarButton
        label="一级标题"
        icon={Heading1Icon}
        active={blockType === "heading" && blockTag === "h1"}
        onClick={() => setBlock("h1")}
      />
      <ToolbarButton
        label="二级标题"
        icon={Heading2Icon}
        active={blockType === "heading" && blockTag === "h2"}
        onClick={() => setBlock("h2")}
      />
      <ToolbarButton
        label="引用"
        icon={QuoteIcon}
        active={blockType === "quote"}
        onClick={() => setBlock("quote")}
      />

      <span className="mx-0.5 h-4 w-px bg-border" />

      <ToolbarButton
        label="无序列表"
        icon={ListIcon}
        active={isBulletList}
        onClick={() =>
          editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined)
        }
      />
      <ToolbarButton
        label="有序列表"
        icon={ListOrderedIcon}
        active={isOrderedList}
        onClick={() =>
          editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined)
        }
      />

      {aiItems.length > 0 ? (
        <>
          <span className="mx-0.5 h-4 w-px bg-border" />
          {aiItems.map((item) => (
            <ToolbarButton
              key={item.action}
              label={item.label}
              icon={item.icon}
              onClick={() => onAiAction?.(item.action)}
            />
          ))}
        </>
      ) : null}
    </div>,
    document.body,
  );
}
