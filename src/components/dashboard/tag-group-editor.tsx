"use client";

import { GripVerticalIcon, PlusIcon, XIcon } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/**
 * 逗号分隔标签组的编辑器。
 *
 * 三个动作都要有：输入后回车添加、标签右侧 x 移除、拖拽排序。拖拽用 pointer events
 * 实现而不是 HTML5 拖放：后者在移动端与触摸屏上不工作，而站主会在手机上编辑页面设计。
 * 按住手柄拖动时用 `document.elementFromPoint` 找出落点标签，交换顺序；松手结束。
 *
 * 值在表单里是逗号分隔的字符串（设置项只存字符串），进出编辑器时拆分与拼接；
 * 标签内不允许逗号，以免与分隔符冲突。
 */
export function TagGroupEditor({
  value,
  onChange,
  label,
  hint,
  placeholder = "输入后回车添加",
}: {
  /** 逗号分隔的标签串。 */
  value: string;
  onChange: (next: string) => void;
  /** 字段名，渲染在标签列表上方；省略时不渲染标题。 */
  label?: string;
  /** 标题下的说明。 */
  hint?: string;
  placeholder?: string;
}) {
  const tags = splitTags(value);
  const [draft, setDraft] = React.useState("");
  const [dragging, setDragging] = React.useState<number | null>(null);
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  function commit(next: readonly string[]) {
    onChange(next.join(","));
  }

  function add() {
    const tag = draft.trim().replace(/[,，、]/g, "");

    if (tag === "" || tags.includes(tag) || tags.length >= 12) {
      setDraft("");
      return;
    }

    commit([...tags, tag.slice(0, 24)]);
    setDraft("");
  }

  function remove(target: string) {
    commit(tags.filter((tag) => tag !== target));
  }

  /**
   * 指针拖动排序。
   *
   * `setPointerCapture` 之后移动事件继续送到按下的手柄，指针离开标签边缘也不会中断；
   * 标签上的 `touch-action: none` 阻止浏览器把拖动解释成页面滚动。
   */
  function startDrag(event: React.PointerEvent<HTMLElement>, index: number) {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(index);
  }

  function moveDrag(event: React.PointerEvent<HTMLElement>) {
    if (dragging === null) return;

    const under = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-tag-group-index]");
    if (!under || !containerRef.current?.contains(under)) return;

    const target = Number(under.dataset.tagGroupIndex);
    if (!Number.isFinite(target) || target === dragging) return;

    const next = [...tags];
    const [moved] = next.splice(dragging, 1);
    if (moved === undefined) return;
    next.splice(target, 0, moved);
    commit(next);
    setDragging(target);
  }

  function endDrag() {
    setDragging(null);
  }

  return (
    <div className="space-y-2">
      {label === undefined ? null : (
        <div>
          <Label>{label}</Label>
          {hint === undefined ? null : (
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {hint}
            </p>
          )}
        </div>
      )}

      <div ref={containerRef} className="flex min-h-8 flex-wrap items-center gap-1.5">
        {tags.map((tag, index) => (
          <span
            key={tag}
            data-tag-group-index={index}
            className={cn(
              "inline-flex touch-none items-center gap-1 rounded-full border border-border bg-muted/60 py-0.5 pr-1 pl-1.5 text-xs",
              dragging === index && "border-primary bg-primary/10",
            )}
          >
            <button
              type="button"
              aria-label={`拖动排序：${tag}`}
              className="cursor-grab text-muted-foreground active:cursor-grabbing"
              onPointerDown={(event) => startDrag(event, index)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <GripVerticalIcon aria-hidden className="size-3.5" />
            </button>
            <span>{tag}</span>
            <button
              type="button"
              aria-label={`移除标签：${tag}`}
              className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => remove(tag)}
            >
              <XIcon aria-hidden className="size-3" />
            </button>
          </span>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <Input
          value={draft}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={add}
          disabled={draft.trim() === ""}
        >
          <PlusIcon aria-hidden className="size-3.5" />
          添加
        </Button>
      </div>
    </div>
  );
}

/** 逗号、全角逗号与顿号都算分隔符。 */
export function splitTags(value: string): string[] {
  return value
    .split(/[,，、]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");
}
