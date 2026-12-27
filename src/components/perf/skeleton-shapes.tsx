import type * as React from "react";
import type { ReactNode } from "react";

import { Loading, Skeleton } from "@/components/perf/skeleton";
import { cn } from "@/lib/utils";

/**
 * 骨架屏的**形状库**。新页面从这里挑一个，不自己画。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  登记处就是 `loading.tsx` —— 不需要另建一个
 * ══════════════════════════════════════════════════════════════════════════
 * 一开始我想给骨架屏建一张「这一页用哪个形状」的登记表。那是多余的：Next 已经
 * 给了每个路由一个声明加载界面的地方，就是它自己的 `loading.tsx`。
 *
 *   路由目录下放一个 loading.tsx，挑一个形状返回 —— 就这么多。
 *
 * 于是「新页面不需要额外适配」这句话落成了三件具体的事：
 *
 *   1. 形状从这一个文件里挑，不自己画（免得每页一套、越走越散）；
 *   2. 关掉骨架屏之后变成转圈这件事由 `Loading` 一处决定，页面不用管；
 *   3. 换页的进场编排由 `PageEnter` 在布局层管，页面也不用管。
 *
 * ── 为什么不做「自动推导骨架屏」────────────────────────────────────────
 * 推导出来的只会是「一列等高的灰条」，而骨架屏的全部价值在于**像真东西**：
 * 形状对不上的话，内容到位那一刻整块会跳一下，那比没有骨架屏更糟。
 * 「这一页长什么样」只有这一页知道，所以是**挑**，不是推。
 *
 * ── 什么时候**不**用骨架屏 ──────────────────────────────────────────────
 * 图片类的地方不用它。图片有自己的占位（ThumbHash 铺出的那片颜色），
 * 比灰块准得多 —— 见 `components/media/thumbhash-backdrop.tsx`。
 * 骨架屏留给**取数型**的块：列表、正文、评论、卡片网格。
 */

export function SkeletonVeil({
  rows = 4,
  withAvatar = false,
  withCover = false,
  children,
}: {
  rows?: number;
  withAvatar?: boolean;
  /** 文章列表左侧带 4:3 封面的行。 */
  withCover?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="relative">
      {/*
        遮罩在 DOM 里排在内容**之前**，靠 `z-10` 盖住它 —— 不是排在后面靠文档顺序。
        顺序反过来的话，读屏与「按 Tab 键」仍然先碰到内容（那是对的），但视觉上遮罩
        会压在下面看不见，于是整段失效而没人发现。
      */}
      <div
        aria-hidden
        data-slot="skeleton-veil"
        className={cn(
          "skeleton-veil pointer-events-none absolute inset-0 z-10 overflow-hidden bg-background",
          /*
            ⚠️ `tint-page` 不是装饰，是让这层底色**与它盖住的那一层算得一样**。

            这层遮罩必须是**不透明**的（它要在内容到位的那 100 毫秒里把内容盖住，
            再淡出），而晨昏主题的辉光是画在 body 上的另一层 —— 不带上这一条，
            遮罩就只画页面底色、把辉光整块盖掉，露出来是一块生硬的深色。
            （2026-09-15 站主报的就是这个。）

            带上 `tint-page` 之后它走的是与页面**同一批 CSS 规则**，
            所以辉光换了、它跟着换，不会走散。
          */
          "tint-page",
        )}
      >
        <ListSkeleton
          rows={rows}
          withAvatar={withAvatar}
          withCover={withCover}
        />
      </div>

      {children}
    </div>
  );
}

