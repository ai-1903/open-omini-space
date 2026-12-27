/**
 * 可索引地址的判据与清单构造。纯函数，不读库、不碰 React。
 *
 * 主动推流（Bing/IndexNow 一类）与 `sitemap.ts` 必须对「哪些地址可以提交」给出同一个
 * 答案：一边说可以收、另一边漏掉或反过来，都会让搜索引擎收到互相矛盾的信息。所以
 * 判据只写在此处，服务端清单（`services/indexable-urls.ts`）与 sitemap 都从此处取。
 *
 * 此处只回答两类问题：
 *   1. 路由模式层面：路由表里的 `public` / `dynamic` 档是否允许收录；
 *   2. 具体路径层面：给定一条站内路径，是否允许收录。
 *
 * 哪些具体地址真实存在，属于取数层的事，不在本模块。
 */

import { SITE_ROUTES, dynamicRoutes, publicRoutes, type SiteRoute } from "@/lib/site-routes";

/**
 * 不进入可索引集合的路径前缀。
 *
 * 后台、接口、身份中心、上传物与登录相关页面都不该被搜索引擎收录。即使某条路由在
 * 路由表里被归为 `public`（例如登录页与找回密码页），此处也必须挡掉 —— 登录与找回密码属于流程
 * 页面，不是内容。
 */
export const INDEXABLE_EXCLUDED_PREFIXES = [
  "/dashboard",
  "/api",
  "/login",
  "/oobe",
  "/setup",
  "/identity",
  "/uploads",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
] as const;

/** 只有爬虫需要知道、但不是页面的路径前缀。 */
const CRAWLER_ONLY_PREFIXES = ["/_next", "/ice-img"] as const;

/** 一条路径是否落在排除前缀之下。 */
function matchesExcludedPrefix(path: string): boolean {
  return INDEXABLE_EXCLUDED_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

/**
 * 一条具体站内路径是否允许被搜索引擎收录。
 *
 * 动态路由模式（含 `[`）本身不是可提交地址，返回 `false`；调用方应先取具体地址。
 */
export function isIndexablePath(path: string): boolean {
  const trimmed = path.trim();

  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false;

  const withoutQuery = trimmed.split(/[?#]/)[0] ?? "/";

  if (withoutQuery === "" || withoutQuery.includes("[")) return false;

  return !matchesExcludedPrefix(withoutQuery);
}

/** 一条路由模式（可含 `[`）是否属于可收录范围。 */
export function isIndexableRoutePattern(pattern: string): boolean {
  const visibility = SITE_ROUTES[pattern as SiteRoute];

  if (visibility === undefined || visibility === "private") return false;

  return !matchesExcludedPrefix(pattern);
}

/** 固定公开页面（无需查库即可知道的地址）。 */
export function indexableStaticPaths(): string[] {
  return publicRoutes().filter((route) => isIndexableRoutePattern(route));
}

/** 需要查库才知道地址的动态路由模式。 */
export function indexableDynamicPatterns(): string[] {
  return dynamicRoutes().filter((route) => isIndexableRoutePattern(route));
}

/**
 * robots.txt 的 Disallow 清单。
 *
 * 由三部分并起来：路由表里的私密页面、可索引排除前缀、只属于爬虫的静态前缀。
 * 输出去重并排序，保证同一份输入得到稳定的 robots.txt。
 */
export function crawlerDisallowPrefixes(): string[] {
  const fromPrivateRoutes = (Object.keys(SITE_ROUTES) as SiteRoute[])
    .filter((route) => SITE_ROUTES[route] === "private")
    .map((route) => {
      const first = route.split("/")[1] ?? "";
      return first === "" || first.includes("[") ? "" : `/${first}`;
    })
    .filter((prefix) => prefix !== "");

  return [
    ...new Set<string>([
      ...fromPrivateRoutes,
      ...INDEXABLE_EXCLUDED_PREFIXES,
      ...CRAWLER_ONLY_PREFIXES,
    ]),
  ].sort();
}

/** 私密或流程页面使用的 robots 指令：不索引，也不跟随链接。 */
export function noindexRobots(): { index: false; follow: false } {
  return { index: false, follow: false };
}

/** 相对路径转绝对地址。`base` 必须是可被 `new URL` 解析的站点地址。 */
export function buildAbsoluteUrls(
  base: string | URL,
  paths: readonly string[],
): string[] {
  const origin = new URL(base.toString());

  return paths.map((path) => new URL(path, origin).toString());
}
