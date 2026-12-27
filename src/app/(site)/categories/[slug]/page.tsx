import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { Reveal } from "@/components/reveal";
import { ArticleList } from "@/components/site/article-list";
import { Card, CardContent } from "@/components/ui/card";
import { listPublishedArticlesByCategorySlug } from "@/lib/services/articles";
import { getCategoryBySlug } from "@/lib/services/categories";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";

/**
 * 一个分类下的公开文章列表。
 *
 * ── 入口只有一处 ────────────────────────────────────────────────────────
 * 导航栏里没有分类项 —— 分类是站主自建的、数量不定，塞进导航会让它随内容变长。这一页
 * 由**文章页的分类标签**链进来（见 `site-article.ts` 的 `categories`）。所以如果哪天
 * 把文章页那段分类栏删掉，这个页面就成了谁也到不了的孤岛。
 *
 * ── 路由为什么是 `/categories/<slug>` 而不是 `/posts/category/<slug>` ────
 * 后者技术上可行（`/posts/category/x` 是两段，不会和单段的 `/posts/[slug]` 撞），但
 * `/posts/category` 这个没有 slug 的地址会落进 `[slug]`，被当成一篇叫「category」的
 * 文章去查 —— 一个语义含糊的地址。分类与文章在地址上分开，两边都不必提防对方。
 *
 * ── 「分类不存在」与「分类下没有文章」是两回事 ──────────────────────────
 * 前者 404，后者是一个空列表加一句说明。合并处理会让一个确实存在但还没写东西的分类
 * 看起来像是不存在，而那正是新建分类之后的必然状态。
 */

export async function generateMetadata(
  props: PageProps<"/categories/[slug]">,
): Promise<Metadata> {
  const { slug } = await props.params;
  const [category, config] = await Promise.all([
    // 只查分类，不查它的文章：生成标题不需要那些行，而 `limit` 传 0 会被当成「不限」
    // （假值），反而把整页文章都读出来。
    getCategoryBySlug(slug),
    getSiteConfig(),
  ]);

  if (!category) return { title: "未找到" };

  return {
    title: category.name,
    description: category.description || `${config.title} 的分类。`,
  };
}

export default async function CategoryPage(
  props: PageProps<"/categories/[slug]">,
) {
  const { slug } = await props.params;

  // 与 `/posts` 同理：内容是数据库驱动的，不声明就会在构建期被固化成一张静态页。
  await connection();

  const [config, time] = await Promise.all([
    getSiteConfig(),
    getTimeContext(),
  ]);

  const result = await listPublishedArticlesByCategorySlug(
    slug,
    config.postsPerPage,
  );

  if (!result) notFound();

  const { category, articles } = result;

  /*
    与 `/posts` 同一条理由：一次请求取一个「现在」，否则一篇恰好卡在阈值上的文章会在
    两次取数之间改变状态，同一页上出现一行带「新」而另一行不带。
  */
  const now = new Date();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 sm:px-6">
      <section className="pt-14 pb-10 sm:pt-20">
        <Reveal>
          <Link
            href="/posts"
            className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeftIcon className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
            全部文章
          </Link>

          {/*
            眉标写死成「分类」而不是做成设置项：它是这一页的类型说明，不是可替换的
            文案 —— 「分类」这两个字说清了这一页是什么，换成别的反而会含糊。
          */}
          <p className="mt-6 text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            分类
          </p>

          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            {category.name}
          </h1>

          {/* 分类说明可以为空（绝大多数分类不会有），那时不渲染这个元素。 */}
          {category.description ? (
            <p className="mt-3 max-w-lg text-pretty text-sm leading-relaxed text-muted-foreground">
              {category.description}
            </p>
          ) : null}
        </Reveal>
      </section>

      {articles.length === 0 ? (
        <Reveal>
          <Card className="border-dashed bg-transparent">
            <CardContent className="py-12 text-center">
              {/*
                复用列表页那句空状态文案，而不为分类页另开一个设置项：想说的话是同一句
                （这里还没有东西），而两个设置项只会让站主改了一个、忘了另一个。
              */}
              <p className="text-sm text-muted-foreground">
                {config.listEmptyText}
              </p>
            </CardContent>
          </Card>
        </Reveal>
      ) : (
        // 分类页不拆置顶：全部文章按发布时间倒序排在同一列里。
        <ArticleList
          items={articles}
          showExcerpts={config.showExcerpts}
          coverMode={config.coverPlaceholderMode}
          coverPresets={config.coverPresets}
          badgeTrailing={config.newBadgeTrailing}
          time={time}
          now={now}
        />
      )}
    </main>
  );
}
