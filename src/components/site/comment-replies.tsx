"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { ShiftList } from "@/components/ui/shift-list";

/**
 * 一条评论下面的回复列表，**一次只展开一部分**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它收的是 `children` 而不是数据
 * ══════════════════════════════════════════════════════════════════════════
 * 回复是**服务端渲染好的**（`CommentItem` 是服务端组件），这里只决定「露出前几个」。
 * 做成「传数据、在这里渲染」的话，`CommentItem` 与它下面整棵树都得变成客户端组件，而
 * 那条链上挂着 Markdown 渲染（react-markdown + rehype-sanitize）—— 那是几十 KB，会跟着
 * 每一个读过文章页的人下载，只为了一个「展开」按钮。
 *
 * 用 `children` 就没这个问题：React 允许客户端组件接收服务端渲染好的子树，而
 * `React.Children.toArray(children)` 能把它切成数组，露出前 n 个。**渲染留在服务端，
 * 取舍留在客户端**，各拿各的那一份。
 *
 * ── 3 条与 5 条这两个数 ─────────────────────────────────────────────────
 * 3 是先露出的量：一段对话的开始通常就是两三句，露这三条能让读者判断「这串值不值得读」。
 * 5 是每次展开的步长 —— 与评论分段的 10 不同，因为回复比顶层评论短、也更该连贯地读。
 *
 * 放在这个文件里而不是设置项：它们是**阅读节奏**，不是站点的策略，而调它们不会让站点
 * 变得更好或更坏。见 `lib/comment-emoji.ts` 里同一类判断。
 */
const INITIAL_REPLIES = 3;
const EXPAND_STEP = 5;

export function CommentReplies({
  children,
}: {
  /** 服务端渲染好的回复 `<li>` 列表。 */
  children: React.ReactNode;
}) {
  const all = React.Children.toArray(children);
  const [visible, setVisible] = React.useState(INITIAL_REPLIES);

  // 回复本来就不多时，没有「展开」这件事，也就没有按钮。
  if (all.length <= INITIAL_REPLIES) {
    return <ul className="mt-3 space-y-3">{children}</ul>;
  }

  const remaining = all.length - visible;

  return (
    <div className="mt-3">
      {/*
        点「展开」之后新露出来的那几条要**落下**，而不是凭空出现。
        用 ShiftList 是顺手的一步：它同时给了「新条目入场」与「其余条目让位」两件事 ——
        展开时列表变长、下面的按钮往下走，那也是一次位置变化。

        key 用下标：切片的起点固定，展开只是把尾部加长，所以已有条目的下标不变、新条目的
        下标是新的 —— 正是「谁是新来的」这个判据要的。
      */}
      <ShiftList
        className="space-y-3"
        items={all
          .slice(0, Math.min(visible, all.length))
          .map((child, index) => ({ key: String(index), node: child }))}
      />

      {remaining > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-2 h-7 px-2 text-xs text-muted-foreground"
          onClick={() => setVisible((current) => current + EXPAND_STEP)}
        >
          {/* 说清楚还有几条 —— 一个不带数字的「展开」让人无法判断要不要点。 */}
          展开其余 {remaining} 条回复
        </Button>
      ) : null}
    </div>
  );
}
