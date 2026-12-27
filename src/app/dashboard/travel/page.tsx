import type { Metadata } from "next";

import { TravelManager } from "@/components/dashboard/travel-manager";
import {
  listTravelBindingOptions,
  listTravelRecords,
} from "@/lib/services/travel";
import { getTimeContext } from "@/lib/site-settings";
import { resolveAppPublicPath } from "@/lib/services/public-paths";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "旅闻纪行" };

/** 旅迹管理。公开地址按 id，未发布旅迹的见证不出现在前台。 */
export default async function TravelPage() {
  const [initial, binding, time, publicPath] = await Promise.all([
    listTravelRecords({ limit: 50 }),
    listTravelBindingOptions(),
    getTimeContext(),
    resolveAppPublicPath("travel"),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">旅闻纪行</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          旅迹与见证。前台公开地址为 {publicPath}/&lt;id&gt;。
        </p>
      </div>

      <TravelManager
        time={time}
        categories={binding.categories}
        topics={binding.essayTopics}
        initialItems={initial.items.map((record) => ({
          ...record,
          updatedLabel: formatDateTime(record.updatedAt, time),
        }))}
      />
    </div>
  );
}
