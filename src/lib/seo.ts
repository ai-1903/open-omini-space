import { excerptFrom } from "./excerpt";
import { BASE_MAX } from "./seo-consts";

/**
 * 页面的 SEO 标题与描述怎么定。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要有这一处
 * ══════════════════════════════════════════════════════════════════════════
 * 文章页与随笔页各写一遍的话，两条规则必然漂移 —— 而漂移的表现是「同一篇文章，
 * 搜索结果里的标题带了站点名，而随笔没带」，看起来像是作者填错了。
 *
 * 这里把「谁的优先、退到哪一步为止」讲清楚，两个页面都调它。
 */

/** 标题与站点名之间的分隔。 */
export const SEO_TITLE_SEPARATOR = " - ";

/**
 * 组装页面标题。
 *
 * ── 优先顺序 ────────────────────────────────────────────────────────────
 *   1. 作者手填的 SEO 标题 —— 用它，**一个字都不改**
 *   2. 没有的话 —— 「标题 + 分隔符 + 站点名」
 *
 * ⚠️ 作者填的那一份**不再拼站点名**。
 *
 * 因为它本来就是**完整的页面标题**（表单里的「获取」按钮填出来的也正是
 * 「标题 - 站点」这个形状）。再拼一次会得到「标题 - 站点 - 站点」，而那个在
 * 搜索结果里看着像是站点名写重了。
 *
 * 📌 调用方必须用 `title: { absolute }` 把这个值交给 Next。
 *
 * 因为根布局有一条 `template: "%s · 站点名"`，它会**无条件**套在所有子页面的
 * 标题上。不用 `absolute` 的话，上面两条路都会再多出一个站点名后缀。
 */
export function seoTitleOf({
  seoTitle,
  title,
  siteTitle,
}: {
  seoTitle: string | null;
  title: string;
  siteTitle: string;
}): string {
  const authored = seoTitle?.trim();

  if (authored !== undefined && authored !== "") return authored;

  return `${title}${SEO_TITLE_SEPARATOR}${siteTitle}`;
}

/**
 * 组装页面描述。
 *
 * ── 优先顺序 ────────────────────────────────────────────────────────────
 *   1. 作者手填的 SEO 描述
 *   2. 摘要（文章有 `excerpt`；随笔现在也有）
 *   3. 正文首段现裁
 *
 * ⚠️ 第三步是**兜底而不是默认**。它裁出来的那句是正文的开头，常常是一个不完整
 * 的句子（「今天本来想写点别的，结果」）—— 能看，但不如作者自己写一句。
 *
 * 三步都会把结果裁到 `BASE_MAX`，因为搜索结果的描述有长度上限，超出的部分在那
 * 里被截断的位置不由我们决定。自己截至少截得干净。
 */
export function seoDescriptionOf({
  seoDescription,
  excerpt,
  plainText,
  fallbackText,
}: {
  seoDescription: string | null;
  excerpt: string | null;
  plainText: string;
  /** 私密内容不参与时的替代文字（例如随笔锁着的时候）。 */
  fallbackText?: string | null;
}): string | undefined {
  const authored = seoDescription?.trim();

  if (authored !== undefined && authored !== "") return authored;

  return excerptFromText(excerpt, plainText, fallbackText);
}

/** 描述兜底那一半单独拿出来，好让调用方按自己的可空语义调。 */
function excerptFromText(
  excerpt: string | null,
  plainText: string,
  fallbackText?: string | null,
): string | undefined {
  const own = excerpt?.trim();

  if (own !== undefined && own !== "") return own;

  if (fallbackText !== undefined && fallbackText !== null) {
    return excerptFrom(fallbackText, BASE_MAX);
  }

  return excerptFrom(plainText, BASE_MAX);
}
