import type { Metadata } from "next";

import { LinkerApplicationQueue } from "@/components/dashboard/linker-application-queue";
import { LinkerTabs } from "@/components/dashboard/linker-tabs";
import { listPendingLinks } from "@/lib/linker/service";

export const metadata: Metadata = { title: "申请 · Linker" };

/**
 * 前台提交上来的待审队列。
 *
 * ⚠️ **只列 `pending` 的。** 已经处理过的（通过 / 拒绝 / 注销）在「链接」那一页 ——
 * 这一页回答的是「现在有什么等着我处理」，把处理过的也列出来会让那个答案变模糊。
 *
 * 📌 申请进来时 `isVisible` 是 `false`，而**通过并不会把它改成 `true`** ——
 * 可见性是另一件事。这个分工是有意的，理由写在
 * `components/dashboard/linker-application-queue.tsx` 的文件头。
 */
export default async function LinkerApplicationsPage() {
  const applications = await listPendingLinks();

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-medium">Linker</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          来自前台的友链申请。通过后还需在「链接」中将其设为显示。
        </p>
      </div>

      <LinkerTabs active="applications" />

      <LinkerApplicationQueue applications={applications} />
    </div>
  );
}
