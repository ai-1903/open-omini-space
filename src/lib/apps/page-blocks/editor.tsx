"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  GripVerticalIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react";
import { animate } from "motion/react";
import * as React from "react";

import { EDITOR_POPOVER_ATTR } from "@/components/editor/floating-card";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EASE, motionDurationMs } from "@/lib/motion";
import { cn } from "@/lib/utils";

import { BlockCommonDrawer } from "./common-drawer";
import {
  PAGE_BLOCK_GROUPS,
  newBlockId,
  type PageBlock,
  type PageBlockCommon,
  type PageBlockType,
  type PageBlockWidth,
} from "./contract";
import { emptyPageBlock, PageBlockEditor, pageBlockLabel } from "./index";
import { MAX_PAGE_BLOCKS, parsePageBlocks } from "./values";

/** relatedTarget 是否落在编辑器浮窗内部。 */
function isEditorPopoverTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(`[${EDITOR_POPOVER_ATTR}], [data-editor-context-menu]`) !==
      null
  );
}

/** 命中文本输入区时放行浏览器原生右键菜单。 */
function isNativeTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;

  return (
    target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
    ) !== null
  );
}

const FULL_BLEED_DEFAULT_TYPES = new Set<PageBlockType>([
  "hero",
  "banner",
  "marquee",
  "showcaseStrip",
]);

function defaultWidthFor(type: PageBlockType): PageBlockWidth {
  return FULL_BLEED_DEFAULT_TYPES.has(type) ? "full" : "regular";
}

const WIDTH_BADGE_LABELS: Record<PageBlockWidth, string> = {
  compact: "紧凑",
  regular: "常规",
  wide: "更宽",
  full: "通栏",
};

/** 从块数据提取一行简短摘要，供折叠栏快速辨识。 */
function blockSummary(block: PageBlock): string {
  const customLabel = block.common?.label?.trim();
  if (customLabel) return customLabel;

  switch (block.type) {
    case "text":
      return "点击展开富文本编辑";
    case "heading":
      return block.title.trim() || block.eyebrow.trim() || "未填写标题";
    case "hero":
      return block.source === "site" ? "跟随站点设置" : "自定义首屏";
    case "profile":
      return block.source === "site" ? "跟随站点设置" : "自定义名片";
    case "liveText":
      return `${block.variant === "capsule" ? "胶囊" : "横幅"} · 最多 ${block.limit} 条`;
    case "gallery":
      return `最新 ${block.limit} 张照片`;
    case "moments":
      return `最新 ${block.limit} 条动态`;
    case "updateFrequency":
      return block.title.trim() || "站内更新热力图";
    case "siteStats":
      return block.title.trim() || `${block.metrics.length} 项站点统计`;
    case "featuredPhoto":
      return block.alt?.trim() || block.caption?.trim() || "高级照片";
    case "aggregate":
      return `${block.source === "article" ? "文章" : "随笔"} · ${block.limit} 条`;
    case "moment":
      return block.momentId ? "指定瞬息" : "最新一条瞬息";
    case "cta":
      return block.title.trim() || "未填写标题";
    case "timeline":
      return `${block.items.length} 个时间节点`;
    case "icon":
      return block.title.trim() || `${block.items.length} 个图标`;
    case "iframe":
      return block.src.trim() || "未填写地址";
    case "html":
      return block.html.trim() ? "自定义 HTML 代码" : "空白 HTML";
    case "divider":
      return block.variant === "space"
        ? "纯留白"
        : block.variant === "dashed"
          ? "虚线分割"
          : "细线分割";
    case "media":
      return `${block.items.length} 张图片`;
    case "linkGrid":
      return `${block.columns} 列 · ${block.items.length} 张链接卡`;
    case "callout":
      return block.title.trim() || block.content.trim().slice(0, 24) || "未填写内容";
    case "faq":
      return `${block.items.length} 条问答`;
    case "banner":
      return block.title.trim() || block.eyebrow.trim() || "未填写横幅标题";
    case "marquee":
      return `${block.items.length} 个滚动项`;
    case "showcaseStrip":
      return block.title.trim() || `${block.items.length} 张画廊卡片`;
  }
}

