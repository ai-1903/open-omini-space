"use client";

import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, Loader2Icon, SearchIcon } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  fetchMomentPreview,
  searchAggregatePicker,
  searchMomentPicker,
  type AggregatePickerItem,
  type MomentPickerItem,
} from "@/lib/actions/page-aggregate";
import { cn } from "@/lib/utils";

/**
 * 内容列表块与瞬息卡片块共用的内容选择弹窗。
 *
 * 承担两件事：按标题或正文搜索已发布内容，以及分页与多选。两个块的选择器都用
 * 本组件，避免同一个弹窗写两份。
 *
 * 手动选择时，点选先后就是显示顺序，所以选中集用数组保存而不是 Set；角标显示序号。
 * 翻页不会清空已选项，选择跨页累积。
 *
 * 自建遮罩而不复用全局 Modal：与媒体选择器同一套理由，页内浮层需要独立的搜索与
 * 分页状态，全局 Modal 的 promise 接口装不下。
 */

const SEARCH_DEBOUNCE_MS = 250;
const PAGE_SIZE = 10;

type ContentPickerProps =
  | {
      kind: "aggregate";
      source: "article" | "essay";
      /** 打开时已选中的标识，按显示顺序。 */
      initialIds: readonly string[];
      /** 最多可选条数。 */
      maxSelection: number;
      onConfirm: (ids: string[]) => void;
      onCancel: () => void;
    }
  | {
      kind: "moment";
      /** 打开时已选中的瞬息标识。 */
      initialId: string;
      onConfirm: (id: string) => void;
      onCancel: () => void;
    };

/** 已选条目的临时摘要，用于弹窗底部的计数提示。 */
function dateLabel(value: string | null): string {
  return value === null ? "" : value.slice(0, 10);
}