export function ListSkeleton({
  rows = 4,
  withAvatar = false,
  withCover = false,
  className,
}: {
  rows?: number;
  /** 瞬息那种带头像的形态。文章列表不带。 */
  withAvatar?: boolean;
  /** 文章列表左侧带 4:3 封面的形态。两者都给时只画封面。 */
  withCover?: boolean;
  className?: string;
}) {
  return (
    <Loading className={className}>
    <div
      /*
        `aria-hidden` 加 `aria-busy`：读屏软件不该把这些方块念出来，但它应该知道
        「这一块正在加载」—— 否则整块区域在它听来是**不存在**的。
      */
      aria-hidden
      data-slot="list-skeleton"
      className={cn("border-t border-border/60", className)}
    >
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="flex gap-3 border-b border-border/60 py-7"
        >
          {withCover ? (
            /*
              4:3 的封面位。宽度与行里 `ArticleCoverThumb` 的 `w-20 sm:w-24`
              取同一档；宽度对不上时，内容到位会让整行横向跳一下。
            */
            <span className="aspect-[4/3] w-20 shrink-0 animate-pulse rounded-lg bg-muted-foreground/15 sm:w-24" />
          ) : withAvatar ? (
            <span className="mt-0.5 size-10 shrink-0 animate-pulse rounded-full bg-muted-foreground/15" />
          ) : null}

          <div className="min-w-0 flex-1 space-y-2.5">
            {/* 名字与时间那一行 */}
            <span className="block h-4 w-40 animate-pulse rounded bg-muted-foreground/15" />

            {/* 正文。最后一行短一些 —— 等宽的几行看起来像表格，不像一段话。 */}
            <span className="block h-4 w-full animate-pulse rounded bg-muted-foreground/15" />
            <span className="block h-4 w-11/12 animate-pulse rounded bg-muted-foreground/15" />
            <span className="block h-4 w-2/3 animate-pulse rounded bg-muted-foreground/15" />
          </div>
        </div>
      ))}
    </div>
  );
    </Loading>
  );
}

/**
 * 一整个列表页：页头 + 列表。
 *
 * 这是 `posts` 与 `trice` 两条路由共用的形状 —— 它们的差别只有两处：
 * 哪个标题、列表带不带头像。把这两处做成参数，那两个 `loading.tsx` 就各自只剩
 * 一行；不这么做的话，「页头也要占位」这条判断会在两处各写一遍，而只要有一处忘了，
 * 那一页内容到位时就会被页头顶下去。
 */
export function ListPageSkeleton({
  rows = 5,
  withAvatar = false,
  withCover = false,
}: {
  rows?: number;
  withAvatar?: boolean;
  withCover?: boolean;
}) {
  return (
    <Loading className="mx-auto w-full max-w-3xl px-4 sm:px-6">
      <section className="pt-14 pb-10 sm:pt-20">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="mt-3 h-9 w-36" />
        <Skeleton className="mt-4 h-4 w-72" />
      </section>

      {/* 列表那一层自己也是 Loading，但这里不再包一层 —— 外面这一层已经够了。 */}
      <ListSkeleton rows={rows} withAvatar={withAvatar} withCover={withCover} />
    </Loading>
  );
}

/* -------------------------------------------------------------------------- */
/* 正文                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一篇文章。版心、大标题、几行摘要，然后几段正文与一个插图块。
 *
 * 正文那几段的宽度刻意参差 —— 等宽会读成一张表格，而一篇散文不是表格。
 */
export function ArticleSkeleton({ className }: { className?: string }) {
  return (
    <Loading className={cn("mx-auto w-full max-w-3xl px-4 sm:px-6", className)}>
      <div className="pt-14 pb-10 sm:pt-20">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="mt-3 h-9 w-4/5" />
        <Skeleton className="mt-4 h-4 w-72" />
      </div>

      <div className="space-y-3">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>

      {/* 插图那一块：它在真页面里是 16:9 上下的一张图。 */}
      <Skeleton className="mt-8 aspect-video w-full rounded-xl" />

      <div className="mt-8 space-y-3">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-10/12" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    </Loading>
  );
}

/* -------------------------------------------------------------------------- */
/* 网格                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一片等高的卡片网格。相册与图库那类「一排排同形状的东西」用它。
 *
 * ⚠️ 列数与 `gap` 必须与**真页面**一致。对不上不是「差一点」，是内容到位那一刻
 * 整片重新排一次 —— 而那正是骨架屏要消灭的东西。
 */
export function GridSkeleton({
  count = 6,
  columns = "sm:grid-cols-2 lg:grid-cols-3",
  aspect = "aspect-[4/3]",
  className,
}: {
  count?: number;
  /** 与真页面同一串列数类名。 */
  columns?: string;
  /** 每一格的形状。 */
  aspect?: string;
  className?: string;
}) {
  return (
    <Loading className={className}>
      <div className={cn("grid grid-cols-1 gap-3", columns)}>
        {Array.from({ length: count }, (_, index) => (
          <Skeleton key={index} className={cn("w-full rounded-xl", aspect)} />
        ))}
      </div>
    </Loading>
  );
}
