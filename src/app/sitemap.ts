import type { MetadataRoute } from "next";
import { connection } from "next/server";

import { isIndexablePath, indexableStaticPaths } from "@/lib/seo/indexable";
import { listIndexableEntries } from "@/lib/services/indexable-urls";
import { getSiteConfig } from "@/lib/site-settings";

/**
 * 站点地图。
 *
 * 地址只有一个来源：`services/indexable-urls.ts` 的 `listIndexableEntries()`。主动推流
 * （Bing 一类）也从同一份清单取地址 —— 两边各自拼一份的话，迟早会出现「提交了但
 * sitemap 未宣告」或反过来；两种不一致都不会当场报错。
 *
 * 本文件只做两件事：把路径变成绝对地址、按路径形态给出 changeFrequency 与 priority。
 * 哪些集合该进 sitemap、排除哪些前缀，全部由清单与纯判据决定，不在此处重复。
 *
 * 使用 `connection()` 改为按请求生成：内容来自数据库，构建期生成会把部署时点的
 * 内容固化成不再更新的表；同时构建期不查库，保证无数据库时 `pnpm build`
 * 仍然成功。
 *
 * 清单在数据库异常时由服务层降级为空数组（只记录错误），因此此处不再兜一层：
 * 一份不完整的 sitemap 好过 500。
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();

  const config = await getSiteConfig();
  const entries = await listIndexableEntries();
  const base = new URL(config.url);

  return entries
    .filter((entry) => isIndexablePath(entry.path))
    .map(({ path, lastModified }) => ({
      url: new URL(path, base).toString(),
      /*
        固定页无准确的最后改动时间，不填比填一个编出来的时间好。
      */
      ...(lastModified === null ? {} : { lastModified }),
      changeFrequency: sitemapChangeFrequency(path),
      priority: sitemapPriority(path),
    }));
}

/** 固定公开页（不需要查库就知道的地址）。 */
const STATIC_PATHS = new Set(indexableStaticPaths());

/**
 * 更新频率提示。
 *
 * 固定页随设置变化，给 daily；内容详情给 weekly。该字段不决定收录与否，只是给
 * 爬虫一个相对提示。
 */
function sitemapChangeFrequency(path: string): "daily" | "weekly" {
  return STATIC_PATHS.has(path) ? "daily" : "weekly";
}

/**
 * 优先级提示。
 *
 * 纯映射，与地址来源无关：只按路径形态分类，因此新增一类内容只需在此处补一条，
 * 地址本身由清单负责。
 */
function sitemapPriority(path: string): number {
  if (path === "/") return 1;
  if (STATIC_PATHS.has(path)) return 0.8;
  if (path.startsWith("/posts/")) return 0.7;
  if (path.startsWith("/essays/topic/")) return 0.5;
  if (path.startsWith("/essays/")) return 0.7;
  if (path.startsWith("/categories/")) return 0.5;
  if (path.startsWith("/trice/")) return 0.5;
  if (path.startsWith("/travel/")) return 0.5;
  return 0.6;
}
