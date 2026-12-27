import "server-only";

import { list } from "@/lib/data";
import {
  ARTICLE_SUMMARY,
  ESSAY_SUMMARY,
  ESSAY_TOPIC,
  MOMENT_SUMMARY,
  TRAVEL_RECORD_SUMMARY,
} from "@/lib/data/collections";
import {
  INDEXABLE_EXCLUDED_PREFIXES,
  indexableStaticPaths,
  isIndexablePath,
} from "@/lib/seo/indexable";
import { listCategories } from "@/lib/services/categories";
import { listIndexableBookPaths } from "@/lib/modules/reading-core-seam";
import { listPublishedPageRoutes } from "@/lib/services/pages";
import {
  DEFAULT_PUBLIC_PATHS as DEFAULT_PUBLIC_APP_ROOTS,
  getAppPublicPaths,
} from "@/lib/services/public-paths";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { getSiteConfig } from "@/lib/site-settings";
import { PATH_SLOTS } from "@/lib/site-paths";
import { dynamicRoutes } from "@/lib/site-routes";

/*
  判据只有一份：`lib/seo/indexable.ts`。此处再导出，调用方与探针可以继续从服务层取。
*/
export { INDEXABLE_EXCLUDED_PREFIXES, isIndexablePath };

/**
 * 可被搜索引擎收录的公开地址清单。
 *
 * 主动推流与 sitemap 共用此处来源：固定页来自路由表的 `public` 档，需要查库的地址
 * 来自 `dynamic` 档（文章、分类、瞬息、随笔、专题、独立页面、旅闻）。写在服务层而
 * 不是某个路由里，是为了让推流提交的地址与 sitemap 宣告的地址不会分叉。
 *
 * `src/app/sitemap.ts` 目前也按同一套来源取数；改取数分支时两边都要看一眼，
 * 否则会出现一方提交了另一方未宣告的地址。
 */

/** 单次最多返回多少条动态内容，防止一次任务无限扩张。 */
const INDEXABLE_LIMIT = 1000;

/** 执行一次查询，失败时给空数组：一份不完整的清单好过一次任务失败。 */
async function safe<T>(query: () => Promise<T[]>): Promise<T[]> {
  try {
    return await query();
  } catch (error) {
    console.error("[indexable-urls] 查询失败，本次跳过该来源:", error);
    return [];
  }
}

/** 一条可索引地址：路径与内容最后修改时间（固定页无确切时间，给 null）。 */
export type IndexableEntry = {
  path: string;
  lastModified: Date | null;
};

/**
 * 列出可索引地址与各内容的最后修改时间（不带域名）。
 *
 * 该入口由推流与 sitemap 共用：一次把所有集合查完，避免两边各查一遍。
 * 站内收录关闭时返回空数组。
 */
export async function listIndexableEntries(): Promise<IndexableEntry[]> {
  const config = await getSiteConfig();

  if (!config.indexable) return [];

  const dynamic = new Set<string>(dynamicRoutes());
  const publicPaths = await getAppPublicPaths();

  const [articles, categories, moments, essays, essayTopics, pageRoutes, travels, reading] =
    await Promise.all([
      dynamic.has("/posts/[slug]")
        ? safe(() =>
            list(ARTICLE_SUMMARY, { limit: INDEXABLE_LIMIT }).then((page) =>
              page.items.map((item) => ({
                path: `/posts/${item.slug}`,
                lastModified: new Date(item.updatedAt),
              })),
            ),
          )
        : [],
      dynamic.has("/categories/[slug]")
        ? safe(() =>
            listCategories().then((rows) =>
              rows.map((category) => ({
                path: `/categories/${category.slug}`,
                lastModified: category.updatedAt,
              })),
            ),
          )
        : [],
      dynamic.has("/trice/[id]")
        ? safe(() =>
            list(MOMENT_SUMMARY, { limit: INDEXABLE_LIMIT }).then((page) =>
              page.items.map((item) => ({
                path: `/trice/${item.id}`,
                lastModified: new Date(item.updatedAt),
              })),
            ),
          )
        : [],
      dynamic.has("/essays/[slug]")
        ? safe(() =>
            list(ESSAY_SUMMARY, { limit: INDEXABLE_LIMIT }).then((page) =>
              page.items.map((item) => ({
                path: `/essays/${item.slug}`,
                lastModified: new Date(item.updatedAt),
              })),
            ),
          )
        : [],
      dynamic.has("/essays/topic/[slug]")
        ? safe(() =>
            list(ESSAY_TOPIC, { limit: INDEXABLE_LIMIT }).then((page) =>
              page.items.map((item) => ({
                path: `/essays/topic/${item.slug}`,
                lastModified: new Date(item.updatedAt),
              })),
            ),
          )
        : [],
      safe(listPublishedPageRoutes).then((routes) =>
        routes.map((page) => ({
          path: `/${page.slug}`,
          lastModified: page.updatedAt,
        })),
      ),
      dynamic.has("/travel/[id]")
        ? safe(() =>
            list(TRAVEL_RECORD_SUMMARY, { limit: INDEXABLE_LIMIT }).then(
              (page) =>
                page.items.map((item) => ({
                  path: `${publicPaths.travel}/${item.id}`,
                  lastModified: new Date(item.updatedAt),
                })),
            ),
          )
        : [],
      safe(() => listIndexableBookPaths(INDEXABLE_LIMIT)),
    ]);

  /*
    自定义路径槽位（一言首页、Linker 的首页与应用页）也由 `/[...path]` 承接，属于
    公开可收录页面。取已发布设置里的当前值：访客看到的是该快照。
  */
  const slotPaths = await Promise.all(
    PATH_SLOTS.map(async (slot) => {
      const stored = await getCommittedSettingValue<string>(
        slot.settingKey,
        slot.defaultPath,
      );
      const trimmed = stored.trim();

      return trimmed === "" ? slot.defaultPath : trimmed;
    }),
  );

  const slotEntries: IndexableEntry[] = slotPaths.map((path) => ({
    path,
    lastModified: null,
  }));

  const configuredRoots = new Set<string>([
    publicPaths.travel,
    publicPaths.romance,
    ...Object.values(DEFAULT_PUBLIC_APP_ROOTS),
  ]);

  const staticPaths: IndexableEntry[] = [
    ...indexableStaticPaths()
      .filter((path) => !configuredRoots.has(path))
      .map((path) => ({ path, lastModified: null })),
    ...Object.values(publicPaths).map((path) => ({
      path,
      lastModified: null,
    })),
  ];

  const seen = new Set<string>();
  const entries: IndexableEntry[] = [];

  for (const entry of [
    ...staticPaths,
    ...articles,
    ...categories,
    ...moments,
    ...essays,
    ...essayTopics,
    ...pageRoutes,
    ...travels,
    ...reading,
    ...slotEntries,
  ]) {
    if (!isIndexablePath(entry.path) || seen.has(entry.path)) continue;

    seen.add(entry.path);
    entries.push(entry);
  }

  return entries;
}

/** 列出可索引的站内路径（不带域名）。 */
export async function listIndexablePaths(): Promise<string[]> {
  return (await listIndexableEntries()).map((entry) => entry.path);
}

/**
 * 可索引地址的绝对形式（带站点域名）。
 *
 * 主动推流需要绝对地址；`base` 不传时用当前站点地址。
 */
export async function collectIndexableUrls(
  base?: string | URL,
): Promise<string[]> {
  const config = await getSiteConfig();
  const origin =
    base === undefined ? new URL(config.url) : new URL(base.toString());

  return (await listIndexablePaths()).map((path) =>
    new URL(path, origin).toString(),
  );
}
