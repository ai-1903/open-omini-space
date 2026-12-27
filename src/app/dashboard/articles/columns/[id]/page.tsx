import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { ArticleColumnEditor } from "@/components/dashboard/article-column-editor";
import { db } from "@/lib/db";
import { readingProducts } from "@/lib/db/schema";
import { getArticleColumnForEditor } from "@/lib/services/article-columns";

export const metadata: Metadata = { title: "专栏编辑" };

const uuidSchema = z.string().uuid();

export default async function DashboardArticleColumnEditPage(
  props: PageProps<"/dashboard/articles/columns/[id]">,
) {
  const { id } = await props.params;
  if (id === "new") {
    return <ArticleColumnEditor initial={null} initialOffers={[]} />;
  }

  const parsed = uuidSchema.safeParse(id);
  if (!parsed.success) notFound();

  const [column, offers] = await Promise.all([
    getArticleColumnForEditor(parsed.data),
    db
      .select({
        id: readingProducts.id,
        durationDays: readingProducts.durationDays,
        amountMinor: readingProducts.amountMinor,
        currency: readingProducts.currency,
        enabled: readingProducts.enabled,
      })
      .from(readingProducts)
      .where(eq(readingProducts.columnId, parsed.data))
      .orderBy(readingProducts.durationDays, readingProducts.amountMinor),
  ]);

  if (!column) notFound();

  return <ArticleColumnEditor initial={column} initialOffers={offers} />;
}
