import type { Metadata } from "next";

import { LinkerCategoryList } from "@/components/dashboard/linker-category-list";
import {
  listCategoriesForAdmin,
  listLinksForAdmin,
} from "@/lib/linker/service";

export const metadata: Metadata = { title: "分类 · Linker" };

/**
 * Linker 的分类管理。
 *
 * ⚠️ **链接数在服务端数好一起递下去**，不让客户端组件自己去查 ——
 * 那是同一批数据的第二次往返，而这一页的链接本来就已经全取回来了。
 */
export default async function LinkerCategoriesPage() {
  const [categories, links] = await Promise.all([
    listCategoriesForAdmin(),
    listLinksForAdmin(),
  ]);

  /*
    ⚠️ 只数**所有**链接，不数「前台可见的」。这一页回答的是「删了这个分类会
    影响多少条」—— 而隐藏的、待审的同样会掉进未分类，站主该看到的是那个数。
  */
  const counts: Record<string, number> = {};

  for (const link of links) {
    if (link.categoryId === null) continue;
    counts[link.categoryId] = (counts[link.categoryId] ?? 0) + 1;
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-medium">分类</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          分类可随时增删改名，个数不限。删除一个分类时，该分类下的链接将变为「未分类」。
        </p>
      </div>

      <LinkerCategoryList
        categories={categories.map((category) => ({
          id: category.id,
          name: category.name,
          slug: category.slug,
          description: category.description,
          sortOrder: category.sortOrder,
        }))}
        counts={counts}
      />
    </div>
  );
}
