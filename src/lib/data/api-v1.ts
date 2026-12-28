import "server-only";

import { and, asc, eq, gt, isNotNull, not, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

import { db } from "@/lib/db";
import { articles, essays, essayTopics, media, moments, pages } from "@/lib/db/schema";
import { articleProtectionExists } from "@/lib/modules/commerce-core-seam";

import { get, list } from "./index";
import {
  ARTICLE_SUMMARY, CATEGORY, ESSAY_SUMMARY, MOMENT_SUMMARY, MONUMENT_ENTRY,
  MUSIC_TRACK, PAGE_SUMMARY, ROMANCE_ENTRY_SUMMARY, TAG, TRAVEL_RECORD_SUMMARY,
} from "./collections";
import type { CollectionDescriptor, Page, Query } from "./contract";
import { project, projectAll } from "./project";

type ReadInput = { id?: string; after?: string; limit: number };

function position(column: AnyPgColumn, input: ReadInput): SQL | undefined {
  if (input.id) return eq(column, input.id);
  return input.after ? gt(column, input.after) : undefined;
}

function publicTimes(row: { publishedAt: Date | null; updatedAt: Date }) {
  return { publishedAt: row.publishedAt?.toISOString() ?? null, updatedAt: row.updatedAt.toISOString() };
}

async function articleRows(input: ReadInput) {
  const rows = await db.select({
    id: articles.id, slug: articles.slug, title: articles.title, excerpt: articles.excerpt,
    publishedAt: articles.publishedAt, isPinned: articles.isPinned, updatedAt: articles.updatedAt,
    coverUrl: media.url, coverMime: media.mimeType,
  }).from(articles).leftJoin(media, eq(media.id, articles.coverMediaId))
    .where(and(eq(articles.status, "published"), isNotNull(articles.publishedAt),
      not(articleProtectionExists()), position(articles.id, input)))
    .orderBy(asc(articles.id)).limit(input.limit);
  return rows.map(({ coverUrl, coverMime, ...row }) => ({
    ...row,
    ...publicTimes(row),
    cover: coverUrl ? { url: coverUrl, isVideo: coverMime?.startsWith("video/") ?? false } : null,
  }));
}

async function essayRows(input: ReadInput) {
  const rows = await db.select({
    id: essays.id, slug: essays.slug, title: essays.title, publishedAt: essays.publishedAt,
    mood: essays.mood, weather: essays.weather, bookmark: essays.bookmark, recipient: essays.recipient,
    sender: essays.sender, isPrivate: essays.isPrivate, updatedAt: essays.updatedAt,
    topicId: essayTopics.id, topicName: essayTopics.name, topicSlug: essayTopics.slug,
  }).from(essays).leftJoin(essayTopics, eq(essayTopics.id, essays.topicId))
    .where(and(eq(essays.status, "published"), eq(essays.isPrivate, false),
      isNotNull(essays.publishedAt), position(essays.id, input)))
    .orderBy(asc(essays.id)).limit(input.limit);
  return rows.map(({ topicId, topicName, topicSlug, ...row }) => ({
    ...row,
    ...publicTimes(row),
    topic: topicId && topicName && topicSlug ? { id: topicId, name: topicName, slug: topicSlug } : null,
  }));
}

async function momentRows(input: ReadInput) {
  const rows = await db.select({
    id: moments.id, content: moments.content, publishedAt: moments.publishedAt, viewCount: moments.viewCount,
    likeCount: moments.likeCount, updatedAt: moments.updatedAt,
  }).from(moments)
    .where(and(eq(moments.status, "published"), isNotNull(moments.publishedAt), position(moments.id, input)))
    .orderBy(asc(moments.id)).limit(input.limit);
  return rows.map((row) => ({ ...row, ...publicTimes(row) }));
}

async function pageRows(input: ReadInput) {
  const rows = await db.select({
    id: pages.id, slug: pages.slug, title: pages.title, subtitle: pages.subtitle, showTitle: pages.showTitle,
    showSubtitle: pages.showSubtitle, excerpt: pages.excerpt, template: pages.templateId, sortOrder: pages.sortOrder,
    publishedAt: pages.publishedAt, updatedAt: pages.updatedAt,
  }).from(pages)
    .where(and(eq(pages.status, "published"), eq(pages.isHomepage, false),
      isNotNull(pages.publishedAt), position(pages.id, input)))
    .orderBy(asc(pages.id)).limit(input.limit);
  return rows.map((row) => ({ ...row, ...publicTimes(row) }));
}

function projected<T extends { id: string }>(
  descriptor: CollectionDescriptor<T>,
  rows: (input: ReadInput) => Promise<Array<{ id: string }>>,
) {
  return {
    async page(query: Query): Promise<Page<T>> {
      const limit = query.limit ?? 20;
      const results = await rows({ limit: limit + 1, after: query.cursor });
      const items = projectAll(descriptor, results.slice(0, limit));
      return { items, nextCursor: results.length > limit ? items.at(-1)?.id ?? null : null };
    },
    async item(id: string) {
      const [row] = await rows({ id, limit: 1 });
      return row ? project(descriptor, row) : null;
    },
    cursor: z.uuid(),
  };
}

function publicAdapter<T extends { id: string }>(descriptor: CollectionDescriptor<T>, cursor: z.ZodType<string>) {
  return { page: (query: Query) => list(descriptor, query), item: (id: string) => get(descriptor, id), cursor };
}

function smallCollection<T extends { id: string }>(descriptor: CollectionDescriptor<T>) {
  return {
    async page(query: Query): Promise<Page<T>> {
      const { items } = await list(descriptor);
      const sorted = items.sort((left, right) => left.id.localeCompare(right.id));
      const after = query.cursor;
      const rows = after ? sorted.filter((item) => item.id.localeCompare(after) > 0) : sorted;
      const limit = query.limit ?? 20;
      const page = rows.slice(0, limit);
      return { items: page, nextCursor: rows.length > limit ? page.at(-1)?.id ?? null : null };
    },
    item: (id: string) => get(descriptor, id),
    cursor: z.uuid(),
  };
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function decode(value: string): unknown {
  try {
    const text = Buffer.from(value, "base64url");
    if (text.toString("base64url") !== value) return null;
    return JSON.parse(text.toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

const idCursor = z.string().refine((value) => z.object({ id: z.uuid() }).safeParse(decode(value)).success);
function domainCursor(version: string) {
  const cursor = z.object({ v: z.literal(version), key: z.string().regex(/^0*-?\d{1,12}$/)
    .refine((value) => Number(value) >= -2147483648 && Number(value) <= 2147483647), id: z.uuid() });
  return z.string().max(512).refine((value) => cursor.safeParse(decode(value)).success);
}
export const v1Collections = {
  articleSummary: projected(ARTICLE_SUMMARY, articleRows),
  essaySummary: projected(ESSAY_SUMMARY, essayRows),
  momentSummary: projected(MOMENT_SUMMARY, momentRows),
  pageSummary: projected(PAGE_SUMMARY, pageRows),
  category: publicAdapter(CATEGORY, idCursor),
  tag: publicAdapter(TAG, idCursor),
  monumentEntry: smallCollection(MONUMENT_ENTRY),
  travelRecordSummary: publicAdapter(TRAVEL_RECORD_SUMMARY, domainCursor("t1")),
  romanceEntrySummary: publicAdapter(ROMANCE_ENTRY_SUMMARY, domainCursor("r1")),
  musicTrack: smallCollection(MUSIC_TRACK),
};

export function packV1Cursor(collection: string, cursor: string | null): string | null {
  return cursor === null ? null : encode({ collection, cursor });
}

export function v1Cursor(input: string, collection: keyof typeof v1Collections) {
  const parsed = z.strictObject({
    collection: z.literal(collection),
    cursor: v1Collections[collection].cursor,
  }).safeParse(decode(input));
  return parsed.success ? parsed.data.cursor : null;
}
