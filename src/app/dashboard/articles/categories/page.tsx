import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { CategoryList } from "@/components/dashboard/category-list";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { getCategoryTree } from "@/lib/services/categories";

/**
 * 文章分类的管理页。
 *
 * 单独一个路由而不是塞进文章列表的某个抽屉里：分类是跨文章的东西，它不属于任何一篇文章，
 * 也就不该出现在某一篇的编辑界面里。放在「文章」组下是因为它服务于文章。
 */
export const metadata: Metadata = { title: "分类" };

export default async function CategoriesPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const [nodes] = await Promise.all([getCategoryTree()]);

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <header>
        <Link
          href="/dashboard/articles"
          className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
          文章
        </Link>

        <h1 className="mt-4 text-2xl font-semibold tracking-tight">分类</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          删除父分类时，其子分类将提升至顶层。
        </p>
      </header>

      <CategoryList nodes={nodes} />
    </div>
  );
}
