import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ArticleEditor } from "@/components/editor/article-editor";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import {
  categoryIdsForArticle,
  getArticleById,
  relatedForArticle,
} from "@/lib/services/articles";
import { getCategoryTree } from "@/lib/services/categories";
import { countMedia, getMediaById, listMedia } from "@/lib/services/media";
import { tagsForArticle } from "@/lib/services/tags";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";

/**
 * 文章编辑器。
 *
 * 路由刻意**不**挂在 `/dashboard/articles/` 下面。编辑器是一个可以挂到任意
 * 页面的模块，不是文章列表的下级页面 —— 挂在列表下面会带来两个副作用：
 * 侧边栏把「文章列表」当作当前页高亮（你其实在编辑器里），以及任何想复用
 * 编辑器的地方都被迫接受这层 URL 层级。
 *
 * 现在 `/dashboard/editor/<id>` 不属于任何导航条目，侧边栏保持静止，编辑器
 * 自带「全部文章」返回链接说明从哪来、能回哪去。
 */

export async function generateMetadata(
  props: PageProps<"/dashboard/editor/[id]">,
): Promise<Metadata> {
  const { id } = await props.params;
  const article = await getArticleById(id);
  return { title: article ? `编辑 — ${article.title}` : "未找到文章" };
}

export default async function EditorPage(
  props: PageProps<"/dashboard/editor/[id]">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const { id } = await props.params;
  const article = await getArticleById(id);
  if (!article) notFound();

  /*
    侧栏要用的四份数据，一次并发取完。

    「从相册选择」只取一小批：它是个挑选器，不是文件管理器 —— 需要更多的话旁边就有
    照片页的入口。把所有文件都塞进这一个页面既慢又没必要。
  */
  const [
    categoryTree,
    categoryIds,
    tags,
    related,
    albumItems,
    albumTotal,
    time,
    config,
    cover,
  ] = await Promise.all([
    getCategoryTree(),
    categoryIdsForArticle(article.id),
    tagsForArticle(article.id),
    relatedForArticle(article.id),
    listMedia({ collectionSlug: "album", limit: 30 }),
    countMedia("album"),
    getTimeContext(),
    getSiteConfig(),
    article.coverMediaId ? getMediaById(article.coverMediaId) : Promise.resolve(null),
  ]);

  return (
    <div className="space-y-5">
      {/*
        「全部文章」「查看公开页面」那几行搬进了 `ArticleEditor` —— 它要在
        返回时拦一句「这篇还没保存过」。拦截需要知道「有没有未保存的内容」，
        而那个状态只在编辑器里。见那边 `handleBack` 的说明。
      */}
      <ArticleEditor
        key={article.id}
        article={article}
        initialCover={cover}
        categoryTree={categoryTree}
        initialCategoryIds={categoryIds}
        initialTags={tags.map((tag) => tag.name)}
        initialRelated={related}
        albumItems={albumItems}
        albumTotal={albumTotal}
        time={time}
        siteTitle={config.title}
      />
    </div>
  );
}
