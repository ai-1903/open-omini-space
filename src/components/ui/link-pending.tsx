"use client";

import { Loader2Icon } from "lucide-react";
import { useLinkStatus } from "next/link";

/**
 * 软导航期间的转圈。**必须渲染在 `<Link>` 内部** —— `useLinkStatus` 只在那里面拿得到
 * 状态（它读的是 Link 自己维护的一份 context）。
 *
 * 为什么需要它。Next 的软导航不会整页刷新，所以点了之后页面看着毫无变化、直到新内容
 * 出现。评论区的「加载更多」就是这样：读者点一下，然后什么都不知道地等一会儿 ——
 * 那段时间里他会怀疑自己没点到。
 *
 * 不用 pending 时返回 `null`，所以没有 pending 的地方不会多出空位。
 */
export function LinkPending() {
  const { pending } = useLinkStatus();

  if (!pending) return null;

  return (
    /*
      `aria-hidden`：这是视觉反馈，读屏用户拿到的是同一次导航本身 ——
      给它一个标签反而会让它被念成两个元素。
    */
    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
  );
}
