import RSS from "rss";

import { list } from "@/lib/data";
import { ARTICLE_SUMMARY, ESSAY_SUMMARY } from "@/lib/data/collections";
import { getSiteConfig } from "@/lib/site-settings";

/**
 * 全站订阅源。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它必须先存在
 * ══════════════════════════════════════════════════════════════════════════
 * `settings/profile.ts` 里有一段注释记着这件事：「默认项里刻意没有 RSS。这里曾经
 * 有一条指向 `/rss.xml` 的链接，而**那个地址在这个项目里不存在**」。脚手架默认值
 * （`lib/site.ts`）里也还留着那条死链。
 *
 * 所以这一条不是「加个新功能」，是把一个**已经写在界面上、点下去什么都没有**的
 * 入口补上。
 *
 * ── 它不进 `site-routes.ts` ─────────────────────────────────────────────
 * 与 `app/uploads/[...key]/route.ts`、`app/api/link-card/route.ts` 同一条理由：
 * 那张表管的是**页面**（`check-routes.ts` 扫的是 `page.tsx`），`sitemap.ts` 管的是
 * 「哪些页面该被搜索引擎收录」。这个地址是一条 XML 响应，两者都不是。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站点地址取设置，不取 `request.url`
 * ══════════════════════════════════════════════════════════════════════════
 * `request.url` 在容器里是 `http://0.0.0.0:3000`（Next 在容器内监听那个地址），
 * 宿主根本访问不到 —— 而 feed 里每一条地址都要是**外部可访问的绝对地址**，写错了
 * 表现是「订阅源能拉下来，但点每一条都打不开」。与 `lib/identity/issuer.ts` 的
 * `resolveIssuer()` 是同一条判据（见 `co-work.md` 坑 25）。
 */

/**
 * 一次往 feed 里放多少条。
 *
 * 订阅源不是归档 —— 阅读器拿到的是「最近发生了什么」，而绝大多数读者只会看到最前面
 * 那几条。取一个够回溯的量即可，不必把全站塞进去。
 */
const FEED_ITEM_LIMIT = 30;

/*
  ⚠️ 摘要只能用 `excerpt`，**不能从正文裁**。

  两个列表契约都刻意不带正文（`ArticleSummaryContract` 与 `EssaySummaryContract`
  上都写着那条理由：列表画的是标题与元数据），而为了裁两百字去取六十篇全文，在一个
  会被阅读器反复轮询的端点上不划算。

  代价是**随笔没有摘要** —— 它没有 `excerpt` 那一列（那是文章用的字段，随笔的定位是
  「随手写下来」，多一个「再写一句摘要」与它相冲）。阅读器里那几条会只剩标题与链接。
  真要给随笔也加摘要，该做的是给它加一列，而不是在这里偷偷把正文取回来。
*/

export const dynamic = "force-dynamic";

export async function GET() {
  /*
    两类内容各取一批，再合并。

    这里**不能**用一次查询拿两类 —— 契约层的 `list()` 一次只服务一个集合。而合并
    之后必须重新排序：两个集合各自是有序的，拼起来不是。
  */
  const [config, { items: articles }, { items: essays }] = await Promise.all([
    getSiteConfig(),
    list(ARTICLE_SUMMARY, { limit: FEED_ITEM_LIMIT }),
    list(ESSAY_SUMMARY, { limit: FEED_ITEM_LIMIT }),
  ]);

  const feed = new RSS({
    title: config.title,
    description: config.description,
    site_url: config.url,
    feed_url: new URL("/rss.xml", config.url).toString(),
    language: "zh-CN",
    /*
      ⚠️ 这一条要留着。RSS 的规范日期是 RFC 822，而 `rss` 包会按它格式化 `date`；
      少了 ttl 与 generator 不影响正确性，但阅读器会用它们判断轮询频率。
    */
    ttl: 60,
    generator: config.title,
  });

  type Entry = {
    title: string;
    /** 没有摘要时是 `undefined` —— RSS 里这一项是可选的，留空比填一个空串干净。 */
    summary: string | undefined;
    url: string;
    /** ISO 字符串。**两个集合的 timestamp 都是字符串**，见 `contract.ts`。 */
    at: string;
    category: string;
  };

  const entries: Entry[] = [
    ...articles.map((article) => ({
      title: article.title,
      summary: article.excerpt?.trim() || undefined,
      url: new URL(`/posts/${article.slug}`, config.url).toString(),
      /*
        ⚠️ `publishedAt` 可空（草稿没有），但这里拿到的一定是已发布的 ——
        契约层的行级可见性把草稿挡在外面了。回退到 `updatedAt` 是防御性的：
        真出现一条没有发布时间的，用它也比让整个 feed 抛错好。
      */
      at: article.publishedAt ?? article.updatedAt,
      category: "文章",
    })),
    ...essays.map((essay) => ({
      title: essay.title,
      summary: undefined,
      url: new URL(`/essays/${essay.slug}`, config.url).toString(),
      at: essay.publishedAt ?? essay.updatedAt,
      category: "随笔",
    })),
  ];

  entries
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, FEED_ITEM_LIMIT)
    .forEach((entry) => {
      feed.item({
        title: entry.title,
        /*
          ⚠️ `@types/rss` 把 `description` 标成**必填**，所以没有摘要时给空串而不是
          省略这一项 —— 条件展开（`...(x ? {description} : {})`）在这里过不了类型，
          它推出的形状里那个字段是 `string | undefined`。

          空串在 RSS 里是合法的（规范只要求 item 至少有 title 或 description），
          阅读器会显示一条只有标题的条目。
        */
        description: entry.summary ?? "",
        url: entry.url,
        date: new Date(entry.at),
        categories: [entry.category],
      });
    });

  return new Response(feed.xml({ indent: true }), {
    headers: {
      // `charset` 必须显式写：少了它，中文在某些阅读器里会按 latin-1 解。
      "content-type": "application/rss+xml; charset=utf-8",
    },
  });
}
