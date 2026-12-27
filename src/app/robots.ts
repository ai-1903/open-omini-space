import type { MetadataRoute } from "next";
import { connection } from "next/server";

import { crawlerDisallowPrefixes } from "@/lib/seo/indexable";
import { getSiteConfig } from "@/lib/site-settings";

/**
 * robots.txt。
 *
 * 与 `sitemap.ts` 使用同一套可索引判据：sitemap 只宣告允许收录的地址，robots 把
 * 后台、接口、身份中心、上传物与登录流程全部挡掉。两边各写一份清单迟早会走散，
 * 因此 Disallow 由 `lib/seo/indexable.ts` 派生。
 *
 * `crawlDelay` 取 10 秒：个人站点的内容量不需要爬虫高频抓取，而一个温和的值能减少
 * 无意义的请求。声明 sitemap 地址，让爬虫不用猜。
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  /*
    与 sitemap 同一条理由：站点地址可能来自设置，构建期不查库，因此按请求生成。
  */
  await connection();

  const config = await getSiteConfig();
  const base = new URL(config.url);

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: crawlerDisallowPrefixes(),
        crawlDelay: 10,
      },
    ],
    sitemap: new URL("/sitemap.xml", base).toString(),
    host: base.origin,
  };
}