export function ContentPicker(props: ContentPickerProps) {
  const multiple = props.kind === "aggregate";
  const source = props.kind === "aggregate" ? props.source : null;
  const maxSelection = props.kind === "aggregate" ? props.maxSelection : 1;

  const [query, setQuery] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [items, setItems] = React.useState<readonly (AggregatePickerItem | MomentPickerItem)[]>([]);
  const [total, setTotal] = React.useState(0);
  const [pending, setPending] = React.useState(true);
  const [failed, setFailed] = React.useState(false);

  const [picked, setPicked] = React.useState<string[]>(
    props.kind === "aggregate"
      ? [...props.initialIds]
      : props.initialId === ""
        ? []
        : [props.initialId],
  );

  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const searchRef = React.useRef<HTMLInputElement | null>(null);

  /*
    打开时把焦点收进搜索框，关闭时交回打开前的元素。焦点留在页面原位会让键盘
    用户找不到弹窗，而关闭后焦点落在 body 上则会让下一次 Tab 从页面根部开始。
  */
  React.useEffect(() => {
    const previous = document.activeElement;
    searchRef.current?.focus();

    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;

      event.stopPropagation();
      props.onCancel();
    };

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, [props]);

  React.useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  React.useEffect(() => {
    let alive = true;

    const timer = window.setTimeout(async () => {
      const result =
        source === null
          ? await searchMomentPicker({ matching: query, cursor: page })
          : await searchAggregatePicker({
              for: source,
              matching: query,
              cursor: page,
            });

      if (!alive) return;

      if (!result.ok) {
        setFailed(true);
        setPending(false);
        return;
      }

      setItems(result.data.items);
      setTotal(result.data.total);
      setFailed(false);
      setPending(false);
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [page, query, source]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const atCapacity = picked.length >= maxSelection;

  function toggle(id: string) {
    if (props.kind !== "aggregate") {
      setPicked([id]);
      return;
    }

    if (picked.includes(id)) {
      setPicked(picked.filter((entry) => entry !== id));
      return;
    }

    if (atCapacity) return;

    setPicked([...picked, id]);
  }

  function confirm() {
    if (props.kind === "aggregate") {
      props.onConfirm(picked);
      return;
    }

    if (picked.length === 0) return;

    props.onConfirm(picked[0]);
  }

  if (typeof document === "undefined") return null;

  const title =
    props.kind === "moment"
      ? "选择瞬息"
      : props.kind === "aggregate" && props.source === "article"
        ? "选择文章"
        : "选择随笔";

  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) props.onCancel();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[min(90dvh,calc(100dvh-2rem))] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-popover shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <span className="text-xs text-muted-foreground">
            已选 {picked.length} / {maxSelection}
          </span>
        </div>

        <div className="border-b border-border/60 px-4 py-2">
          <div className="relative">
            <SearchIcon
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              ref={searchRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
                setPending(true);
              }}
              placeholder={multiple ? "搜索标题…" : "搜索正文…"}
              aria-label={multiple ? "搜索内容标题" : "搜索瞬息正文"}
              className="h-8 pl-8 text-sm"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {pending ? (
            <p className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              正在搜索
            </p>
          ) : failed ? (
            <p className="py-10 text-center text-xs text-caution">
              搜索失败，请重试。
            </p>
          ) : items.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted-foreground">
              未找到内容。
            </p>
          ) : (
            <ul className="m-0 list-none space-y-0.5 p-0">
              {items.map((item) => {
                const selected = picked.includes(item.id);
                const order = picked.indexOf(item.id) + 1;
                const isMoment = !("title" in item);

                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => toggle(item.id)}
                      aria-pressed={selected}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left transition-colors",
                        selected ? "bg-muted/70" : "hover:bg-muted/40",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "mt-0.5 grid size-5 shrink-0 place-items-center rounded border text-[10px]",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border text-transparent",
                        )}
                      >
                        {multiple ? order : <CheckIcon className="size-3" />}
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium">
                            {isMoment
                              ? item.preview === ""
                                ? "一条瞬息"
                                : item.preview
                              : item.title}
                          </span>
                          <span className="shrink-0 text-[10px] whitespace-nowrap text-muted-foreground">
                            {dateLabel(item.publishedAt)}
                          </span>
                        </span>

                        {"description" in item && item.description ? (
                          <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-muted-foreground">
                            {item.description}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/60 px-4 py-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="上一页"
              disabled={pending || page <= 1}
              onClick={() => {
                setPending(true);
                setPage(Math.max(1, page - 1));
              }}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="text-xs text-muted-foreground">
              第 {page} / {totalPages} 页
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="下一页"
              disabled={pending || page >= totalPages}
              onClick={() => {
                setPending(true);
                setPage(page + 1);
              }}
            >
              <ChevronRightIcon />
            </Button>
          </div>

          <div className="flex items-center gap-2">
            {atCapacity && multiple && picked.length > 0 ? (
              <span className="text-xs text-muted-foreground">已达上限</span>
            ) : null}

            <Button type="button" variant="ghost" size="sm" onClick={props.onCancel}>
              取消
            </Button>
            {/* 多选允许确认空选择，用于清空已选；单选必须有选中项。 */}
            <Button
              type="button"
              size="sm"
              disabled={pending || (!multiple && picked.length === 0)}
              onClick={confirm}
            >
              确定
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 重新取一条瞬息的预览，供编辑器显示已选内容。 */
export function useMomentPreview(
  momentId: string,
): MomentPickerItem | null | undefined {
  /*
    结果与标识一起存放：标识变化但新结果未到时，派生值是 undefined（加载中），
    不会把上一条的预览当成当前值显示。
  */
  const [loaded, setLoaded] = React.useState<{
    momentId: string;
    item: MomentPickerItem | null;
  } | null>(null);

  React.useEffect(() => {
    if (momentId === "") return;

    let alive = true;

    void (async () => {
      const result = await fetchMomentPreview({ for: momentId });
      if (!alive) return;

      setLoaded({ momentId, item: result.ok ? result.data : null });
    })();

    return () => {
      alive = false;
    };
  }, [momentId]);

  if (momentId === "") return null;
  if (loaded === null || loaded.momentId !== momentId) return undefined;

  return loaded.item;
}
