import { Loading, Skeleton } from "@/components/perf/skeleton";

/**
 * 评论区还没到的时候铺的东西。
 *
 * ── 形状照着真评论量 ────────────────────────────────────────────────────
 * 一条评论是「一个圆头像 + 一个名字 + 几行正文」，所以骨架也是这个形状。
 * 这不是审美问题：形状对不上的话，真内容到位的那一刻整块会**跳一下**，
 * 而那一下比没有骨架屏更糟 —— 它读起来像页面出了错又自己好了。
 *
 * ⚠️ 正文的行宽刻意参差（`w-full` / `w-11/12` / `w-2/3`）。三段等宽会读成一张表格，
 * 而评论不是表格。
 *
 * ── 它外面套一层 `Loading` ──────────────────────────────────────────────
 * 「关掉骨架屏之后变成转圈」那个决定在 `Loading` 里，全站只有那一处 ——
 * 所以这里不需要知道设置是什么。见 `components/perf/skeleton.tsx` 的文件头。
 */
export function CommentSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <Loading className="mt-6">
      <div className="space-y-6">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex gap-3">
            <Skeleton className="size-10 shrink-0 rounded-full" />

            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </div>
        ))}
      </div>
    </Loading>
  );
}
