import { EyeIcon, HeartIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { ArticleCoverThumb } from "@/components/site/article-cover-thumb";
import { TagLine } from "@/components/site/tag-line";
import { NewBadge } from "@/components/site/new-badge";
import type { ArticleListEntry } from "@/lib/services/articles";
import type { CoverPlaceholderMode } from "@/lib/settings/covers";
import { formatPostDateWithWeekday, isNewPost, type TimeContext } from "@/lib/time";

/**
 * 文章列表里的一行。
 *
 * 可点区域覆盖整行，链接落在标题上。
 *
 * 标题链接用 `after:absolute after:inset-0` 撑满整行，点封面或空白处都能进文章。
 * 分类是本行里另一个导航目标，带 `relative z-10` 站在覆盖层之上，点分类不会被
 * 标题链接抢走。
 *
 * 不做成整行一个 `<Link>`：分类也是链接，链接不能互相嵌套。把行包进 Link、分类改用
 * 按钮或阻止冒泡，两种做法都要在点击与键盘上各绕一次，代价比覆盖层大一截。
 *
 * 日期用「相对时间 + 星期」：相对时间由设置决定是否启用（见 `formatPostDate`）；
 * 星期始终附在后面，因为「3 天前」回答不了「当天是周几」。两者由
 * `formatPostDateWithWeekday` 拼一次，行内不再各自拼接。
 *
 * 标签是纯文本：标签无独立页面，做成可点的样子等于指向不存在的地址。
 * 计数为 0 也照常显示 —— 隐藏 0 会让同一列在不同行上对齐不住，也会让「还没人看过」
 * 与「不显示该数」变成同一件事。
 */
export function ArticleListRow({
  article,
  showExcerpts,
  coverMode,
  coverPresets,
  badgeTrailing,
  time,
  now,
}: {
  article: ArticleListEntry;
  showExcerpts: boolean;
  coverMode: CoverPlaceholderMode;
  coverPresets: readonly string[];
  badgeTrailing: boolean;
  time: TimeContext;
  now: Date;
}) {
  const publishedAt = article.publishedAt
    ? new Date(article.publishedAt)
    : null;

  const showBadge =
    time.newBadge && publishedAt !== null && isNewPost(publishedAt, now);

  return (
    <li className="group relative flex gap-4 py-5 transition-colors hover:bg-muted/30 sm:gap-5">
      {/*
        小屏不显示封面。

        该是版式决定，不是省事：窄屏上封面占掉五分之一宽之后，标题与摘要各自只剩
        两三行的地方，而该行 `+N` 的标签也要从同一条里挤。封面搬到详情页去看。
      */}
      <ArticleCoverThumb
        cover={article.cover}
        mode={coverMode}
        presets={coverPresets}
        articleId={article.id}
        className="hidden w-20 sm:block sm:w-24"
      />

      {/*
        `min-w-0` 不可省：flex 子项的默认最小宽度由内容决定，长标题会把该列顶宽，
        于是标题的 `line-clamp-2` 永远不触发。
      */}
      <div className="min-w-0 flex-1">
        <h2 className="text-base leading-snug font-medium tracking-tight">
          <Link
            href={`/posts/${article.slug}`}
            className="line-clamp-2 outline-none after:absolute after:inset-0 group-hover:underline group-hover:underline-offset-4 focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {article.title}
          </Link>
        </h2>

        {showExcerpts && article.excerpt ? (
          <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
            {article.excerpt}
          </p>
        ) : null}

        {/*
          小屏与桌面在该行上排的东西不同：

            小屏  `年份 · 分类 · 标签`（放不下的标签收成 `+N`）
            桌面  `时间 + 星期 · 分类 · 标签 · 浏览 · 点赞`

          两份都在 DOM 里、由断点切换 —— 与页头该两份是同一条理由：用 JS 判宽度会
          让服务端渲染的结构与客户端首帧对不上。

           该行从 `flex-wrap` 改成了不换行。换行在窄屏上会把四行版式撑成五行，
          而在宽屏上「标签多就换行」与「标签多就 +N」是同一件事的两种答案 —— 一处
          只能有一个。代价是：桌面端标签极多时也会出 `+N`，而不是折行。
        */}
        <div className="mt-2 flex items-center gap-x-2.5 text-xs text-muted-foreground">
          <span className="flex shrink-0 items-center gap-1.5">
            {showBadge && !badgeTrailing ? <NewBadge /> : null}

            <time
              dateTime={article.publishedAt ?? undefined}
              className="hidden text-[11px] whitespace-nowrap sm:inline"
            >
              {publishedAt
                ? formatPostDateWithWeekday(publishedAt, time, now)
                : ""}
            </time>

            {/* 小屏只留年份：该行还要放分类、标签与 `+N`，星期是最不值钱的该项。 */}
            <time
              dateTime={article.publishedAt ?? undefined}
              className="text-[11px] whitespace-nowrap sm:hidden"
            >
              {publishedAt ? String(publishedAt.getFullYear()) : ""}
            </time>

            {showBadge && badgeTrailing ? <NewBadge /> : null}
          </span>

          {article.categories.map((category) => (
            <MetaItem key={category.id}>
              <Link
                href={`/categories/${category.slug}`}
                className="relative z-10 whitespace-nowrap underline-offset-4 transition-colors hover:text-foreground hover:underline"
              >
                {category.name}
              </Link>
            </MetaItem>
          ))}

          {article.tags.length > 0 ? (
            <MetaItem shrink>
              <TagLine
                tags={article.tags.map((tag) => tag.name)}
                className="min-w-0"
              />
            </MetaItem>
          ) : null}

          {/* 桌面：浏览与点赞跟在元信息后面，靠右。 */}
          <span className="ml-auto hidden shrink-0 items-center gap-2.5 sm:flex">
            <span className="inline-flex items-center gap-1">
              <EyeIcon className="size-3.5" aria-hidden />
              <span className="tabular-nums">{article.viewCount}</span>
              <span className="sr-only">次浏览</span>
            </span>

            <span className="inline-flex items-center gap-1">
              <HeartIcon className="size-3.5" aria-hidden />
              <span className="tabular-nums">{article.likeCount}</span>
              <span className="sr-only">个赞</span>
            </span>
          </span>
        </div>

        {/* 小屏：浏览与点赞单独一行，靠右。 */}
        <div className="mt-1.5 flex items-center justify-end gap-3 text-xs text-muted-foreground sm:hidden">
          <span className="inline-flex items-center gap-1">
            <EyeIcon className="size-3.5" aria-hidden />
            <span className="tabular-nums">{article.viewCount}</span>
            <span className="sr-only">次浏览</span>
          </span>

          <span className="inline-flex items-center gap-1">
            <HeartIcon className="size-3.5" aria-hidden />
            <span className="tabular-nums">{article.likeCount}</span>
            <span className="sr-only">个赞</span>
          </span>
        </div>
      </div>
    </li>
  );
}

/**
 * 元信息之间的间隔点。
 *
 * 与文章页的 `MetaItem` 同一个写法：点本身对读屏隐藏，内容不隐藏。写成三段
 * `<span>·</span>` 拼在一起的话，读屏会把点也念出来。
 */
function MetaItem({
  children,
  shrink = false,
}: {
  children: ReactNode;
  /** 允许该项被压缩。标签该项要 `min-w-0`，否则该会把全行顶宽而不出 `+N`。 */
  shrink?: boolean;
}) {
  return (
    <span
      className={cn(
        "flex items-center gap-2.5",
        shrink && "min-w-0 flex-1",
      )}
    >
      <span aria-hidden className="text-muted-foreground/40">
        ·
      </span>
      {children}
    </span>
  );
}
