import "server-only";

import { and, count, eq, gt, isNotNull, isNull, lte, min, not, or, sql } from "drizzle-orm";
import { cache } from "react";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { articleProtectionExists } from "@/lib/modules/commerce-core-seam";
import { db } from "@/lib/db";
import {
  articles, bookChapters, books, essays, galleryPhotos, media, moments, siteSettings,
} from "@/lib/db/schema";
import { lexicalToPlainText } from "@/lib/lexical/project";
import { publicGalleryMediaCondition } from "@/lib/services/gallery";
import { getEarliestUserCreatedAt } from "@/lib/services/users";
import { getTimeContext } from "@/lib/site-settings";
import { instantToZonedParts } from "@/lib/time";

export type SiteStatsSnapshot = {
  totalWords: number;
  totalGalleries: number;
  totalArticles: number;
  siteAgeDays: number;
  uptimeSeconds: number;
  uptimeDays: number;
};

const DAY_MS = 86_400_000;
const PAGE_SIZE = 100;

const markdown = unified().use(remarkParse).use(remarkGfm);

type MarkdownNode = {
  type: string;
  value?: string;
  children?: MarkdownNode[];
};

const blockContainers = new Set(["root", "blockquote", "list", "listItem", "table", "tableRow", "footnoteDefinition"]);

function markdownText(node: MarkdownNode): string {
  if (node.type === "text" || node.type === "inlineCode" || node.type === "code") return node.value ?? "";
  if (node.type === "break") return "\n";
  const separator = blockContainers.has(node.type) ? "\n" : "";
  return node.children?.map(markdownText).join(separator) ?? "";
}

function countBodyWords(content: string, format: "markdown" | "lexical"): number {
  const text = format === "lexical" ? lexicalToPlainText(content) : markdownText(markdown.parse(content));
  // 中日文字符逐字计数，连续的其他字母和数字按词计数。
  const separated = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, " $& ");
  return separated.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
}

function calendarDay(at: Date, zone: string): number {
  const { year, month, day } = instantToZonedParts(at, zone);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

const readSiteStats = cache(async (includeBooks: boolean): Promise<SiteStatsSnapshot> => {
  const { zone } = await getTimeContext();
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    const publishedArticles = eq(articles.status, "published");
    const publishedEssays = and(
      eq(essays.status, "published"),
      or(eq(essays.isPrivate, false), isNotNull(essays.privatePasswordHash)),
    );
    const publishedMoments = eq(moments.status, "published");

    const [[articleStats], [essayStats], [momentStats], [galleryStats], firstUserCreatedAt, [firstSetting]] =
      await Promise.all([
        tx.select({ total: count(), first: min(articles.createdAt) }).from(articles).where(publishedArticles),
        tx.select({ first: min(essays.createdAt) }).from(essays).where(publishedEssays),
        tx.select({ first: min(moments.createdAt) }).from(moments).where(publishedMoments),
        tx.select({ total: count(), first: min(galleryPhotos.createdAt) }).from(galleryPhotos)
          .innerJoin(media, eq(galleryPhotos.mediaId, media.id)).where(publicGalleryMediaCondition()),
        getEarliestUserCreatedAt(tx),
        tx.select({ first: min(siteSettings.createdAt) }).from(siteSettings),
      ]);

    const sources = [
      { table: articles, filter: and(publishedArticles, not(articleProtectionExists())) },
      { table: essays, filter: and(publishedEssays, eq(essays.isPrivate, false)) },
      { table: moments, filter: publishedMoments },
    ] as const;
    let totalWords = 0;

    for (const { table, filter } of sources) {
      let cursor: string | undefined;
      for (;;) {
        const format = "contentFormat" in table ? table.contentFormat : sql<"markdown">`'markdown'`;
        const rows: { id: string; text: string; format: "markdown" | "lexical" }[] = await tx
          .select({ id: table.id, text: table.content, format })
          .from(table)
          .where(and(filter, cursor ? gt(table.id, cursor) : undefined))
          .orderBy(table.id)
          .limit(PAGE_SIZE);
        for (const row of rows) totalWords += countBodyWords(row.text, row.format);
        if (rows.length < PAGE_SIZE) break;
        cursor = rows[rows.length - 1].id;
      }
    }

    if (includeBooks) {
      const [chapters] = await tx
        .select({ words: sql<number>`coalesce(sum(${bookChapters.wordCount}), 0)`.mapWith(Number) })
        .from(bookChapters)
        .innerJoin(books, eq(bookChapters.bookId, books.id))
        .where(and(
          eq(books.status, "published"),
          eq(bookChapters.status, "published"),
          or(isNull(bookChapters.scheduledAt), lte(bookChapters.scheduledAt, now)),
        ));
      totalWords += chapters.words;
    }

    const firstDay = Math.min(calendarDay(now, zone), ...[
      articleStats.first, essayStats.first, momentStats.first, galleryStats.first,
      firstUserCreatedAt, firstSetting.first,
    ].flatMap((first) => first ? [calendarDay(first, zone)] : []));

    return {
      totalWords,
      totalGalleries: galleryStats.total,
      totalArticles: articleStats.total,
      siteAgeDays: Math.max(1, calendarDay(now, zone) - firstDay),
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  const uptimeSeconds = Math.floor(process.uptime());
  return { ...result, uptimeSeconds, uptimeDays: Math.floor(uptimeSeconds / 86_400) };
});

export function getSiteStats(options?: { includeBooks?: boolean }): Promise<SiteStatsSnapshot> {
  return readSiteStats(options?.includeBooks === true);
}
