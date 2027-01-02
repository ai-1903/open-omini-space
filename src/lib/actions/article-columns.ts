"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireEditor } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { readingProducts } from "@/lib/db/schema";
import { invalidateIndex } from "@/lib/search/index";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/errors";
import {
  getArticleColumnForEditor,
  listArticleColumnsForEditor,
  persistArticleColumn,
  searchArticleCandidates,
} from "@/lib/services/article-columns";
import {
  articleColumnId,
  articleColumnInput,
  articleColumnPage,
  articleColumnTitleQuery,
  type ArticleColumnEditorDetail,
  type ArticleColumnForEditor,
  type ArticleColumnInput,
  type ArticleColumnPage,
} from "@/lib/validation/article-columns";

export async function fetchArticleColumns(
  input: { with?: { page?: number } },
): Promise<ActionResult<ArticleColumnPage<ArticleColumnForEditor>>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const page = z.object({ page: articleColumnPage.default(1) }).safeParse(input?.with ?? {});
  if (!page.success) return fail("VALIDATION", "请输入有效页码。");
  return ok(await listArticleColumnsForEditor(page.data.page));
}

export async function fetchArticleColumn(
  input: { for: string },
): Promise<ActionResult<ArticleColumnEditorDetail>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const id = articleColumnId.safeParse(input?.for);
  if (!id.success) return fail("VALIDATION", "请输入有效的专栏标识。");

  const column = await getArticleColumnForEditor(id.data);
  return column ? ok(column) : fail("NOT_FOUND", "专栏不存在。");
}

export async function fetchArticleColumnWithOffers(
  input: { for: string },
): Promise<
  ActionResult<{
    column: ArticleColumnEditorDetail;
    offers: Array<{
      id: string;
      durationDays: number | null;
      amountMinor: number;
      currency: string;
      enabled: boolean;
    }>;
  }>
> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const id = articleColumnId.safeParse(input?.for);
  if (!id.success) return fail("VALIDATION", "请输入有效的专栏标识。");

  const [column, offers] = await Promise.all([
    getArticleColumnForEditor(id.data),
    db
      .select({
        id: readingProducts.id,
        durationDays: readingProducts.durationDays,
        amountMinor: readingProducts.amountMinor,
        currency: readingProducts.currency,
        enabled: readingProducts.enabled,
      })
      .from(readingProducts)
      .where(eq(readingProducts.columnId, id.data))
      .orderBy(readingProducts.durationDays, readingProducts.amountMinor),
  ]);

  if (!column) return fail("NOT_FOUND", "专栏不存在。");
  return ok({ column, offers });
}

export async function saveArticleColumn(
  input: { with: ArticleColumnInput },
): Promise<ActionResult<{ id: string; revision: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const parsed = articleColumnInput.safeParse(input?.with);
  if (!parsed.success) return validationFailure(parsed.error);

  const result = await persistArticleColumn(parsed.data);
  if (result.ok) {
    invalidateIndex();
    revalidatePath("/dashboard/articles/columns");
    revalidatePath("/columns");
    revalidatePath("/columns/[slug]", "page");
    revalidatePath("/posts/[slug]", "page");
  }
  return result;
}

export async function searchArticleColumnCandidates(
  input: { matching: string },
): Promise<ActionResult<ArticleColumnEditorDetail["articles"]>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const query = articleColumnTitleQuery.safeParse(input?.matching);
  if (!query.success) return fail("VALIDATION", "请输入有效的文章标题。");
  return ok(await searchArticleCandidates(query.data));
}
