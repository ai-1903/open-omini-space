import type { Metadata } from "next";

import { LinkerLinksTable } from "@/components/dashboard/linker-links-table";
import { LinkerTabs } from "@/components/dashboard/linker-tabs";
import {
  listCategoriesForAdmin,
  listLinksForAdmin,
} from "@/lib/linker/service";

export const metadata: Metadata = { title: "链接 · Linker" };

/**
 * Linker 的链接列表。
 *
 * ⚠️ 读的是 `listLinksForAdmin()`，**不是契约层** —— 待审、隐藏的链接也要看得到，
 * 而契约层那两条集合带着公开可见性。与后台的随笔列表同一条分工。
 *
 * ⚠️ **分类要和链接一起取回来。** 编辑弹窗里那个下拉的选项就是它 ——
 * 在客户端组件里再查一次会多一次往返，而那是这一页最容易变成慢查询的地方
 * （与随笔列表 leftJoin 专题同一条理由）。
 */
export default async function LinkerLinksPage() {
  const [links, categories] = await Promise.all([
    listLinksForAdmin(),
    listCategoriesForAdmin(),
  ]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-medium">链接</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          新建、修改、删除、批量删除、连通检测，以及指定链接的前台可见性。
        </p>
      </div>

      <LinkerTabs active="links" />

      <LinkerLinksTable
        links={links}
        categories={categories.map((category) => ({
          id: category.id,
          name: category.name,
        }))}
      />
    </div>
  );
}
