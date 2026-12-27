"use client";

import { MessageSquareIcon } from "lucide-react";

import { scrollToY } from "@/lib/scroll";

/**
 * 二级导航右侧的评论入口。
 *
 * 点击之后平滑滚到评论区（`#comments`，id 在评论功能还不存在时就定下来了）。
 *
 * 落点减掉二级导航自身的高度：导航是 sticky 的，吸住之后会盖住正文顶部一段，
 * 不减的话评论区的第一行正好压在导航底下。
 */
export function CommentJump({ count }: { count: number }) {
  const jump = () => {
    const section = document.getElementById("comments");
    if (!section) return;

    const nav = document.querySelector("[data-nav-sub]");
    const offset =
      nav instanceof HTMLElement ? nav.getBoundingClientRect().height : 0;

    window.history.replaceState(null, "", "#comments");
    scrollToY(section.getBoundingClientRect().top + window.scrollY - offset);
  };

  return (
    <button
      type="button"
      onClick={jump}
      className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
    >
      <MessageSquareIcon className="size-3.5 shrink-0" aria-hidden />
      {count}
    </button>
  );
}
