"use client";

/*
  输入法组字期间，值仍然要写回 state。

  输入框是受控的。组字中跳过 `onChange` 的写回，React 会把 DOM 的值重置回上一次渲染的
  `value`，而被改写的输入框会让浏览器放弃本轮组字（不再派发 `compositionend`），
  `composing` 从此停在真，此后连英文、数字也进不来，且不报错。边界只到写回一件事：
  组字期间不发请求由防抖 effect 按 `composing` 判断，该值必须进依赖表，否则
  compositionend 之后的一次（最终文本与上一拍相同时）不会重新执行。回归探针：
  `scripts/probe-search-ime-composition.tsx`。
*/

import { Search, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { createPortal } from "react-dom";

import { ADMIN_EXPIRED_LOGIN_HREF } from "@/lib/auth/dashboard-routes";
import { isImeKeyEvent } from "@/lib/ime";
import { EASE } from "@/lib/motion";
import { labelOfKind, SEARCH_KIND_ORDER } from "@/lib/search/kinds";
import { cn } from "@/lib/utils";

/**
 * 后台顶栏的搜索入口与结果浮窗。
 *
 * 桌面在「访问站点」左侧显示输入框，窄屏收成图标；点图标展开一条覆盖顶栏的输入栏。
 * 输入后防抖请求搜索接口，结果显示在输入框下方的浮窗里，按搜索类型分组，分组标题
 * 与顺序取自 lib/search/kinds 的类型表。键盘支持上下选择、回车打开、esc 关闭；
 * 点一条直接跳到落点路径。
 *
 * 接口契约：GET /api/search?q=关键词，返回 { ok: true, data: { hits } }。hits 的 url
 * 是站内路径，可能带锚点，统一交给 router.push。接口未就绪时不填充任何模拟数据，
 * 失败状态直接显示说明。
 */

/** 输入到发请求的等待。中文输入法在 compositionend 之后才开始计时。 */
const DEBOUNCE_MS = 200;

/** 桌面浮窗宽度。 */
const PANEL_WIDTH = 460;

const DENIED_MESSAGE = "当前账号无搜索权限。";
const UNAVAILABLE_MESSAGE = "搜索服务暂时不可用。";

type SearchHit = {
  id: string;
  kind: string;
  title: string;
  url: string;
};

type SearchStatus = "loading" | "ready" | "denied" | "error";

type SearchResult = {
  /** 该结果对应的关键词。与输入框不一致时说明请求尚未返回。 */
  query: string;
  status: SearchStatus;
  hits: SearchHit[];
  /** 拒绝、限流与失败时给读者看的一句话。 */
  message: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 校验接口载荷。
 *
 * ok 必须为 true，data.hits 必须为数组，每条至少带齐 id、kind、title、url，且 url
 * 必须是站内路径。校验不过的条目直接丢弃：顶栏跳转不接外部地址。
 */
function parseHits(payload: unknown): SearchHit[] | null {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    return null;
  }

  const rawHits = payload.data.hits;
  if (!Array.isArray(rawHits)) return null;

  const hits: SearchHit[] = [];
  for (const raw of rawHits) {
    if (!isRecord(raw)) continue;

    const { id, kind, title, url } = raw;
    if (
      typeof id !== "string" ||
      typeof kind !== "string" ||
      typeof title !== "string" ||
      typeof url !== "string" ||
      !url.startsWith("/")
    ) {
      continue;
    }

    hits.push({ id, kind, title, url });
  }

  return hits;
}

/** 限流说明。优先读 retry-after 的秒数，其次接受 HTTP 日期。 */
function throttledMessage(response: Response): string {
  const raw = response.headers.get("retry-after");
  const seconds = raw === null ? Number.NaN : Number(raw);

  if (Number.isFinite(seconds) && seconds > 0) {
    return `请求过于频繁，${Math.ceil(seconds)} 秒后可重试。`;
  }

  const at = raw === null ? Number.NaN : Date.parse(raw);
  if (Number.isFinite(at)) {
    const wait = Math.max(1, Math.ceil((at - Date.now()) / 1000));
    return `请求过于频繁，${wait} 秒后可重试。`;
  }

  return "请求过于频繁，稍后可重试。";
}

async function requestSearch(
  query: string,
  signal: AbortSignal,
): Promise<Omit<SearchResult, "query">> {
  try {
    const response = await fetch(
      `/api/search?q=${encodeURIComponent(query)}`,
      {
        signal,
        cache: "no-store",
        headers: { accept: "application/json" },
      },
    );

    if (response.status === 401) {
      if (!signal.aborted) window.location.replace(ADMIN_EXPIRED_LOGIN_HREF);
      return { status: "denied", hits: [], message: "登录状态已失效，请重新登录。" };
    }
    if (response.status === 403) {
      return { status: "denied", hits: [], message: DENIED_MESSAGE };
    }
    if (response.status === 429) {
      return { status: "denied", hits: [], message: throttledMessage(response) };
    }
    if (!response.ok) {
      return { status: "error", hits: [], message: UNAVAILABLE_MESSAGE };
    }

    const payload: unknown = await response.json();
    const hits = parseHits(payload);
    if (hits === null) {
      return { status: "error", hits: [], message: UNAVAILABLE_MESSAGE };
    }

    return { status: "ready", hits, message: null };
  } catch {
    return { status: "error", hits: [], message: UNAVAILABLE_MESSAGE };
  }
}

type SearchGroup = { kind: string; label: string; hits: SearchHit[] };

/**
 * 按搜索类型分组。
 *
 * 分组标题与顺序取自 lib/search/kinds 的类型表：新增内容类型时只改类型表，顶栏
 * 浮窗无需跟随。类型表之外的取值排在已知类型之后，保持首次出现顺序。
 */
function groupHits(hits: readonly SearchHit[]): SearchGroup[] {
  const buckets = new Map<string, SearchHit[]>();

  for (const hit of hits) {
    const bucket = buckets.get(hit.kind);
    if (bucket === undefined) {
      buckets.set(hit.kind, [hit]);
    } else {
      bucket.push(hit);
    }
  }

  const rank = new Map(
    SEARCH_KIND_ORDER.map((kind, index) => [kind, index] as const),
  );
  const kinds = [...buckets.keys()].sort((left, right) => {
    const leftRank = rank.get(left);
    const rightRank = rank.get(right);
    if (leftRank === undefined && rightRank === undefined) return 0;
    if (leftRank === undefined) return 1;
    if (rightRank === undefined) return -1;
    return leftRank - rightRank;
  });

  return kinds.map((kind) => ({
    kind,
    label: labelOfKind(kind),
    hits: buckets.get(kind) ?? [],
  }));
}

/** 把关键词在文本里的命中位置切出来，交给 mark 包裹。 */
function splitHighlights(text: string, query: string): { text: string; hit: boolean }[] {
  if (query === "") return [{ text, hit: false }];

  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const parts: { text: string; hit: boolean }[] = [];
  let from = 0;

  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) break;

    if (at > from) parts.push({ text: text.slice(from, at), hit: false });
    parts.push({ text: text.slice(at, at + needle.length), hit: true });
    from = at + needle.length;
  }

  if (from < text.length) parts.push({ text: text.slice(from), hit: false });

  return parts.length === 0 ? [{ text, hit: false }] : parts;
}

