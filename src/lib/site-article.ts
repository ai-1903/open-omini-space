import "server-only";

import { eq, inArray } from "drizzle-orm";

import type { ArticleContract } from "@/lib/data/collections";
import { db } from "@/lib/db";
import {
  media,
  type Article,
  type Category,
  type Media,
  type Tag,
} from "@/lib/db/schema";
import {
  categoriesForArticle,
  relatedForArticle,
} from "@/lib/services/articles";
import { tagsForArticle } from "@/lib/services/tags";
import {
  mlDisclosureNotice,
  mlDisclosureMeta,
  type AgeRating,
  type CustomBanner,
} from "@/lib/settings/content";

/**
 * 一篇文章在**前台**要显示的全部附加内容。
 *
 * 单独一个模块而不是写在页面里，因为它把五份数据拼在一起（封面、分类、标签、关联阅读、
 * 正文图片的适龄，再加上各种说明），而页面本身只该关心怎么把它们排出来。
 */

/**
 * 正文里一张插图的元信息。
 *
 * ⚠️ 尺寸两列**可空**：它们是浏览器在提交前顺手探测的建议值（见 `services/media.ts`），
 * 拿不到就是 null。没有尺寸时图片仍然要能渲染，只是那一刻它占不了位。
 */
export type ArticleImageMeta = {
  ageRating: AgeRating;
  thumbhash: string | null;
  width: number | null;
  height: number | null;
};

export type ArticlePresentation = {
  cover: Media | null;
  /**
   * 分类，按分类自己的排序规则排。
   *
   * 它是前台分类页的**入口** —— 没有它，`/categories/<slug>` 就是一个谁也到不了的
   * 孤岛。所以这里不是「顺便显示一下分类」，而是那个页面唯一的发现路径。
   */
  categories: Category[];
  /** 标签，按名称排序。 */
  tags: Tag[];
  /** 关联阅读，只含已发布的。 */
  related: Article[];
  /** 技术参与说明的提示文案。原创为空串。 */
  mlNotice: string;
  /** 「原创」还是「共创」，决定标题旁那个小标签。 */
  mlKind: "original" | "assisted";
  /** 有效期已过。 */
  expired: boolean;
  /** 自定义横幅，内容为空时是 null。 */
  banner: CustomBanner | null;
  /**
   * 正文里那些图片的适龄档位，按 URL 索引。
   *
   * 查不到的（外站图片、手工贴的地址）不在表里，调用方按全龄段处理 —— 我们无从知道
   * 一张外站图片该不该打码，而默认给它打码会把正常的插图也糊上。
   */
  imageMeta: Map<string, ArticleImageMeta>;
};

/** 从正文里捡出所有指向本站上传的图片地址。 */
function contentImageUrls(markdown: string): string[] {
  const urls = new Set<string>();

  // `![alt](url)` 与 `<img src="url">` 两种写法都收。不用完整的 Markdown 解析器：这里
  // 只需要「有哪些图」，把整篇正文过一遍解析器只为了拿几个字符串不划算。
  for (const match of markdown.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) {
    const url = match[1];
    if (url?.startsWith("/uploads/")) urls.add(url);
  }
  for (const match of markdown.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) {
    const url = match[1];
    if (url?.startsWith("/uploads/")) urls.add(url);
  }

  return [...urls];
}

/**
 * 组装前台需要的一切。
 *
 * 全部并发取 —— 四份数据彼此无关，串行就是白白多等三轮。
 *
 * ⚠️ 入参是**契约**（`ArticleContract`），不是 `articles` 表的整行。
 *
 * ── 封面为什么不再用 `coverMediaId` ─────────────────────────────────────
 * 之前它靠 `article.coverMediaId` 查出 `media` 整行。契约刻意不把那个外键给外面
 * ——「怎么从 id 拿到地址」是取数层的事。而 `media.url` 上有唯一索引
 * （`media_url_unique`），所以这里按契约里那个**已经解析好的地址**反查媒体行：
 * 拿到的仍是同一条记录，且不再需要那个外键。
 *
 * （封面这里要 `Media` 整行，是因为详情页的封面要用它的 `mimeType` 选 video/img
 * 分支、用它的 `ageRating` 走 `AgeMask` —— 契约里的 `{ url, isVideo }` 表达不了
 * 遮罩档位，而那是这一层该继续做下去的事。）
 */
export async function getArticlePresentation(
  article: ArticleContract,
): Promise<ArticlePresentation> {
  const urls = contentImageUrls(article.content);

  const [coverRows, relatedRows, imageRows, tags, categories] = await Promise.all([
    article.cover
      ? db.select().from(media).where(eq(media.url, article.cover.url)).limit(1)
      : Promise.resolve([]),
    relatedForArticle(article.id),
    urls.length > 0
      ? db.select().from(media).where(inArray(media.url, urls))
      : Promise.resolve([]),
    tagsForArticle(article.id),
    categoriesForArticle(article.id),
  ]);

  /*
    ⚠️ 这里传下去的**不只是档位**，还有尺寸与占位哈希。

    正文里那张图在下载完成之前，浏览器得知道它占多高 —— 知道了才不会在它到达的
    那一刻把整篇文章往下推一截（那是阅读体验里最刺眼的一种跳动）。而尺寸与哈希
    就在这一批 `media` 行里，本来就查出来了，不传下去纯属浪费。
  */
  const imageMeta = new Map<string, ArticleImageMeta>();
  for (const row of imageRows) {
    imageMeta.set(row.url, {
      ageRating: row.ageRating,
      thumbhash: row.thumbhash,
      width: row.width,
      height: row.height,
    });
  }

  /*
    有效期到了没有。

    **只是提示**，不影响可见性 —— 过期的文章照样能打开。「内容可能过时」和「不该被看到」
    是两回事，而后者已经有 `status` 在管。

    ⚠️ 契约里是 ISO 字符串（不是 `Date`），在这里解析一次。
  */
  const expired =
    article.expiresAt !== null && new Date(article.expiresAt).getTime() < Date.now();

  return {
    cover: coverRows[0] ?? null,
    categories,
    tags,
    related: relatedRows,
    mlNotice: mlDisclosureNotice(
      article.mlDisclosure,
      article.mlDisclosureCustom,
    ),
    mlKind: mlDisclosureMeta(article.mlDisclosure).kind,
    expired,
    banner:
      article.customBanner && article.customBanner.content.trim() !== ""
        ? article.customBanner
        : null,
    imageMeta,
  };
}
