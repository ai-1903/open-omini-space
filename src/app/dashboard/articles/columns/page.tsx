import type { Metadata } from "next";

import { ArticleColumnsManager } from "@/components/dashboard/article-columns-manager";
import { listArticleColumnsForEditor } from "@/lib/services/article-columns";

export const metadata: Metadata = { title: "专栏管理" };

export default async function DashboardArticleColumnsPage(
  props: PageProps<"/dashboard/articles/columns">,
) {
  const search = await props.searchParams;
  const rawPage = Number(search.page);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const data = await listArticleColumnsForEditor(page);

  return (
    <ArticleColumnsManager
      items={data.items}
      page={page}
      hasMore={data.hasMore}
    />
  );
}