function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {splitHighlights(text, query).map((part, index) =>
        part.hit ? (
          <mark
            key={index}
            className="rounded-sm bg-muted px-0.5 text-foreground"
          >
            {part.text}
          </mark>
        ) : (
          <React.Fragment key={index}>{part.text}</React.Fragment>
        ),
      )}
    </>
  );
}

function DesktopPanel({
  listId,
  query,
  result,
  activeIndex,
  onSelectIndex,
  onOpenHit,
}: {
  listId: string;
  query: string;
  result: SearchResult | null;
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  onOpenHit: (hit: SearchHit) => void;
}) {
  const pending = result === null || result.query !== query;
  const groups = React.useMemo(
    () => (result === null ? [] : groupHits(result.hits)),
    [result],
  );

  return (
    <div
      className={cn(
        "absolute top-full right-0 z-50 mt-2 overflow-hidden rounded-xl border border-border/70 bg-card shadow-lg",
      )}
      style={{ width: PANEL_WIDTH }}
    >
      <SearchResultBody
        listId={listId}
        query={query}
        pending={pending}
        result={result}
        groups={groups}
        activeIndex={activeIndex}
        onSelectIndex={onSelectIndex}
        onOpenHit={onOpenHit}
      />
      <div className="flex items-center gap-3 border-t border-border/60 px-3.5 py-2 text-[11px] text-muted-foreground">
        <span>上下键 选择</span>
        <span>回车 打开</span>
        <span>esc 关闭</span>
      </div>
    </div>
  );
}

