"use client";

import { XIcon } from "lucide-react";
import * as React from "react";

import { useImeGuard } from "@/hooks/use-ime-guard";

import { searchTagsAction } from "@/lib/actions/tags";
import type { Tag } from "@/lib/db/schema";
import { cn } from "@/lib/utils";

/**
 * 标签输入框。
 *
 * ── 三种加标签的方式，一次输入框 ────────────────────────────────────────
 *   1. 敲完按回车        —— 加当前这段文字
 *   2. 打一个逗号        —— 立即把逗号前的部分加进去，接着打下一个
 *   3. 从提示里选一个    —— 输入时按关键词列出已有标签，回车或点击选中
 *
 * 逗号在**输入过程中**就切分，而不是等到失焦再解析：粘贴一段「a, b, c」时，前两个会
 * 立刻变成胶囊，最后一个留在输入框里继续编辑。等到失焦才处理的话，用户在整个输入过程
 * 里看到的都是一坨没有分隔的文本。
 *
 * 中英文逗号都认 —— 中文输入法下打出的是「，」，要求用户切回英文才能分隔是没道理的。
 */

/** 输入时最多列几个提示。再多会把下拉撑得比输入框本身还长。 */
const MAX_SUGGESTIONS = 8;

const SPLIT_PATTERN = /[,，]/;

