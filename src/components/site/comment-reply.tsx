"use client";

import { ReplyIcon } from "lucide-react";
import * as React from "react";

import {
  CommentForm,
  type CommentFormContext,
} from "@/components/site/comment-form";
import { Button } from "@/components/ui/button";

/**
 * 一条评论下面的「回复」。
 *
 * ── 为什么回复框是点开才挂载的，而不是一直渲染着 ──────────────────────────
 * 一条有几十条回复的评论树，如果每个节点都预先渲染一个表单，页面上就会有几十个
 * `useActionState`、几十个 textarea、以及几十个 localStorage 定时器 —— 而其中同时最多
 * 只有一个会被用到。一个页面上有几十个隐藏表单不只是浪费，它还会让「回复」这件事在
 * 键盘导航与读屏里变成几十个看不见的输入框。
 *
 * 所以：没点开时这里只有一个按钮，点开才挂载表单。
 *
 * ── 它为什么必须是客户端组件 ────────────────────────────────────────────
 * 「哪一条正在被回复」是纯界面状态，服务端不需要知道，也不该因为展开一个回复框就重新
 * 渲染整棵树。
 */
export function CommentReply({
  context,
  parentId,
  disabled,
}: {
  context: CommentFormContext;
  parentId: string;
  /** 已锁定的评论不能回复：服务端也会拒绝，这里只是不摆出一个必然失败的入口。 */
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);

  if (disabled) return null;

  if (!open) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <ReplyIcon className="size-3.5" aria-hidden />
        回复
      </Button>
    );
  }

  return (
    <div className="mt-2">
      <CommentForm
        context={context}
        parentId={parentId}
        variant="reply"
        // 取消只是收起；已经写的内容留在 localStorage 里，下次点开还在。
        onCancel={() => setOpen(false)}
        onDone={() => setOpen(false)}
      />
    </div>
  );
}
