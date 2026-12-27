import "server-only";

import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { articleColumnEntries, articleColumns, articles } from "@/lib/db/schema";
import { fail, ok, violatedConstraint, type ActionResult } from "@/lib/errors";
import type {
  ArticleColumnEditorDetail,
  ArticleColumnForEditor,
  ArticleColumnInput,
  ArticleColumnPage,
  PublicArticleColumn,
} from "@/lib/validation/article-columns";

const PAGE_SIZE = 20;
const publishedColumn = eq(articleColumns.status, "published");
const publishedArticle = and(eq(articles.status, "published"), isNotNull(articles.publishedAt));
const columnFields = {
  id: articleColumns.id,
  slug: articleColumns.slug,
  title: articleColumns.title,
  description: articleColumns.description,
  coverUrl: articleColumns.coverUrl,
};
const editorFields = {
  ...columnFields,
  status: articleColumns.status,
  revision: articleColumns.revision,
};
const articleFields = {
  id: articles.id,
  slug: articles.slug,
  title: articles.title,
};

function pageResult<T>(items: T[]): ArticleColumnPage<T> {
  return { items: items.slice(0, PAGE_SIZE), hasMore: items.length > PAGE_SIZE };
}

export async function listPublishedArticleColumns(page = 1) {
  return pageResult(await db.select(columnFields).from(articleColumns)
    .where(publishedColumn).orderBy(asc(articleColumns.slug))
    .limit(PAGE_SIZE + 1).offset((page - 1) * PAGE_SIZE));
}

export async function getPublishedArticleColumn(slug: string, page = 1) {
  return db.transaction(async (tx) => {
    const [column] = await tx.select(columnFields).from(articleColumns)
      .where(and(eq(articleColumns.slug, slug), publishedColumn));
    if (!column) return null;

    const rows = await tx.select({
      ...articleFields,
      excerpt: articles.excerpt,
      publishedAt: articles.publishedAt,
    }).from(articleColumnEntries)
      .innerJoin(articles, eq(articles.id, articleColumnEntries.articleId))
      .where(and(eq(articleColumnEntries.columnId, column.id), publishedArticle))
      .orderBy(asc(articleColumnEntries.position))
      .limit(PAGE_SIZE + 1).offset((page - 1) * PAGE_SIZE);

    const result = pageResult(rows);
    return {
      column,
      articles: result.items.map((row) => ({
        ...row,
        publishedAt: row.publishedAt?.toISOString() ?? null,
      })),
      hasMore: result.hasMore,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function listPublishedColumnsForArticle(articleId: string): Promise<PublicArticleColumn[]> {
  return db.select(columnFields).from(articleColumnEntries)
    .innerJoin(articleColumns, eq(articleColumns.id, articleColumnEntries.columnId))
    .innerJoin(articles, eq(articles.id, articleColumnEntries.articleId))
    .where(and(eq(articleColumnEntries.articleId, articleId), publishedColumn, publishedArticle))
    .orderBy(asc(articleColumns.slug));
}

export async function listArticleColumnsForEditor(page: number): Promise<ArticleColumnPage<ArticleColumnForEditor>> {
  return pageResult(await db.select(editorFields).from(articleColumns)
    .orderBy(asc(articleColumns.slug)).limit(PAGE_SIZE + 1).offset((page - 1) * PAGE_SIZE));
}

export async function getArticleColumnForEditor(id: string): Promise<ArticleColumnEditorDetail | null> {
  return db.transaction(async (tx) => {
    const [column] = await tx.select(editorFields).from(articleColumns).where(eq(articleColumns.id, id));
    if (!column) return null;

    const entries = await tx.select({ ...articleFields, status: articles.status })
      .from(articleColumnEntries)
      .innerJoin(articles, eq(articles.id, articleColumnEntries.articleId))
      .where(eq(articleColumnEntries.columnId, id))
      .orderBy(asc(articleColumnEntries.position));
    return { ...column, articles: entries };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function searchArticleCandidates(query: string): Promise<ArticleColumnEditorDetail["articles"]> {
  const prefix = `%${query.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
  return db.select({ ...articleFields, status: articles.status }).from(articles)
    .where(sql`${articles.title} ilike ${prefix}`)
    .orderBy(desc(articles.updatedAt), asc(articles.id))
    .limit(PAGE_SIZE);
}

export async function persistArticleColumn(input: ArticleColumnInput): Promise<ActionResult<{
  id: string;
  revision: number;
}>> {
  const { articleIds, title, slug, description, coverUrl, status } = input;
  const values = { title, slug, description, coverUrl, status };
  const resultFields = { id: articleColumns.id, revision: articleColumns.revision };

  try {
    return await db.transaction(async (tx) => {
      if (articleIds.length > 0) {
        const found = await tx.select({ id: articles.id }).from(articles)
          .where(inArray(articles.id, articleIds)).for("key share");
        if (found.length !== articleIds.length) {
          return fail("VALIDATION", "部分文章已不存在。");
        }
      }

      const [saved] = "id" in input
        ? await tx.update(articleColumns)
          .set({ ...values, revision: sql`${articleColumns.revision} + 1` })
          .where(and(eq(articleColumns.id, input.id), eq(articleColumns.revision, input.revision)))
          .returning(resultFields)
        : await tx.insert(articleColumns).values(values).returning(resultFields);

      if (!saved) {
        if (!("id" in input)) throw new Error("Article column insert returned no row");
        const [existing] = await tx.select({ id: articleColumns.id })
          .from(articleColumns).where(eq(articleColumns.id, input.id));
        return existing
          ? fail("VALIDATION", "专栏已更新，请重新读取。")
          : fail("NOT_FOUND", "专栏不存在。");
      }

      if ("id" in input) {
        await tx.delete(articleColumnEntries).where(eq(articleColumnEntries.columnId, saved.id));
      }
      if (articleIds.length > 0) {
        await tx.insert(articleColumnEntries).values(
          articleIds.map((articleId, position) => ({ columnId: saved.id, articleId, position })),
        );
      }
      return ok(saved);
    });
  } catch (error) {
    if (violatedConstraint(error) === "article_columns_slug_unique") {
      return fail("DUPLICATE_SLUG", "专栏地址已被使用。");
    }
    throw error;
  }
}
