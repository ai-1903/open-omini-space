import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { Reveal } from "@/components/reveal";
import { ArticleList } from "@/components/site/article-list";
import { SkeletonVeil } from "@/components/perf/skeleton-shapes";
import { LoadMoreLink } from "@/components/site/load-more-link";
import { Card, CardContent } from "@/components/ui/card";
import { listPublishedArticlesPage } from "@/lib/services/articles";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";

/**
 * Public article list.
 *
 * 取数（`listPublishedArticlesPage`）在 SQL 里只取已发布的行，草稿不会因为某处忘了
 * 过滤就出现在这里。
 *
 * 页头页脚不在这里 —— 它们由 `(site)/layout.tsx` 提供。
 *
 * 页面上的字都来自「文章和作品 → 列表」那一节的设置（眉标、标题、空列表文案与
 * 链接文字）。副标题读的是站点描述，那是另一个设置项，没有为这一页再单独开一个 ——
 * 同一句话有第二个来源，两者迟早会漂移。
 */

export async function generateMetadata(): Promise<Metadata> {
  const config = await getSiteConfig();
  return {
    title: config.listTitle,
    /*
      描述仍围绕站名拼，不跟随「列表标题」。
      它是一句「这是 X 的什么」，跟标题各说各的：标题改成「笔记」时，描述仍然是
      「iCerya 的文章。」—— 那正是想要的，因为这一页确实还是文章列表。
    */
    description: `${config.title} 的文章。`,
  };
}

export default async function PostsPage(props: PageProps<"/posts">) {
  // The list is database-backed; without this the build would freeze the
  // current rows into a static page that never updates.
  await connection();

  const [config, time] = await Promise.all([
    getSiteConfig(),
    getTimeContext(),
  ]);

  /*
    「继续加载」撑到多大了。与 `/trice` 同一套：窗口在地址栏里，非法值退回设置里那个数。

    上限 500 是防御性的：窗口每点一次就长一段，而这个值由地址栏带着走 —— 一个手改的
    `?limit=100000` 会让这一页试图把全站文章一次渲染出来。
  */
  const query = await props.searchParams;
  const rawLimit = query.limit;
  const shown =
    typeof rawLimit === "string" && /^\d+$/.test(rawLimit)
      ? Math.min(Math.max(Number(rawLimit), config.postsPerPage), 500)
      : config.postsPerPage;

  const { pinned, items: articles, total } = await listPublishedArticlesPage(
    0,
    shown,
  );

  /*
    一次请求取一个「现在」。

    每一行各调一次 `new Date()` 的话，一篇恰好卡在阈值上的文章会在两次取数之间
    改变状态 —— 同一页上出现一行带「新」、另一行不带，而它们发布时间的差只有几毫秒。
  */
  const now = new Date();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 sm:px-6">
      <section className="pt-14 pb-10 sm:pt-20">
        <Reveal>
          {/* 眉标留空时不渲染那个元素，而不是渲染一个空的 <p> 占着它那份外边距。 */}
          {config.listEyebrow ? (
            <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
              {config.listEyebrow}
            </p>
          ) : null}

          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            {config.listTitle}
          </h1>
          {/*
            这一行有自己的设置项，不再读站点描述。

            从前它读的是「站点描述」—— 那句话是给**整个站点**写的，而列表页往往想要
            另一句（「随手记下的东西」与「我的个人空间」不是一回事）。两个来源在这里
            是有意的：一处改的是站点在别处的自我介绍，一处改的是这一页的开场白。
            留空则不渲染，而不是回退到站点描述 —— 回退会让「不想要这段话」做不到。
          */}
          {config.listDescription ? (
            <p className="mt-3 max-w-lg text-pretty text-sm leading-relaxed text-muted-foreground">
              {config.listDescription}
            </p>
          ) : null}
        </Reveal>
      </section>

      {pinned.length === 0 && articles.length === 0 ? (
        <Reveal>
          <Card className="border-dashed bg-transparent">
            <CardContent className="py-12 text-center">
              <p className="text-sm text-muted-foreground">
                {config.listEmptyText}
              </p>
              <Link
                href="/dashboard/articles"
                className="mt-2 inline-block text-sm underline underline-offset-4 hover:text-foreground"
              >
                {config.listEmptyLink}
              </Link>
            </CardContent>
          </Card>
        </Reveal>
      ) : (
        /*
          遮罩盖在这一段上，至少 100 毫秒之后再淡出（见 `SkeletonVeil`）。里面的
          `animate-in fade-in` 是内容自己的淡入 —— 两者叠起来就是「骨架屏 → 内容」的
          交叉淡入，骨架屏关掉时只剩后者。

          行数取「实际有几篇」而不是写死：一篇却压着一屏骨架块，淡出那一下的落差比
          一闪而过更明显。置顶也计入该数：置顶同样占着列表的位置。
        */
        <SkeletonVeil
          rows={Math.min(Math.max(pinned.length + articles.length, 1), 6)}
          withCover
        >
          <div className="animate-in fade-in duration-(--duration-slow)">
            <ArticleList
              pinned={pinned}
              items={articles}
              showExcerpts={config.showExcerpts}
              coverMode={config.coverPlaceholderMode}
              coverPresets={config.coverPresets}
              badgeTrailing={config.newBadgeTrailing}
              time={time}
              now={now}
            />
          </div>
        </SkeletonVeil>
      )}

      {/* 窗口在**当前这一段**的基础上再长一段 —— 接着往下读，不是换一批。 */}
      <LoadMoreLink
        href={`/posts?limit=${shown + config.postsPerPage}`}
        remaining={total - articles.length}
        label="篇"
      />
    </main>
  );
}
