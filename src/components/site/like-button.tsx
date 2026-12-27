"use client";

import { HeartIcon } from "lucide-react";
import * as React from "react";

import { likeAction, unlikeAction } from "@/lib/actions/likes";
import { useLikeState, writeLikeState } from "@/components/site/like-state";
import type { LikeTarget } from "@/lib/services/likes";
import { cn } from "@/lib/utils";

/**
 * 那个心。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它**不是一个开关**
 * ══════════════════════════════════════════════════════════════════════════
 * 写侧刻意不去重：同一个人点两次就是两个赞，计数加二。所以心亮起来之后再点，
 * **还是加** —— 只有「取消」才减。
 *
 * 这不是疏忽，是站主 2026-09-18 定的，也是这一块与常见的点赞最不一样的地方。
 * 画的时候要留意：亮着的时候再点不能做成「没反应」（那看起来像坏了），也不能
 * 做成「灭掉」（那与写侧的语义相反）。这里让它照常加，并把计数立刻反映出来。
 *
 * ── 取消删的是「这个来源的全部行」 ──────────────────────────────────────
 * 同一个人点过三次再取消一次，计数减三、心灭掉。所以取消之后那个数**可能掉得
 * 比一次多**，而那是对的：只减一行的话心还亮着，看起来像没生效。
 *
 * ── 提交中不加禁用 ──────────────────────────────────────────────────────
 * 连点几次是正常用法（点两次就是两个赞），禁用会把那几次吞掉。两个动作在服务端
 * 都是幂等的，重复提交安全。
 */
export function LikeButton({
  target,
  initialLiked,
  initialCount,
  className,
  variant = "default",
  labels,
}: {
  target: LikeTarget;
  /** 这个访客赞过没有。由服务端用 `likedByViewer()` 取好。 */
  initialLiked: boolean;
  initialCount: number;
  className?: string;
  /** pill：随笔电子信里的抬升表面胶囊按钮。 */
  variant?: "default" | "pill";
  labels?: { idle: string; active: string };
}) {
  /*
    点赞态存在一份共享来源里，不在本地 —— 同一篇文章的点赞在二级导航栏与标题下各出现
    一次，两处各持一份 useState 的话，点了一处另一处不动。见 like-state.ts。
  */
  const { liked, count } = useLikeState(target, {
    liked: initialLiked,
    count: initialCount,
  });

  const idleLabel = labels?.idle ?? "喜欢";
  const activeLabel = labels?.active ?? "已喜欢";

  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  async function run(next: "like" | "unlike"): Promise<void> {
    setBusy(true);
    setMessage(null);

    const result =
      next === "like" ? await likeAction(target) : await unlikeAction(target);

    setBusy(false);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    /*
      计数用服务端回传的值，不在本地 +1 —— 本地推的话，取消时该减几就成了本地要猜的
      事（取决于他点过几次），而真实值只有服务端知道。

      写进共享状态而不是本地 useState：同一篇文章的点赞在二级导航栏与标题下各有一处，
      两处必须一起变。见 like-state.ts。
    */
    writeLikeState(target, {
      liked: next === "like",
      count: result.data.count,
    });
  }

  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <button
        type="button"
        onClick={() => void run(liked ? "unlike" : "like")}
        aria-pressed={liked}
        aria-label={variant === "pill" ? undefined : liked ? "取消点赞" : "点赞"}
        className={cn(
          variant === "pill"
            ? "essay-action-pill"
            : "inline-flex items-center gap-1 transition-colors",
          variant !== "pill" &&
            (liked
              ? "text-primary"
              : "text-muted-foreground hover:text-foreground"),
          busy && "opacity-60",
        )}
      >
        <HeartIcon
          aria-hidden
          className={cn("size-3.5", liked && "fill-current")}
        />
        {variant === "pill" ? (
          <span>{liked ? activeLabel : idleLabel}</span>
        ) : null}
        <span className="tabular-nums">{count}</span>
      </button>

      {message !== null ? (
        <span className="text-xs text-destructive">{message}</span>
      ) : null}
    </span>
  );
}
