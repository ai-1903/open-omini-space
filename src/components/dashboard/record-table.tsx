"use client";

import {
  ChevronDownIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { ListActionHeading, ListRow, ListRowMenu, ListSurface, ListTable } from "@/components/dashboard/content-list";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RowCheckbox } from "@/components/ui/row-checkbox";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * 后台的记录列表 —— **一张表 + 选择 + 批量动作**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它存在
 * ══════════════════════════════════════════════════════════════════════════
 * 友链的列表与一言的列表一度是两份各自的实现，于是它们**长得不一样**：表头不同、
 * 边框不同、批量动作的位置不同。两个列表回答的是同一个问题（「这里有哪些记录、
 * 我要对其中几条做点什么」），长得不一样只会让站主每次都要重新读一遍界面。
 *
 * 所以把**形状**抽到这里，各功能只提供「列怎么画、有哪些动作」。
 * 加第三个列表时，它长的样子自动与这两个一致 —— 这才叫通用。
 *
 * ── 它不是什么 ──────────────────────────────────────────────────────────
 * **它不是数据层、不认识任何一个功能。** 它拿到的是已经取好的行、已经写好的动作
 * 回调；排序、分页、鉴权全在调用方与服务端。所以这个文件不 import 任何业务模块。
 *
 * ⚠️ **按钮只是界面表现。** 隐藏一个按钮从来不是安全边界 —— 每个动作都会在服务端
 * 重新鉴权。
 */

export type RecordTableColumn<T> = {
  key: string;
  /** 列头。不给表示这一列没有表头文字（例如最右边的操作列）。 */
  header?: string;
  className?: string;
  /**
   * **标题列** —— 这一格整体是一个通往编辑的入口。
   *
   * ⚠️ 一个表里最多标一列。标了它之后，站主点记录的名字就能编辑，而不必去够
   * 最右边那个只有图标、没有文字的按钮 —— 而那正是「这条记录叫什么」这件事最
   * 自然的落点。
   */
  title?: boolean;
  cell: (row: T) => React.ReactNode;
};

export type RecordTableBatchAction = {
  label: string;
  icon?: React.ReactNode;
  variant?: "outline" | "destructive";
  disabled?: boolean;
  run: () => void;
};

/** 编辑入口。有 `href` 就导航（去一页），有 `onClick` 就就地开弹窗。 */
export type RecordTableEdit<T> = {
  href?: (row: T) => string;
  onClick?: (row: T) => void;
};

export type RecordTableProps<T extends { id: string }> = {
  rows: readonly T[];
  columns: readonly RecordTableColumn<T>[];
  /** 一条记录怎么称呼自己 —— 复选框的无障碍标签用它。 */
  labelOf: (row: T) => string;
  /** 一条都没有时显示的话。点出下一步该做什么，而不是只说「没有数据」。 */
  empty: string;
  create: { label: string; onClick: () => void };
  edit?: RecordTableEdit<T>;
  /** 单条与批量的删除走同一个回调。不给就不显示删除按钮。 */
  remove?: (ids: readonly string[]) => void;
  /**
   * 选中若干条时出现的批量动作。
   *
   * ⚠️ **没选任何一条时它们不渲染，而不是变灰** —— 一个永远灰着的按钮会让站主
   * 去查「为什么它是灰的」，而答案（「因为你没选」）在界面上说出来比他推出来便宜。
   */
  batch?: (ids: readonly string[]) => RecordTableBatchAction[];
  /** 动作执行中：全部按钮禁用。 */
  busy?: boolean;
  /**
   * 行分隔线的起点列 key。
   *
   * 传入该列之后行与行之间不再整条贯穿：分割线从该列文字左边开始（不是从选择框
   * 或图片列开始），一直画到内容区右边缘。省略时保持原有的整行分隔线。
   */
  dividerFrom?: string;
};

