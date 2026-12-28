import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { runtimeAppDomains } from "@/lib/apps/runtime-store";
import { PageEditor } from "@/components/dashboard/page-editor";
import {
  getPageForAdmin,
  listPageTemplateOptions,
} from "@/lib/services/pages";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata(
  props: PageProps<"/dashboard/pages/[id]">,
): Promise<Metadata> {
  const { id } = await props.params;
  if (!UUID_PATTERN.test(id)) return { title: "未找到页面" };

  const page = await getPageForAdmin({ by: { id } });

  return { title: page ? `编辑 ${page.title}` : "未找到页面" };
}

/** 页面编辑器。权限由 `/dashboard` 布局与写动作各自检查。 */
export default async function EditPage(
  props: PageProps<"/dashboard/pages/[id]">,
) {
  const { id } = await props.params;
  if (!UUID_PATTERN.test(id)) notFound();

  const page = await getPageForAdmin({ by: { id } });

  if (!page) notFound();

  const [templates, templateDomains] = await Promise.all([listPageTemplateOptions(), runtimeAppDomains()]);

  return (
    <PageEditor
      templates={templates}
      templateDomains={templateDomains}
      page={{
        id: page.id,
        title: page.title,
        subtitle: page.subtitle ?? "",
        showTitle: page.showTitle,
        showSubtitle: page.showSubtitle,
        showToc: page.showToc,
        immersiveNav: page.immersiveNav,
        isHomepage: page.isHomepage || Boolean(page.isProtectedHomepage),
        slug: page.slug,
        status: page.status,
        content: page.content,
        contentFormat: page.contentFormat === "lexical" ? "lexical" : "markdown",
        excerpt: page.excerpt ?? "",
        templateId: page.templateId,
        formData: page.formData,
        seoTitle: page.meta.seoTitle ?? "",
        seoDescription: page.meta.seoDescription ?? "",
        sortOrder: page.sortOrder,
      }}
    />
  );
}