export function TagInput({
  value,
  onChange,
  id,
  disabled = false,
}: {
  /** 当前的标签名，顺序即显示顺序。 */
  value: readonly string[];
  onChange: (next: string[]) => void;
  id?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = React.useState("");
  const [suggestions, setSuggestions] = React.useState<Tag[]>([]);
  /** 高亮的是第几个提示。`-1` 表示没有高亮，此时回车加的是输入框里那段文字。 */
  const [active, setActive] = React.useState(-1);
  const [open, setOpen] = React.useState(false);

  const requestId = React.useRef(0);
  const blurTimer = React.useRef<number | undefined>(undefined);

  React.useEffect(() => () => window.clearTimeout(blurTimer.current), []);

  /**
   * 拉提示。
   *
   * 用请求序号丢弃过期响应 —— 打字快的时候，先发的请求可能后回来，把旧关键词的结果盖在
   * 新结果上面。计数是最省事也最可靠的做法：只认最后一次请求。
   *
   * 输入框为空时**不在这里清空 suggestions**：那是一次「在 effect 里同步 setState」，
   * 会触发一轮级联渲染，而这一轮的产物完全可以由下面的 `visible` 现算出来。清空是要
   * 一个结果，不是要一次状态变更。
   */
  React.useEffect(() => {
    const query = draft.trim();
    if (query === "" || disabled) return;

    const ticket = ++requestId.current;
    const timer = window.setTimeout(async () => {
      const found = await searchTagsAction(query);
      if (ticket !== requestId.current) return;

      // 已经在标签里的就不再提示 —— 重复添加只会被服务层去重，点了等于什么都没发生。
      setSuggestions(
        found.filter((tag) => !value.includes(tag.name)).slice(0, MAX_SUGGESTIONS),
      );
      setActive(-1);
    }, 150);

    return () => window.clearTimeout(timer);
  }, [draft, value, disabled]);

  /** 真正该显示的提示：输入框空着时一个都不显示，不管上一次搜到了什么。 */
  const visible = draft.trim() === "" ? [] : suggestions;

  /** 加一个标签。已经在列表里的直接忽略。 */
  const add = (raw: string) => {
    const name = raw.trim();
    if (name === "" || value.includes(name)) return;
    onChange([...value, name]);
  };

  const remove = (name: string) => onChange(value.filter((tag) => tag !== name));

  /** 提交输入框里现在这段文字。 */
  const commitDraft = () => {
    add(draft);
    setDraft("");
    setSuggestions([]);
    setActive(-1);
  };

  /**
   * 输入变化时先把逗号切开。
   *
   * 切出来的最后一段留在输入框里 —— 用户可能还没打完。前面几段都是完整的，直接入库。
   */
  const handleChange = (next: string) => {
    if (!SPLIT_PATTERN.test(next)) {
      setDraft(next);
      setOpen(true);
      return;
    }

    const parts = next.split(SPLIT_PATTERN);
    const tail = parts.pop() ?? "";

    for (const part of parts) add(part);

    setDraft(tail);
  };

  const choose = (tag: Tag) => {
    add(tag.name);
    setDraft("");
    setSuggestions([]);
    setActive(-1);
  };

  const ime = useImeGuard();

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    /*
      ⚠️ 这一句必须在**最前面**，而且不能只判 Enter。

      中文输入法在组字过程中会吃掉一批按键去做自己的事：Enter 确认候选词、
      方向键在候选列表里移动、Escape 取消这次组字。它们同样派发到这里 —— 于是
      用户打「前端」按 Enter 选词，会变成「提交一个半成品标签」；按 Escape 想
      取消候选词，会把下面那个下拉面板关掉；按方向键选词，高亮项也跟着一起动。

      三种都不会报错，用户只是觉得这个输入框怪怪的。
    */
    if (ime.shouldIgnore(event)) return;

    if (event.key === "Enter") {
      // 回车有两个身份：选中高亮的提示，或者提交手打的文字。前者优先。
      event.preventDefault();
      if (open && active >= 0 && visible[active]) choose(visible[active]);
      else commitDraft();
      return;
    }

    // 输入框为空时按退格删掉最后一个标签 —— 与大多数标签输入框一致。
    if (event.key === "Backspace" && draft === "" && value.length > 0) {
      event.preventDefault();
      remove(value[value.length - 1] as string);
      return;
    }

    if (!open || visible.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => (i + 1) % visible.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => (i <= 0 ? visible.length - 1 : i - 1));
    } else if (event.key === "Escape") {
      setOpen(false);
      setActive(-1);
    }
  };

  const listId = id ? `${id}-suggestions` : undefined;

  return (
    <div className="relative">
      <div
        data-slot="tag-input"
        className={cn(
          "flex flex-wrap items-center gap-1.5 rounded-lg border border-input bg-transparent px-2 py-1.5",
          "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
          disabled && "opacity-60",
        )}
      >
        {value.map((name) => (
          <span
            key={name}
            /*
              单个标签内部不换行。

              标签名里的空格（「Next.js App Router」这种）在窄容器里会被当作换行点，
              于是一个标签被拆成两行、胶囊高度跟着变 —— 看起来像是两个标签。
            */
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted py-0.5 pr-1 pl-2 text-xs whitespace-nowrap"
          >
            <span className="truncate">{name}</span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => remove(name)}
              aria-label={`移除标签「${name}」`}
              className="grid size-4 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          </span>
        ))}

        <input
          id={id}
          value={draft}
          disabled={disabled}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={handleKeyDown}
          // 组字状态要有人告诉 hook —— 上面那个 shouldIgnore 的判据靠它。
          onCompositionStart={ime.onCompositionStart}
          onCompositionEnd={ime.onCompositionEnd}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            // 延迟关闭，否则点击提示项时输入框先失焦、列表先消失，点击落空。
            blurTimer.current = window.setTimeout(() => {
              setOpen(false);
              // 失焦时把没提交的那段也加进去 —— 用户打完字直接点别处是很常见的收尾。
              if (draft.trim() !== "") commitDraft();
            }, 150);
          }}
          role="combobox"
          aria-expanded={open && visible.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          placeholder={value.length === 0 ? "输入标签，回车或逗号分隔" : ""}
          className="h-6 min-w-24 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
        />
      </div>

      {open && visible.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute top-full left-0 z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-border/70 bg-popover p-1 shadow-md"
        >
          {visible.map((tag, index) => (
            <li key={tag.id}>
              <button
                type="button"
                role="option"
                aria-selected={index === active}
                // 用 `onMouseDown` 而不是 `onClick`：点击会在输入框失焦之后才触发，而那时
                // 上面的延迟关闭可能已经先跑了一步。
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(tag);
                }}
                onMouseEnter={() => setActive(index)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-xs",
                  index === active ? "bg-muted" : "hover:bg-muted/60",
                )}
              >
                <span className="truncate">{tag.name}</span>
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  {tag.usageCount}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