export function RecordTable<T extends { id: string }>({
  rows,
  columns,
  labelOf,
  empty,
  create,
  edit,
  remove,
  batch,
  busy = false,
  dividerFrom,
}: RecordTableProps<T>) {
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());

  const allSelected = rows.length > 0 && selected.size === rows.length;

  /*
    ⚠️ 选中集合里留着已经不在列表上的 id 时，动作个数与站主看到的不一致。
    列表换了一批数据（另一个标签页删过、或者筛选变了）而选择还在，是很容易发生的事，
    所以这里按当前的行**过滤一次**再交出去。
  */
  const ids = React.useMemo(
    () => rows.filter((row) => selected.has(row.id)).map((row) => row.id),
    [rows, selected],
  );

  function toggle(id: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const actions: RecordTableBatchAction[] = batch ? batch(ids) : [];
  const dividerIndex =
    dividerFrom === undefined
      ? -1
      : columns.findIndex((column) => column.key === dividerFrom);

  /*
    行分隔线用测量画，而不是单元格边框。
    单元格边框只能从单元格边缘开始；而站主要的分隔线起点是「该行文字本身的左边缘」——
    列里若先有图片、文字在图片右侧，两者相差一个图宽。因此渲染后量出文字节点的矩形，
    再用绝对定位的 1px 线覆盖在行底：左端跟着文字起点走，右端固定到表格右边缘。
  */
  const tableFrameRef = React.useRef<HTMLDivElement | null>(null);
  const [dividerLines, setDividerLines] = React.useState<
    Array<{ top: number; left: number; right: number }>
  >([]);

  React.useLayoutEffect(() => {
    const frame = tableFrameRef.current;
    if (dividerFrom === undefined || frame === null) {
      setDividerLines([]);
      return;
    }

    function measure() {
      const frameElement = tableFrameRef.current;
      if (frameElement === null) return;

      const table = frameElement.querySelector("table");
      if (table === null) {
        setDividerLines([]);
        return;
      }

      const frameRect = frameElement.getBoundingClientRect();
      const tableRect = table.getBoundingClientRect();
      const frameStyle = window.getComputedStyle(frameElement);
      const borderLeft = Number.parseFloat(frameStyle.borderLeftWidth) || 0;
      const borderRight = Number.parseFloat(frameStyle.borderRightWidth) || 0;
      /*
        覆盖层是相对外框的 padding box 定位的：左边要减去外框的左边框宽度，
        右边算到 padding box 的右边缘（也就是表格右边缘），线才不会差 1px。
      */
      const rightInset = frameRect.right - borderRight - tableRect.right;
      const next: Array<{ top: number; left: number; right: number }> = [];

      for (const rowElement of frameElement.querySelectorAll<HTMLTableRowElement>(
        "tbody tr:not(:last-child)",
      )) {
        const anchorCell = rowElement.querySelector<HTMLElement>(
          "[data-divider-anchor]",
        );
        if (anchorCell === null) continue;

        const anchorRect = firstTextRect(anchorCell);
        const rowRect = rowElement.getBoundingClientRect();

        if (anchorRect === null) continue;

        next.push({
          top: rowRect.bottom - frameRect.top - 0.5,
          left: anchorRect.left - frameRect.left - borderLeft,
          right: rightInset,
        });
      }

      setDividerLines((previous) =>
        previous.length === next.length &&
        previous.every(
          (line, index) =>
            Math.abs(line.top - next[index].top) < 0.5 &&
            Math.abs(line.left - next[index].left) < 0.5 &&
            Math.abs(line.right - next[index].right) < 0.5,
        )
          ? previous
          : next,
      );
    }

    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    frame.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);

    return () => {
      observer.disconnect();
      frame.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [columns, dividerFrom, rows]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          共 {rows.length} 条
          {ids.length > 0 ? `，已选 ${ids.length} 条` : ""}。
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {/*
            批量动作收进一个菜单：选中之前不出现，选中之后只占一个触发器的位置。
            菜单用共享的下拉组件，键盘（方向键、Enter、Esc）与点击关闭都由它保证。
            删除放在分隔线之后，仍走调用方的确认弹窗。
          */}
          {ids.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                  >
                    批量操作
                    <ChevronDownIcon data-icon="inline-end" />
                  </Button>
                }
              />

              <DropdownMenuContent align="end" className="min-w-40">
                {actions.map((action) => (
                  <DropdownMenuItem
                    key={action.label}
                    variant={
                      action.variant === "destructive" ? "destructive" : "default"
                    }
                    disabled={busy || action.disabled}
                    onClick={action.run}
                  >
                    {action.icon}
                    {action.label}
                  </DropdownMenuItem>
                ))}

                {remove === undefined ? null : (
                  <>
                    {actions.length === 0 ? null : <DropdownMenuSeparator />}
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={busy}
                      onClick={() => remove(ids)}
                    >
                      <Trash2Icon data-icon="inline-start" />
                      删除
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}

          <Button type="button" size="sm" onClick={create.onClick}>
            <PlusIcon data-icon="inline-start" />
            {create.label}
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="bg-card rounded-xl border border-dashed border-border/70 px-6 py-16 text-center text-sm text-muted-foreground">
          {empty}
        </div>
      ) : (
        <ListSurface>
          <div ref={tableFrameRef} className="relative">
            <ListTable customDividers={dividerIndex >= 0}>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <RowCheckbox
                      checked={allSelected}
                      aria-label="全选"
                      onCheckedChange={() =>
                        setSelected(
                          allSelected ? new Set() : new Set(rows.map((row) => row.id)),
                        )
                      }
                    />
                  </TableHead>

                  {columns.map((column) => (
                    <TableHead key={column.key} className={column.className}>
                      {column.header}
                    </TableHead>
                  ))}

                  {edit || remove ? <ListActionHeading /> : null}
                </TableRow>
              </TableHeader>

              <TableBody>
                {rows.map((row) => (
                  <ListRow key={row.id}>
                    <TableCell>
                      <RowCheckbox
                        checked={selected.has(row.id)}
                        aria-label={`选择 ${labelOf(row)}`}
                        onCheckedChange={() => toggle(row.id)}
                      />
                    </TableCell>

                    {columns.map((column, columnIndex) => {
                      const dividerStart = columnIndex === dividerIndex;

                      return (
                        <TableCell
                          key={column.key}
                          className={cn(
                            column.className,
                            dividerIndex >= 0 && "border-b-0",
                          )}
                          {...(dividerStart ? { "data-divider-anchor": "" } : {})}
                        >
                          {column.title ? (
                            <TitleCell edit={edit} row={row}>
                              {column.cell(row)}
                            </TitleCell>
                          ) : (
                            column.cell(row)
                          )}
                        </TableCell>
                      );
                    })}

                    {edit || remove ? (
                      <TableCell>
                        <ListRowMenu label={`「${labelOf(row)}」的操作`} disabled={busy}>
                          {edit && (
                            <DropdownMenuItem
                              render={edit.href ? <Link href={edit.href(row)} /> : undefined}
                              onClick={edit.onClick ? () => edit.onClick?.(row) : undefined}
                            >
                              <PencilIcon />编辑
                            </DropdownMenuItem>
                          )}
                          {remove && (
                            <DropdownMenuItem variant="destructive" onClick={() => remove([row.id])}>
                              <Trash2Icon />删除
                            </DropdownMenuItem>
                          )}
                        </ListRowMenu>
                      </TableCell>
                    ) : null}
                  </ListRow>
                ))}
              </TableBody>
            </ListTable>

            {dividerLines.map((line, index) => (
              <span
                key={index}
                aria-hidden="true"
                className="pointer-events-none absolute h-px bg-border/60"
                style={{ top: line.top, left: line.left, right: line.right }}
              />
            ))}
          </div>
        </ListSurface>
      )}

    </div>
  );
}

