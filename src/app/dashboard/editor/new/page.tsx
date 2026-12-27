import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ArticleEditor } from "@/components/editor/article-editor";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { EMPTY_DOCUMENT } from "@/lib/lexical/config";
import { createArticle } from "@/lib/services/articles";
import { getCategoryTree } from "@/lib/services/categories";
import { countMedia, listMedia } from "@/lib/services/media";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";

export const metadata: Metadata = { title: "写文章" };

/**
 * 「写文章」= 先落一行草稿，再进编辑器。
 *
 * 创建放在服务端渲染期间，不用客户端 effect：严格模式下 effect 会执行两次，
 * 第一次创建、清理函数随即丢弃结果，表现是草稿已经写进库而页面停在「正在创建」。
 * 文章一侧踩过一次，随笔入口的注释记着同一件事，见 `dashboard/essays/new/page.tsx`。
 *
 * 登录校验必须在创建之前：Next 并行渲染 layout 与 page，layout 判定未登录并不阻止
 * 本页继续执行，而本页的第一件事就是写库。
 *
 * 已知取舍：本页是一次带副作用的 GET。浏览器后退会再建一篇草稿，已登录浏览器发出的
 * 预取同理。草稿在文章列表里可删，代价可接受；换来的是无客户端竞态。
 *
 * 创建失败不抛错：退回「按保存时创建」的旧行为（`article` 传 `null`），作者至少能
 * 继续写，正文不丢。
 */
export default async function NewArticlePage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const created = await createArticle({
    title: "未命名文章",
    slug: "",
    // `EMPTY_DOCUMENT` 就是一份 Lexical 文档，所以格式是 lexical。
    content: EMPTY_DOCUMENT,
    contentFormat: "lexical",
    status: "draft",
  });

  /*
    建好就换到真正的编辑器地址。留在本页的话，刷新与后退都会再建一篇，
    且地址所指的是一篇已经存在的文章。
  */
  if (created.ok) redirect(`/dashboard/editor/${created.data.id}`);

  /*
    创建失败要走一次服务器日志，否则回退路径在界面上看不出来。
  */
  console.error(`[article] 新建草稿失败：${created.message}`);

  /*
    回退路径：渲染空编辑器，保存时再创建。
    侧栏的分类 / 标签 / 关联阅读在落库之前无可继承的值，取空。
  */
  const [categoryTree, albumItems, albumTotal, time, config] = await Promise.all([
    getCategoryTree(),
    listMedia({ collectionSlug: "album", limit: 30 }),
    countMedia("album"),
    getTimeContext(),
    getSiteConfig(),
  ]);

  return (
    <ArticleEditor
      article={null}
      categoryTree={categoryTree}
      initialCategoryIds={[]}
      initialTags={[]}
      initialRelated={[]}
      albumItems={albumItems}
      albumTotal={albumTotal}
      time={time}
      siteTitle={config.title}
    />
  );
}
