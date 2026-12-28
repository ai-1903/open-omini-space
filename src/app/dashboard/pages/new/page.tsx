import type { Metadata } from "next";

import { runtimeAppDomains } from "@/lib/apps/runtime-store";
import { PageEditor } from "@/components/dashboard/page-editor";
import { listPageTemplateOptions } from "@/lib/services/pages";

export const metadata: Metadata = { title: "新建页面" };

/** 新建页面。正文格式在此选择一次，保存后不再转换。 */
export default async function NewPage() {
  const [templates, templateDomains] = await Promise.all([listPageTemplateOptions(), runtimeAppDomains()]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">新建页面</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          保存后可在列表里发布或继续编辑。
        </p>
      </div>

      <PageEditor page={null} templates={templates} templateDomains={templateDomains} />
    </div>
  );
}