function SearchResultBody({
  listId,
  query,
  pending,
  result,
  groups,
  activeIndex,
  onSelectIndex,
  onOpenHit,
}: {
  listId: string;
  query: string;
  pending: boolean;
  result: SearchResult | null;
  groups: readonly SearchGroup[];
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  onOpenHit: (hit: SearchHit) => void;
}) {
  const loading = pending || result === null || result.status === "loading";

  if (loading) {
    return (
      <p className="px-3.5 py-4 text-sm text-muted-foreground">正在搜索…</p>
    );
  }

  if (result.status === "denied" || result.status === "error") {
    return (
      <p className="px-3.5 py-4 text-sm text-muted-foreground">
        {result.message ?? UNAVAILABLE_MESSAGE}
      </p>
    );
  }

  if (groups.length === 0) {
    return (
      <p className="px-3.5 py-4 text-sm text-muted-foreground">未找到匹配项。</p>
    );
  }

  return (
    <div
      id={listId}
      role="listbox"
      aria-label="搜索结果"
      className="max-h-[min(60dvh,480px)] overflow-y-auto py-1"
    >
      {groups.map((group, groupIndex) => {
        /*
          组内条目的全局序号：前面各组条目数之和。键盘上下选择与 aria-activedescendant
          用同一个序号，选项 id 因此与扁平清单一一对应。
        */
        const groupStart = groups
          .slice(0, groupIndex)
          .reduce((total, previous) => total + previous.hits.length, 0);

        return (
          <div key={group.kind} role="group" aria-label={group.label}>
            <div className="flex items-center gap-2 px-3.5 pt-2 pb-1 text-[10.5px] tracking-[0.05em] text-muted-foreground">
              <span>{group.label}</span>
              <span className="h-px flex-1 bg-border/60" />
              <span>{group.hits.length}</span>
            </div>

            {group.hits.map((hit, hitIndex) => {
              const index = groupStart + hitIndex;

              return (
                <button
                  key={`${hit.url}-${hit.id}`}
                  type="button"
                  role="option"
                  id={`${listId}-option-${index}`}
                  aria-selected={index === activeIndex}
                  onMouseEnter={() => onSelectIndex(index)}
                  onClick={() => onOpenHit(hit)}
                  className={cn(
                    "flex w-full items-center gap-3 px-3.5 py-2 text-left",
                    index === activeIndex && "bg-muted",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium tracking-tight text-foreground">
                      <Highlighted text={hit.title} query={query} />
                    </span>
                    <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                      <Highlighted text={hit.url} query={query} />
                    </span>
                  </span>
                  <span className="shrink-0 rounded border border-border/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                    {labelOfKind(hit.kind)}
                  </span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function DashboardSearch() {
  const router = useRouter();
  const reduceMotion = useReducedMotion() ?? false;

  const [value, setValue] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [result, setResult] = React.useState<SearchResult | null>(null);
  const [activeIndex, setActiveIndex] = React.useState(0);
  /**
   * 是否正处在输入法组字中。
   *
   *  必须是 state 而不是 ref：防抖 effect 要靠该值做到「组字期间不请求、组字结束后再
   * 请求」，而 ref 改变不会让 effect 重新执行；用 ref 的话，compositionend 之后的一次
   * 请求不会发出。
   */
  const [composing, setComposing] = React.useState(false);

  const desktopRef = React.useRef<HTMLDivElement | null>(null);
  const desktopInputRef = React.useRef<HTMLInputElement | null>(null);
  const mobileInputRef = React.useRef<HTMLInputElement | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const listId = React.useId();

  const query = value.trim();

  const groups = React.useMemo(
    () => (result === null ? [] : groupHits(result.hits)),
    [result],
  );
  const flatHits = React.useMemo(() => groups.flatMap((group) => group.hits), [groups]);
  const selectedIndex =
    flatHits.length === 0
      ? -1
      : Math.min(Math.max(activeIndex, 0), flatHits.length - 1);

  const panelOpen = query !== "" && (open || mobileOpen);

  /*
    输入防抖。query 变化时取消上一笔请求。

    组字期间不开始计时：中文输入法在组字时会先逐个吐出拼音字母（`n`、`ni`），
    而该串并非用户要搜的词。`composing` 进依赖表，是为了让 compositionend 之后
    effect 再执行一次；最终文本与上一拍相同时（`value` 未变）也要发请求。
  */
  React.useEffect(() => {
    const nextQuery = value.trim();
    if (nextQuery === "") return;
    if (composing) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setActiveIndex(0);
      setResult({ query: nextQuery, status: "loading", hits: [], message: null });

      void requestSearch(nextQuery, controller.signal).then((next) => {
        if (controller.signal.aborted) return;
        setResult({ query: nextQuery, ...next });
      });
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value, composing]);

  // 桌面浮窗：点浮窗外面关闭。
  React.useEffect(() => {
    if (!open) return;

    const closeOnOutside = (event: PointerEvent) => {
      const root = desktopRef.current;
      if (
        root !== null &&
        event.target instanceof Node &&
        root.contains(event.target)
      ) {
        return;
      }
      setOpen(false);
    };

    document.addEventListener("pointerdown", closeOnOutside);
    return () => document.removeEventListener("pointerdown", closeOnOutside);
  }, [open]);

  // 窄屏输入栏打开时聚焦输入框、锁住底层页面滚动，并响应 esc。
  React.useEffect(() => {
    if (!mobileOpen) return;

    const rafId = window.requestAnimationFrame(() => {
      mobileInputRef.current?.focus();
    });

    const body = document.body;
    const root = document.documentElement;
    const before = {
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
      rootOverflow: root.style.overflow,
    };

    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    root.style.overflow = "hidden";

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMobileOpen(false);
      triggerRef.current?.focus();
    };

    document.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(rafId);
      body.style.overflow = before.bodyOverflow;
      body.style.overscrollBehavior = before.bodyOverscroll;
      root.style.overflow = before.rootOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobileOpen]);

  // Command+K 与 Ctrl+K 打开搜索。窄屏直接展开输入栏。
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k") return;
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.altKey) return;

      /*
        正文编辑区里的组合键留给编辑器：部分编辑器用 Command+K 或 Ctrl+K 插入链接。
        焦点在表单控件内时同样不接管。
      */
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      event.preventDefault();

      if (window.matchMedia("(min-width: 768px)").matches) {
        desktopInputRef.current?.focus();
        setOpen(true);
      } else {
        setMobileOpen(true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const closeSearch = () => {
    setOpen(false);
    if (mobileOpen) {
      setMobileOpen(false);
      triggerRef.current?.focus();
    }
  };

  const openHit = (hit: SearchHit) => {
    setOpen(false);
    setMobileOpen(false);
    router.push(hit.url);
  };

  const stepSelection = (delta: number) => {
    setActiveIndex((previous) => {
      if (flatHits.length === 0) return 0;
      const current = Math.min(Math.max(previous, 0), flatHits.length - 1);
      return Math.min(Math.max(current + delta, 0), flatHits.length - 1);
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    /*
      输入法用于组字的按键（Enter 选词、方向键挑候选、Esc 取消组字）不归本页处理。
      缺少该判断时，选词的 Enter 会直接打开当前高亮的结果。
    */
    if (isImeKeyEvent(event.nativeEvent)) return;

    if (event.key === "Escape") {
      event.preventDefault();
      closeSearch();
      return;
    }

    if (flatHits.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      stepSelection(1);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      stepSelection(-1);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const hit = selectedIndex === -1 ? undefined : flatHits[selectedIndex];
      if (hit !== undefined) openHit(hit);
    }
  };

  /**
   * 输入框改动。
   *
   *  组字期间也必须写回。输入框是受控的：`onChange` 不更新 state 的话，React 会
   * 把 DOM 的值重置回上一次渲染的 `value`，而组字中被改写的输入框会让浏览器放弃本轮
   * 组字（重新 `compositionstart`，`compositionend` 永不发出）。此后 `composing` 一直
   * 停在真，`composing` 关闭时的通道（英文、数字）也一起进不来；症状是用输入法输入
   * 一次之后，该框任何字符都无法输入。
   *
   *  组字期间不发请求由上面的防抖 effect 判断（看 `composing`），与本处无关。
   */
  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setValue(event.target.value);
    setOpen(true);
  };

  const handleCompositionEnd = (
    event: React.CompositionEvent<HTMLInputElement>,
  ) => {
    /*
      收尾写一次：某些浏览器最后一次 `input` 排在 `compositionend` 之前，靠该句把
      最终文本落到 state。`composing` 置假会让防抖 effect 重新执行，最终文本由此发出
      检索请求。
    */
    setComposing(false);
    setValue(event.currentTarget.value);
    setOpen(true);
  };

  const desktopSelectedId =
    selectedIndex === -1 ? undefined : `${listId}-option-${selectedIndex}`;
  const mobileListId = `${listId}-mobile`;
  const mobileSelectedId =
    selectedIndex === -1
      ? undefined
      : `${mobileListId}-option-${selectedIndex}`;

  return (
    <>
      <div ref={desktopRef} className="relative hidden md:block">
        <div className="flex h-9 w-[280px] items-center gap-2 rounded-lg border border-border/70 bg-background px-2.5 transition-colors focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15">
          <Search
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <input
            ref={desktopInputRef}
            type="search"
            value={value}
            role="combobox"
            aria-label="搜索设置与功能"
            aria-expanded={panelOpen}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={panelOpen ? desktopSelectedId : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="搜索设置与功能"
            onFocus={() => setOpen(true)}
            onChange={handleChange}
            onCompositionStart={() => {
              setComposing(true);
            }}
            onCompositionEnd={handleCompositionEnd}
            onKeyDown={handleKeyDown}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none"
          />
          {value !== "" ? (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={() => {
                setValue("");
                desktopInputRef.current?.focus();
              }}
              className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.5} aria-hidden />
            </button>
          ) : null}
          <kbd className="shrink-0 rounded border border-border/70 px-1 text-[10.5px] leading-4 text-muted-foreground">
            ⌘K
          </kbd>
        </div>

        {open && query !== "" ? (
          <DesktopPanel
            listId={listId}
            query={query}
            result={result}
            activeIndex={selectedIndex}
            onSelectIndex={setActiveIndex}
            onOpenHit={openHit}
          />
        ) : null}
      </div>

      <button
        ref={triggerRef}
        type="button"
        aria-label="搜索设置与功能"
        onClick={() => setMobileOpen(true)}
        className="grid size-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground md:hidden"
      >
        <Search className="size-4.5" aria-hidden />
      </button>

      {typeof document === "undefined"
        ? null
        : createPortal(
            <AnimatePresence>
              {mobileOpen ? (
                <div className="fixed inset-0 z-[105] md:hidden">
                  <motion.div
                    key="dashboard-search-backdrop"
                    aria-hidden
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{
                      duration: reduceMotion ? 0.12 : 0.2,
                      ease: EASE.standard,
                    }}
                    onClick={() => {
                      setMobileOpen(false);
                      triggerRef.current?.focus();
                    }}
                    className="fixed inset-0 bg-black/25 backdrop-blur-md"
                  />

                  <motion.div
                    key="dashboard-search-panel"
                    initial={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, y: -10, scale: 0.98 }
                    }
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, y: -8, scale: 0.98 }
                    }
                    transition={{
                      duration: reduceMotion ? 0.12 : 0.2,
                      ease: EASE.standard,
                    }}
                    className="fixed inset-x-4 top-[14vh] z-10 mx-auto flex max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card/95 shadow-2xl backdrop-blur-xl"
                  >
                    <div className="flex h-13 shrink-0 items-center gap-2.5 px-3.5">
                      <Search
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      <input
                        ref={mobileInputRef}
                        type="search"
                        value={value}
                        role="combobox"
                        aria-label="搜索设置与功能"
                        aria-expanded={panelOpen}
                        aria-controls={mobileListId}
                        aria-autocomplete="list"
                        aria-activedescendant={
                          panelOpen ? mobileSelectedId : undefined
                        }
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="搜索设置与功能"
                        onChange={handleChange}
                        onCompositionStart={() => {
                          setComposing(true);
                        }}
                        onCompositionEnd={handleCompositionEnd}
                        onKeyDown={handleKeyDown}
                        className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none"
                      />
                      {value !== "" ? (
                        <button
                          type="button"
                          aria-label="清除搜索"
                          onClick={() => {
                            setValue("");
                            mobileInputRef.current?.focus();
                          }}
                          className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <X className="size-3.5" strokeWidth={1.5} aria-hidden />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          setMobileOpen(false);
                          triggerRef.current?.focus();
                        }}
                        className="shrink-0 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                      >
                        取消
                      </button>
                    </div>

                    {query !== "" ? (
                      <div className="max-h-[56dvh] overflow-y-auto overscroll-contain border-t border-border/60 bg-card/95">
                        <SearchResultBody
                          listId={mobileListId}
                          query={query}
                          pending={result === null || result.query !== query}
                          result={result}
                          groups={groups}
                          activeIndex={selectedIndex}
                          onSelectIndex={setActiveIndex}
                          onOpenHit={openHit}
                        />
                      </div>
                    ) : null}
                  </motion.div>
                </div>
              ) : null}
            </AnimatePresence>,
            document.body,
          )}
    </>
  );
}
