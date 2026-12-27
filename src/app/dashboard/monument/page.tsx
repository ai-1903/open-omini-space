import type { Metadata } from "next";

import { MonumentManager } from "@/components/dashboard/monument-manager";
import { listMonumentEntries } from "@/lib/services/monument";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "The Monument" };

/** 纪念日管理。当天命中的条目会出现在前台，0 级条目触发整页效果。 */
export default async function MonumentPage() {
  const [entries, time] = await Promise.all([
    listMonumentEntries(),
    getTimeContext(),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">The Monument</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          纪念日与 0 级纪念日。前台按站点时区判断当天是否命中。
        </p>
      </div>

      <MonumentManager
        initialEntries={entries.map((entry) => ({
          ...entry,
          updatedLabel: formatDateTime(entry.updatedAt, time),
        }))}
      />
    </div>
  );
}