/**
 * 单元格内第一段有内容的文字节点的精确矩形。
 *
 * 用 `Range` 量文字节点而不是父元素：父元素可能带内边距或行内盒偏移，
 * 而站主要的分隔线起点是「文字本身的左边缘」。单元格里若先有图片，第一个文字节点
 * 自然落在图片右侧，线也会跟着从图片右侧开始。
 *
 * 图片占位、图标等媒体元素里的文字不算「文字起点」（占位符里的字、图标的隐藏标签
 * 都可能带文本），遇到此类元素继续往后找。
 */
function firstTextRect(root: Element): DOMRect | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();

  while (node !== null) {
    if (
      node.textContent !== null &&
      node.textContent.trim() !== "" &&
      !isMediaTextNode(node, root)
    ) {
      const range = document.createRange();
      range.selectNodeContents(node);

      return range.getBoundingClientRect();
    }

    node = walker.nextNode();
  }

  return null;
}

/** 文字节点是否位于图片、图标或装饰性元素内部。 */
function isMediaTextNode(node: Node, root: Element): boolean {
  let element = node.parentElement;

  while (element !== null && element !== root) {
    const tag = element.tagName.toLowerCase();

    if (
      tag === "img" ||
      tag === "svg" ||
      tag === "picture" ||
      tag === "video" ||
      element.getAttribute("role") === "img" ||
      element.getAttribute("aria-hidden") === "true"
    ) {
      return true;
    }

    element = element.parentElement;
  }

  return false;
}

/**
 * 标题那一格 —— **它整个是一个通往编辑的入口**。
 *
 * ── 导航型与就地型，用的是两种元素 ────────────────────────────────────────
 * 有 `href` 时是 `<Link>`：它真的产生导航，所以应当能右键「在新标签页打开」。
 * 只有 `onClick` 时（就地开弹窗）**不能**用 `<Link>` —— 一个不产生导航的控件
 * 出现在那一项里是在骗人，与侧边栏那个「返回」同一条判断。
 *
 * ⚠️ **就地型用的是 `div` 而不是 `button`，这是被逼的。**
 * 标题格里可能有自己的交互元素 —— 友链那一格就带着一个指向对方站点的外链
 * （`<a>`）。`<a>` 不能套在 `<button>` 里（HTML 不允许嵌套交互元素，浏览器会把
 * 它们拆开，而表现是「点了没反应」），所以外壳取 `div` + `role="button"`，
 * 并让里面那个链接**吃掉自己的点击**，免得点外链也顺手开了编辑弹窗。
 *
 * 📌 键盘可达性补在这里：`tabIndex` 与 Enter / Space 都接上，
 * 否则这一格对只用键盘的人等于不存在。
 */
function TitleCell<T>({
  edit,
  row,
  children,
}: {
  edit?: RecordTableEdit<T>;
  row: T;
  children: React.ReactNode;
}) {
  if (!edit) return children;

  const shape = cn(
    "block rounded-md text-left underline-offset-2",
    "transition-colors hover:underline",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  );

  if (edit.href) {
    return (
      <Link href={edit.href(row)} className={shape}>
        {children}
      </Link>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      className={cn(shape, "cursor-pointer")}
      onClick={(event) => {
        // 格子里自己的交互元素（外链之类）不该顺手开编辑。
        if (event.target instanceof Element && event.target.closest("a")) return;

        edit.onClick?.(row);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        edit.onClick?.(row);
      }}
    >
      {children}
    </div>
  );
}
