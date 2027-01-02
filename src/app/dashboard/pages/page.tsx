import { PlusIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { PagesManager } from "@/components/dashboard/pages-manager";
import { Button } from "@/components/ui/button";
import { listPageTemplateOptions, listPages } from "@/lib/services/pages";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "页面" };

/**
 * 控制台的页面列表。
 *
 * 首屏由服务端读取，筛选、搜索与分页交给客户端组件经已登记的 `fetchPages` 完成。
 * 页面公开地址是根下的整条路径，可含 `/` 形成父子路径，因此列表里直接显示完整地址。
 * 模板名称与可用性一并取出，列表与编辑器共用同一份模板清单。
 */
export default async function PagesPage() {
  const [initial, time, templates] = await Promise.all([
    listPages({ limit: 20 }),
    getTimeContext(),
    listPageTemplateOptions(),
  ]);

  const labels: Record<string, string> = {};

  for (const item of initial.items) {
    labels[item.id] = formatDateTime(item.updatedAt, time);
    if (item.publishedAt) {
      labels[`${item.id}-published`] = formatDateTime(item.publishedAt, time);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">页面</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            独立页面。公开地址为根路径，可含 / 形成父子路径。
          </p>
        </div>

        <Button
          nativeButton={false}
          render={
            <Link href="/dashboard/pages/new">
              <PlusIcon data-icon="inline-start" />
              新建页面
            </Link>
          }
        />
      </div>

      <PagesManager
        initialItems={initial.items}
        initialCursor={initial.nextCursor}
        initialLabels={labels}
        templates={templates.map((template) => ({
          id: template.id,
          label: template.label,
          available: template.available,
        }))}
      />
    </div>
  );
}