/** 深拷贝一块并生成新的稳定 ID。 */
function cloneBlock(block: PageBlock): PageBlock {
  const cloned = JSON.parse(JSON.stringify(block)) as PageBlock;
  return { ...cloned, id: newBlockId() };
}

/**
 * 后台块列表编辑（升级版，遵循设计定稿 g1-a）：
 *
 * - 非正文块支持 44px 单行折叠条与顶部「全部折叠 / 全部展开」；
 * - 正文块保留「单开并遮罩其它块」行为；
 * - 桌面端右键弹出级联上下文菜单（「编辑通用设置」「在块前/后插入……」等），
 *   手机与平板端在块头部显示「⋯」按钮共用同一套菜单并保留右键能力；
 * - 基于 @dnd-kit 支持拖拽排序：拖拽开始时自动收起正文遮罩并折叠全部非正文块，
 *   结束后恢复拖拽前展开态，若高度变化导致视野偏移则以非线性动画平滑滚动定位到被拖拽块。
 */
export function PageBlocksEditor({
  value,
  onChange,
  pageShowsToc = true,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  pageShowsToc?: boolean;
}): React.ReactNode {
  const parsed = parsePageBlocks(value);
  // 用户正在输入的地址可能暂时无效，保留本编辑器发出的草稿以便继续修改。
  const [draft, setDraft] = React.useState<{ blocks: PageBlock[] }>();
  const blocks = parsed?.blocks ?? (draft && draft === value ? draft.blocks : []);
  const canAdd = blocks.length < MAX_PAGE_BLOCKS;

  /** 当前展开编辑的正文块 id。`null` 表示全部收起。 */
  const [expandedTextId, setExpandedTextId] = React.useState<string | null>(
    null,
  );
  const activeTextId = blocks.some(
    (block) => block.type === "text" && block.id === expandedTextId,
  )
    ? expandedTextId
    : null;

  /** 非正文块的折叠集合（按 block.id 存储，换位不串位）。 */
  const [collapsedIds, setCollapsedIds] = React.useState<Set<string>>(
    () => new Set(),
  );

  /** 正在通过右侧抽屉编辑通用设置的块 id。 */
  const [editingCommonId, setEditingCommonId] = React.useState<string | null>(
    null,
  );

  /** 当前正在拖拽的块 id 与拖拽前折叠态快照。 */
  const [draggingId, setDraggingId] = React.useState<string | null>(null);
  const preDragCollapsedRef = React.useRef<Set<string> | null>(null);
  const [pendingScrollId, setPendingScrollId] = React.useState<string | null>(
    null,
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 180, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  /* 拖拽放手恢复展开后，若页面高度变化导致视野偏移，非线性平滑滚动定位到被拖块。 */
  React.useEffect(() => {
    if (!pendingScrollId) return;

    const targetId = pendingScrollId;

    let raf1 = 0;
    let raf2 = 0;
    let controls: { stop: () => void } | null = null;

    const stopOnUserInput = () => {
      controls?.stop();
    };

    raf1 = window.requestAnimationFrame(() => {
      setPendingScrollId(null);
      raf2 = window.requestAnimationFrame(() => {
        const escapedId =
          typeof globalThis.CSS?.escape === "function"
            ? globalThis.CSS.escape(targetId)
            : targetId.replace(/["\\]/g, "\\$&");
        const node = document.querySelector<HTMLElement>(
          `[data-block-id="${escapedId}"]`,
        );
        if (!node) return;

        const rect = node.getBoundingClientRect();
        const safeTop = 96;
        const safeBottom = window.innerHeight - 96;
        const outOfView = rect.top < safeTop || rect.top > safeBottom;
        const targetScrollY = Math.max(0, window.scrollY + rect.top - safeTop);
        const startScrollY = window.scrollY;

        if (!outOfView && Math.abs(targetScrollY - startScrollY) <= 24) return;

        const reduced = window.matchMedia(
          "(prefers-reduced-motion: reduce)",
        ).matches;
        if (reduced) {
          window.scrollTo({ top: targetScrollY, behavior: "auto" });
          return;
        }

        const durationSec =
          motionDurationMs("--duration-slower", 460) / 1000;

        window.addEventListener("wheel", stopOnUserInput, { passive: true });
        window.addEventListener("touchstart", stopOnUserInput, {
          passive: true,
        });
        window.addEventListener("pointerdown", stopOnUserInput, {
          passive: true,
        });

        controls = animate(startScrollY, targetScrollY, {
          duration: Math.max(0.28, durationSec),
          ease: [...EASE.entrance],
          onUpdate: (latest) => {
            window.scrollTo(0, latest);
          },
          onComplete: () => {
            window.removeEventListener("wheel", stopOnUserInput);
            window.removeEventListener("touchstart", stopOnUserInput);
            window.removeEventListener("pointerdown", stopOnUserInput);
          },
        });
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      controls?.stop();
      window.removeEventListener("wheel", stopOnUserInput);
      window.removeEventListener("touchstart", stopOnUserInput);
      window.removeEventListener("pointerdown", stopOnUserInput);
    };
  }, [pendingScrollId]);

  function update(next: PageBlock[]): void {
    const draft = { blocks: next };
    setDraft(draft);
    onChange(draft);
  }

  function insertAt(index: number, type: PageBlockType): void {
    if (!canAdd) return;

    const fresh = emptyPageBlock(type);
    const next = [...blocks];
    next.splice(index, 0, fresh);
    update(next);
  }

  function add(type: PageBlockType): void {
    insertAt(blocks.length, type);
  }

  function duplicateAt(index: number): void {
    if (!canAdd) return;

    const target = blocks[index];
    if (!target) return;

    const next = [...blocks];
    next.splice(index + 1, 0, cloneBlock(target));
    update(next);
  }

  function replace(next: PageBlock): void {
    update(blocks.map((block) => (block.id === next.id ? next : block)));
  }

  function updateCommon(blockId: string, common: PageBlockCommon): void {
    update(
      blocks.map((block) =>
        block.id === blockId ? { ...block, common } : block,
      ),
    );
  }

  function move(from: number, to: number): void {
    if (to < 0 || to >= blocks.length) return;
    update(arrayMove(blocks, from, to));
  }

  function remove(index: number): void {
    const removed = blocks[index];
    update(blocks.filter((_, current) => current !== index));
    if (removed && editingCommonId === removed.id) {
      setEditingCommonId(null);
    }
  }

  function toggleCollapse(id: string): void {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function collapseAll(): void {
    setCollapsedIds(
      new Set(blocks.filter((b) => b.type !== "text").map((b) => b.id)),
    );
  }

  function expandAll(): void {
    setCollapsedIds(new Set());
  }

  function handleDragStart(event: DragStartEvent): void {
    const id = String(event.active.id);
    setDraggingId(id);
    preDragCollapsedRef.current = new Set(collapsedIds);

    /* 若存在展开的正文块，先收起正文解除遮罩，再折叠全部非正文块。 */
    if (activeTextId !== null) {
      setExpandedTextId(null);
    }
    setCollapsedIds(
      new Set(blocks.filter((b) => b.type !== "text").map((b) => b.id)),
    );
  }

  function finishDrag(activeId: string, overId: string | null): void {
    if (overId && activeId !== overId) {
      const oldIndex = blocks.findIndex((b) => b.id === activeId);
      const newIndex = blocks.findIndex((b) => b.id === overId);
      if (oldIndex !== -1 && newIndex !== -1) {
        update(arrayMove(blocks, oldIndex, newIndex));
      }
    }

    setDraggingId(null);
    if (preDragCollapsedRef.current !== null) {
      setCollapsedIds(preDragCollapsedRef.current);
      preDragCollapsedRef.current = null;
    }
    setPendingScrollId(activeId);
  }

  function handleDragEnd(event: DragEndEvent): void {
    finishDrag(
      String(event.active.id),
      event.over ? String(event.over.id) : null,
    );
  }

  function handleDragCancel(): void {
    const id = draggingId;
    setDraggingId(null);
    if (preDragCollapsedRef.current !== null) {
      setCollapsedIds(preDragCollapsedRef.current);
      preDragCollapsedRef.current = null;
    }
    if (id) setPendingScrollId(id);
  }

  const editingBlock = editingCommonId
    ? blocks.find((b) => b.id === editingCommonId) ?? null
    : null;
  const editingBlockIndex = editingBlock
    ? blocks.findIndex((b) => b.id === editingBlock.id)
    : -1;
  const draggingBlock = draggingId
    ? blocks.find((b) => b.id === draggingId) ?? null
    : null;
  const draggingIndex = draggingBlock
    ? blocks.findIndex((b) => b.id === draggingBlock.id)
    : -1;

  const nonTextCount = blocks.filter((b) => b.type !== "text").length;

  return (
    <div className="space-y-3">
      {blocks.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            共 {blocks.length} 块（桌面右键块卡片可插入或编辑通用设置）
          </span>
          {nonTextCount > 0 ? (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground"
                onClick={collapseAll}
              >
                全部折叠
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground"
                onClick={expandAll}
              >
                全部展开
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {blocks.length === 0 ? (
        <p className="rounded-lg bg-muted/30 px-3 py-6 text-center text-xs text-muted-foreground">
          尚未添加块。
        </p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <SortableContext
            items={blocks.map((b) => b.id)}
            strategy={verticalListSortingStrategy}
          >
            <ol className="space-y-2.5">
              {blocks.map((block, index) => (
                <SortableBlockRow
                  key={block.id}
                  block={block}
                  index={index}
                  total={blocks.length}
                  canAdd={canAdd}
                  isCollapsed={
                    block.type !== "text" && collapsedIds.has(block.id)
                  }
                  isTextExpanded={
                    block.type === "text" && activeTextId === block.id
                  }
                  masked={activeTextId !== null && block.id !== activeTextId}
                  onToggleCollapse={() => toggleCollapse(block.id)}
                  onExpandText={() => setExpandedTextId(block.id)}
                  onCollapseText={() => setExpandedTextId(null)}
                  onChange={replace}
                  onEditCommon={() => setEditingCommonId(block.id)}
                  onInsertBefore={(type) => insertAt(index, type)}
                  onInsertAfter={(type) => insertAt(index + 1, type)}
                  onDuplicate={() => duplicateAt(index)}
                  onMoveUp={() => move(index, index - 1)}
                  onMoveDown={() => move(index, index + 1)}
                  onRemove={() => remove(index)}
                />
              ))}
            </ol>
          </SortableContext>

          <DragOverlay>
            {draggingBlock ? (
              <div className="flex h-11 items-center gap-2 rounded-xl border border-foreground/30 bg-card px-3 shadow-lg">
                <GripVerticalIcon
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span className="min-w-5 text-[11px] tabular-nums text-muted-foreground">
                  {String(draggingIndex + 1).padStart(2, "0")}
                </span>
                <span className="text-xs font-semibold text-foreground">
                  {pageBlockLabel(draggingBlock.type)}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {blockSummary(draggingBlock)}
                </span>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canAdd}
              >
                <PlusIcon />
                添加块
              </Button>
            }
          />
          <DropdownMenuContent align="start" className="max-h-96 min-w-48">
            {PAGE_BLOCK_GROUPS.map((group, groupIndex) => (
              <React.Fragment key={group.id}>
                {groupIndex > 0 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                  {group.types.map((type) => (
                    <DropdownMenuItem key={type} onClick={() => add(type)}>
                      {pageBlockLabel(type)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </React.Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <p className="text-xs text-muted-foreground">
          按列表顺序显示，最多 {MAX_PAGE_BLOCKS} 个块。
        </p>
      </div>

      <BlockCommonDrawer
        open={editingBlock !== null}
        onOpenChange={(open) => {
          if (!open) setEditingCommonId(null);
        }}
        blockTitle={
          editingBlock
            ? `第 ${String(editingBlockIndex + 1).padStart(2, "0")} 块 · ${pageBlockLabel(editingBlock.type)}`
            : ""
        }
        common={editingBlock?.common}
        defaultWidth={
          editingBlock ? defaultWidthFor(editingBlock.type) : "regular"
        }
        pageShowsToc={pageShowsToc}
        onChange={(nextCommon) => {
          if (editingBlock) updateCommon(editingBlock.id, nextCommon);
        }}
      />
    </div>
  );
}

function SortableBlockRow({
  block,
  index,
  total,
  canAdd,
  isCollapsed,
  isTextExpanded,
  masked,
  onToggleCollapse,
  onExpandText,
  onCollapseText,
  onChange,
  onEditCommon,
  onInsertBefore,
  onInsertAfter,
  onDuplicate,
  onMoveUp,
  onMoveDown,
  onRemove,
}: {
  block: PageBlock;
  index: number;
  total: number;
  canAdd: boolean;
  isCollapsed: boolean;
  isTextExpanded: boolean;
  masked: boolean;
  onToggleCollapse: () => void;
  onExpandText: () => void;
  onCollapseText: () => void;
  onChange: (next: PageBlock) => void;
  onEditCommon: () => void;
  onInsertBefore: (type: PageBlockType) => void;
  onInsertAfter: (type: PageBlockType) => void;
  onDuplicate: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: block.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const isText = block.type === "text";
  const label = `第 ${index + 1} 块：${pageBlockLabel(block.type)}`;
  const effectiveWidth = block.common?.width ?? defaultWidthFor(block.type);
  const showWidthBadge = effectiveWidth !== "regular";
  const summary = blockSummary(block);

  return (
    <li
      ref={setNodeRef}
      style={style}
      data-block-id={block.id}
      className={cn(
        "rounded-xl border border-border/70 bg-card transition-shadow",
        isDragging && "opacity-40 ring-1 ring-foreground/20",
      )}
    >
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <div
              onContextMenu={(event) => {
                if (isNativeTextTarget(event.target)) {
                  event.stopPropagation();
                }
              }}
            />
          }
        >
          {/* 44px 单行紧凑头部（g1-a） */}
          <div
            className={cn(
              "flex h-11 items-center gap-1.5 px-2.5",
              !isCollapsed && "border-b border-border/60",
            )}
          >
            <button
              type="button"
              aria-label={`拖拽排序${label}`}
              className="inline-flex size-6 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground/70 hover:bg-muted hover:text-foreground active:cursor-grabbing touch-none"
              {...attributes}
              {...listeners}
            >
              <GripVerticalIcon className="size-3.5" aria-hidden />
            </button>

            {!isText ? (
              <button
                type="button"
                aria-label={isCollapsed ? `展开${label}` : `折叠${label}`}
                aria-expanded={!isCollapsed}
                onClick={onToggleCollapse}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {isCollapsed ? (
                  <ChevronRightIcon className="size-3.5" aria-hidden />
                ) : (
                  <ChevronDownIcon className="size-3.5" aria-hidden />
                )}
              </button>
            ) : null}

            <span className="min-w-5 shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {String(index + 1).padStart(2, "0")}
            </span>

            <span className="shrink-0 text-xs font-semibold text-foreground">
              {pageBlockLabel(block.type)}
            </span>

            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {summary}
            </span>

            {showWidthBadge ? (
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                  effectiveWidth === "full"
                    ? "bg-foreground text-background"
                    : "border border-border/70 bg-muted text-foreground",
                )}
              >
                {WIDTH_BADGE_LABELS[effectiveWidth]}
              </span>
            ) : null}

            <div className="flex shrink-0 items-center gap-0.5">
              {/* 仅移动端和平板端（lg 以下或粗指针设备）展示省略号菜单按钮，桌面端仅用右键 */}
              <div className="lg:hidden [@media(pointer:coarse)]:block">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`更多操作：${label}`}
                        className="text-muted-foreground"
                      >
                        <MoreHorizontalIcon className="size-3.5" />
                      </Button>
                    }
                  />
                  <DropdownMenuContent align="end" className="min-w-44">
                    <DropdownMenuItem onClick={onEditCommon}>
                      <SlidersHorizontalIcon className="size-4" />
                      编辑通用设置
                    </DropdownMenuItem>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger disabled={!canAdd}>
                        <PlusIcon className="size-4" />
                        在块前插入……
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="max-h-80 min-w-44">
                        {PAGE_BLOCK_GROUPS.map((group, gi) => (
                          <React.Fragment key={group.id}>
                            {gi > 0 ? <DropdownMenuSeparator /> : null}
                            <DropdownMenuGroup>
                              <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                              {group.types.map((type) => (
                                <DropdownMenuItem
                                  key={type}
                                  onClick={() => onInsertBefore(type)}
                                >
                                  {pageBlockLabel(type)}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuGroup>
                          </React.Fragment>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger disabled={!canAdd}>
                        <PlusIcon className="size-4" />
                        在块后插入……
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="max-h-80 min-w-44">
                        {PAGE_BLOCK_GROUPS.map((group, gi) => (
                          <React.Fragment key={group.id}>
                            {gi > 0 ? <DropdownMenuSeparator /> : null}
                            <DropdownMenuGroup>
                              <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                              {group.types.map((type) => (
                                <DropdownMenuItem
                                  key={type}
                                  onClick={() => onInsertAfter(type)}
                                >
                                  {pageBlockLabel(type)}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuGroup>
                          </React.Fragment>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuSeparator />
                    {!isText ? (
                      <DropdownMenuItem onClick={onToggleCollapse}>
                        {isCollapsed ? "展开块" : "折叠块"}
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem disabled={!canAdd} onClick={onDuplicate}>
                      <CopyIcon className="size-4" />
                      复制块
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={index === 0} onClick={onMoveUp}>
                      <ArrowUpIcon className="size-4" />
                      上移
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={index === total - 1}
                      onClick={onMoveDown}
                    >
                      <ArrowDownIcon className="size-4" />
                      下移
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={onRemove}>
                      <Trash2Icon className="size-4" />
                      删除块
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              <RowButton
                label={`把${label}上移`}
                disabled={index === 0}
                onClick={onMoveUp}
              >
                <ArrowUpIcon />
              </RowButton>
              <RowButton
                label={`把${label}下移`}
                disabled={index === total - 1}
                onClick={onMoveDown}
              >
                <ArrowDownIcon />
              </RowButton>
              <RowButton label={`删除${label}`} destructive onClick={onRemove}>
                <Trash2Icon />
              </RowButton>
            </div>
          </div>

          {!isCollapsed ? (
            <div className="p-3">
              {masked ? (
                <div className="relative">
                  <div
                    aria-hidden
                    inert
                    className="pointer-events-none select-none"
                  >
                    {isText ? (
                      <TextBlockBody
                        block={block}
                        label={label}
                        expanded={false}
                        placeholder
                        onChange={onChange}
                        onExpand={() => undefined}
                        onCollapse={() => undefined}
                      />
                    ) : (
                      <PageBlockEditor block={block} onChange={onChange} />
                    )}
                  </div>
                  <div className="absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-card/95 text-xs text-muted-foreground backdrop-blur-[1.5px]">
                    正在编辑正文块，其它块暂时隐藏
                  </div>
                </div>
              ) : isText ? (
                <TextBlockBody
                  block={block}
                  label={label}
                  expanded={isTextExpanded}
                  placeholder={false}
                  onChange={onChange}
                  onExpand={onExpandText}
                  onCollapse={onCollapseText}
                />
              ) : (
                <PageBlockEditor block={block} onChange={onChange} />
              )}
            </div>
          ) : null}
        </ContextMenuTrigger>

        <ContextMenuContent>
          <ContextMenuItem onClick={onEditCommon}>
            <SlidersHorizontalIcon className="size-4" />
            编辑通用设置
          </ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={!canAdd}>
              <PlusIcon className="size-4" />
              在块前插入……
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {PAGE_BLOCK_GROUPS.map((group, gi) => (
                <React.Fragment key={group.id}>
                  {gi > 0 ? <ContextMenuSeparator /> : null}
                  <ContextMenuGroup>
                    <ContextMenuLabel>{group.label}</ContextMenuLabel>
                    {group.types.map((type) => (
                      <ContextMenuItem
                        key={type}
                        onClick={() => onInsertBefore(type)}
                      >
                        {pageBlockLabel(type)}
                      </ContextMenuItem>
                    ))}
                  </ContextMenuGroup>
                </React.Fragment>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={!canAdd}>
              <PlusIcon className="size-4" />
              在块后插入……
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {PAGE_BLOCK_GROUPS.map((group, gi) => (
                <React.Fragment key={group.id}>
                  {gi > 0 ? <ContextMenuSeparator /> : null}
                  <ContextMenuGroup>
                    <ContextMenuLabel>{group.label}</ContextMenuLabel>
                    {group.types.map((type) => (
                      <ContextMenuItem
                        key={type}
                        onClick={() => onInsertAfter(type)}
                      >
                        {pageBlockLabel(type)}
                      </ContextMenuItem>
                    ))}
                  </ContextMenuGroup>
                </React.Fragment>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          {!isText ? (
            <ContextMenuItem onClick={onToggleCollapse}>
              {isCollapsed ? "展开块" : "折叠块"}
            </ContextMenuItem>
          ) : null}
          <ContextMenuItem disabled={!canAdd} onClick={onDuplicate}>
            <CopyIcon className="size-4" />
            复制块
          </ContextMenuItem>
          <ContextMenuItem disabled={index === 0} onClick={onMoveUp}>
            <ArrowUpIcon className="size-4" />
            上移
          </ContextMenuItem>
          <ContextMenuItem disabled={index === total - 1} onClick={onMoveDown}>
            <ArrowDownIcon className="size-4" />
            下移
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onClick={onRemove}>
            <Trash2Icon className="size-4" />
            删除块
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </li>
  );
}

function TextBlockBody({
  block,
  label,
  expanded,
  placeholder,
  onChange,
  onExpand,
  onCollapse,
}: {
  block: Extract<PageBlock, { type: "text" }>;
  label: string;
  expanded: boolean;
  placeholder: boolean;
  onChange: (next: PageBlock) => void;
  onExpand: () => void;
  onCollapse: () => void;
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const restoreFocus = React.useRef(false);

  React.useEffect(() => {
    if (!expanded) return;

    const editable = containerRef.current?.querySelector<HTMLElement>(
      '[contenteditable="true"]',
    );

    editable?.focus();
  }, [expanded]);

  React.useEffect(() => {
    if (expanded || !restoreFocus.current) return;

    restoreFocus.current = false;
    triggerRef.current?.focus();
  }, [expanded]);

  if (expanded) {
    return (
      <div
        ref={containerRef}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;

          event.stopPropagation();
          onCollapse();
        }}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return;
          if (isEditorPopoverTarget(event.relatedTarget)) return;

          onCollapse();
        }}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">正在编辑正文块</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              restoreFocus.current = true;
              onCollapse();
            }}
          >
            收起
          </Button>
        </div>
        <PageBlockEditor block={block} onChange={onChange} />
      </div>
    );
  }

  if (placeholder) {
    return (
      <p
        aria-hidden
        className="flex min-h-24 items-center justify-center rounded-lg border border-border/70 bg-muted/20 text-xs text-muted-foreground"
      >
        正文块
      </p>
    );
  }

  return (
    <button
      ref={triggerRef}
      type="button"
      onClick={onExpand}
      aria-label={`编辑${label}`}
      className="flex w-full items-center justify-between gap-2 rounded-lg bg-muted/20 px-3 py-2 text-left transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="text-xs text-muted-foreground">正文块</span>
      <span className="inline-flex items-center gap-1 text-xs font-medium">
        <PencilIcon className="size-3.5" aria-hidden />
        编辑
      </span>
    </button>
  );
}

function RowButton({
  label,
  onClick,
  disabled,
  destructive,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={
        destructive
          ? "text-muted-foreground hover:text-destructive"
          : "text-muted-foreground"
      }
    >
      {children}
    </Button>
  );
}
