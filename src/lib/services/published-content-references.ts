import "server-only";

import { and, eq, isNotNull, not, sql } from "drizzle-orm";

import { articleProtectionExists } from "@/lib/modules/commerce-core-seam";
import { db } from "@/lib/db";
import { articles, essays, moments } from "@/lib/db/schema";
// 正文按字面子串匹配，URL 中的百分号和下划线不作为通配符。
export async function isReferencedByPublishedContent(url: string): Promise<boolean> {
  const [inArticles, inEssays, inMoments] = await Promise.all([
    db
      .select({ one: sql<number>`1` })
      .from(articles)
      .where(
        and(
          eq(articles.status, "published"),
          isNotNull(articles.publishedAt),
          not(articleProtectionExists()),
          sql`strpos(${articles.content}, ${url}) > 0`,
        ),
      )
      .limit(1),

    db
      .select({ one: sql<number>`1` })
      .from(essays)
      .where(
        and(
          eq(essays.status, "published"),
          isNotNull(essays.publishedAt),
          sql`strpos(${essays.content}, ${url}) > 0`,
        ),
      )
      .limit(1),

    db
      .select({ one: sql<number>`1` })
      .from(moments)
      .where(
        and(
          eq(moments.status, "published"),
          isNotNull(moments.publishedAt),
          sql`strpos(${moments.content}, ${url}) > 0`,
        ),
      )
      .limit(1),
  ]);

  return inArticles.length > 0 || inEssays.length > 0 || inMoments.length > 0;
}
