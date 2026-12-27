"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { searchHref } from "@/lib/search/href";
import { labelOfKind } from "@/lib/search/labels";
import { cn } from "@/lib/utils";

/**
 * 搜索框，以及它那一排类别。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三种页面共用它，而它们要的样子不一样
 * ══════════════════════════════════════════════════════════════════════════
 *   搜索首页   大、居中，类别在**上方**（搜索引擎首页的样子）
 *   结果页     小、靠左，左侧带站点图标，类别在**下方**
 *   404 页面   中等，类别不出现（那里没有建索引，给不出有哪几类）
 *
 * 差别用三个 props 表达（`size` / `kindPlacement` / `leadingIcon`），而不是三个组件：
 * 「按回车会发生什么」「点了类别之后地址怎么变」这三处必须完全一致，分成三份实现就
 * 意味着三份都要各自跟住那个规则。
 *
 * ── 状态在地址栏里，不在这个组件里 ──────────────────────────────────────
 * 关键词与类别都拼进 URL，由页面去读。组件自己只保留「正在输入的那一段」——
 * 那是还没提交的东西，不属于地址。
 */

export function SearchField({
  defaultValue,
  kinds,
  activeKind,
  placeholder,
  size = "md",
  autoFocus = false,
  kindPlacement = "below",
  leadingIcon,
  history,
  disabled = false,
  className,
}: {
  /** 地址栏里那个 `q`。 */
  defaultValue: string;
  /** 索引里实际有哪些类型。空数组时整排类别不渲染。 */
  kinds: readonly string[];
  /** 当前选中的类别。`null` 表示「全部」。 */
  activeKind: string | null;
  placeholder: string;
  size?: "md" | "lg";
  /** 进来就聚焦。只在搜索首页那一版上用。 */
  autoFocus?: boolean;
  /** 类别排在哪里。`none` 表示这一页不要那一排。 */
  kindPlacement?: "above" | "below" | "none";
  /** 输入框左侧的图标位。结果页放站点图标 —— 那是「从这里能回首页」的入口。 */
  leadingIcon?: React.ReactNode;
  /**
   * 输入框下方的附加内容，**只在有人正在用它的时候出现**。
   *
   * 搜索首页把最近搜索记录放在这里。它平时不该占着屏幕 —— 一个还没开始搜索的人
   * 看到一排「你以前搜过什么」，读起来像这一页只剩那些东西。
   */
  history?: React.ReactNode;
  /**
   * 服务端判定这一页**暂时不能搜索**（限流）。传进来的是结论，不是这个组件的判断。
   *
   * 它只是把控件置灰 —— 真正的拦截在服务端：搜索根本没被执行，页面拿到的结果
   * 本来就是空的。所以这里即使被绕过（删掉 disabled 属性），也搜不出任何东西。
   */
  disabled?: boolean;
  className?: string;
}) {
  const router = useRouter();

  const [value, setValue] = React.useState(defaultValue);
  const [focused, setFocused] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.push(searchHref({ q: value, kind: activeKind }));
  };

  const large = size === "lg";
  const centered = kindPlacement === "above";

  /*
    历史记录出现判据：**聚焦，或者框里已经有字**。

    只看聚焦的话，敲完一半点了一下页面别处，那半句还在框里，而参考列表消失了 ——
    正在用它的人会以为搜索出了什么问题。
  */
  const showHistory = !disabled && (focused || value.trim() !== "");

  const kindsRow =
    kinds.length > 0 && kindPlacement !== "none" ? (
      <div
        className={cn(
          "flex flex-wrap items-center gap-1.5",
          centered && "justify-center",
        )}
      >
        <KindChip
          label="全部"
          active={activeKind === null}
          disabled={disabled}
          onClick={() => router.push(searchHref({ q: value }))}
        />
        {kinds.map((kind) => (
          <KindChip
            key={kind}
            label={labelOfKind(kind)}
            active={activeKind === kind}
            disabled={disabled}
            onClick={() => router.push(searchHref({ q: value, kind }))}
          />
        ))}
      </div>
    ) : null;

  return (
    <div className={cn("w-full", className)}>
      {kindPlacement === "above" ? (
        <div className="mb-5">{kindsRow}</div>
      ) : null}

      <form onSubmit={submit} className="flex items-center gap-3">
        {leadingIcon}

        <div className="relative min-w-0 flex-1">
          <Search
            className={cn(
              "pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground",
              large ? "left-4 size-5" : "left-3 size-4",
            )}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="search"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            disabled={disabled}
            placeholder={placeholder}
            aria-label="搜索"
            className={cn(
              "w-full border border-border/70 bg-background outline-none",
              "transition-colors duration-(--duration-fast) ease-standard",
              "placeholder:text-muted-foreground",
              "focus:border-primary/60 focus:ring-3 focus:ring-primary/15",
              large
                ? "h-12 rounded-xl pr-4 pl-12 text-base"
                : "h-10 rounded-lg pr-3 pl-9 text-sm",
              // 置灰而不是隐藏：控件还在原处，所以页面不会在超限的那一刻跳一下版。
              disabled && "cursor-not-allowed opacity-60",
            )}
          />
        </div>
      </form>

      {history !== undefined ? (
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-(--duration-base) ease-standard",
            showHistory
              ? "grid-rows-[1fr] opacity-100"
              : "grid-rows-[0fr] opacity-0",
          )}
        >
          {/*
            `overflow-hidden` 那一层是必须的 —— 只有 `grid-rows-[0fr]` 的话，里面的
            内容会照旧溢出显示。这是「高度从 0 长出来」这件事在 CSS 里唯一稳的写法。
          */}
          <div className="overflow-hidden">{history}</div>
        </div>
      ) : null}

      {kindPlacement === "below" ? (
        <div className="mt-4">{kindsRow}</div>
      ) : null}
    </div>
  );
}

/**
 * 一个类别。
 *
 * 用 `<button>` 而不是 `<Link>`：点了它要带上**当前正在输入的**关键词，而那个值
 * 只在这个组件的 state 里 —— 链接的 `href` 得在渲染时定下来，那时用的是地址栏里
 * 那个旧的 `q`。用户在框里敲了半句再点类别，跳过去搜的会是上一次的词。
 */
function KindChip({
  label,
  active,
  disabled,
  onClick,
}: {
  label: string;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        "rounded-full px-3 py-1 text-xs transition-colors",
        active
          ? "bg-foreground text-background"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
        disabled && "cursor-not-allowed opacity-50 hover:bg-transparent",
      )}
    >
      {label}
    </button>
  );
}
