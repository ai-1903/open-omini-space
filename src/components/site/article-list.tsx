import { ArticleListRow } from "@/components/site/article-list-row";
import type { ArticleListEntry } from "@/lib/services/articles";
import type { CoverPlaceholderMode } from "@/lib/settings/covers";
import type { TimeContext } from "@/lib/time";

/**
 * 公开站的文章列表。`/posts` 与 `/categories/[slug]` 共用同一份。
 *
 * 抽出该组件的唯一理由是设置：列表行为由「文章和作品」设置里「列表」一节的四项决定
 * （每页数量、摘要开关、自然时间、新徽标）。各页各写一份渲染的话，四项将来只会
 * 在其中一个页面上生效，而另一个页面会安静地不跟随设置。
 *
 * 置顶单独成组，两组共用同一个行：置顶区的差别只有位置与一行「置顶」标记，行本身
 * 与普通区完全一样。因此此处决定怎么分组，行组件决定一行长什么样。
 *
 * 分类页不拆置顶：该页把全部文章放进 `items`，`pinned` 留空。题面就是
 * 「该分类里有哪些文章」，把置顶抽到上面会让按分类阅读断成两截。
 *
 * 每页数量不在此处处理：`postsPerPage` 是查询的参数，调用方取数时就要用上（`limit`），
 * 所以此组件拿到的是已经截断好的数组。在此处再截一次等于把同一件事说两遍。
 *
 * 页面位置由调用方决定：标题、分页与「共 N 篇」属于页面，不属于列表本身。
 */
export function ArticleList({
  pinned = [],
  items,
  showExcerpts,
  coverMode,
  coverPresets,
  badgeTrailing,
  time,
  now,
}: {
  /** 置顶的文章，已经按置顶等级与发布时间排好。全部渲染，不再截断。 */
  pinned?: readonly ArticleListEntry[];
  /** 非置顶的文章，已经按发布时间倒序排好并按窗口截断。 */
  items: readonly ArticleListEntry[];
  showExcerpts: boolean;
  /** 没有封面的文章画什么。三档，见 `ArticleCoverThumb`。 */
  coverMode: CoverPlaceholderMode;
  /** 预设封面。只在 `coverMode` 为 `preset` 时用得上。 */
  coverPresets: readonly string[];
  /** 「新」徽标排在时间之后（true）还是之前。 */
  badgeTrailing: boolean;
  time: TimeContext;
  now: Date;
}) {
  const row = (article: ArticleListEntry) => (
    <ArticleListRow
      key={article.id}
      article={article}
      showExcerpts={showExcerpts}
      coverMode={coverMode}
      coverPresets={coverPresets}
      badgeTrailing={badgeTrailing}
      time={time}
      now={now}
    />
  );

  return (
    <div className="pb-10">
      {pinned.length > 0 ? (
        <section aria-label="置顶文章" className="mb-6">
          {/*
            标记用 `p` 而不是标题：置顶区的每一行标题仍是 h2 层级，再插一个 h2
            会让标题层级在同一页上出现两个同级开头。
          */}
          <p className="pb-2 text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
            置顶
          </p>
          <ul className="divide-y divide-border/60 border-t border-border/60">
            {pinned.map(row)}
          </ul>
        </section>
      ) : null}

      <ul className="divide-y divide-border/60 border-t border-border/60">
        {items.map(row)}
      </ul>
    </div>
  );
}
