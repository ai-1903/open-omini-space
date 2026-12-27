import type { Metadata } from "next";

import { RomanceManager } from "@/components/dashboard/romance-manager";
import { fetchRomanceEntries, fetchRomanceStats } from "@/lib/actions/romance";
import { APP_NAMES } from "@/lib/apps";
import { listSettings } from "@/lib/services/settings";

export const metadata: Metadata = { title: `收录 · ${APP_NAMES.romance}` };

/** 首屏条数。翻页与重排经动作层，游标与排序口径与服务层一致。 */
const PAGE_SIZE = 50;

/**
 * 浪漫绮绘的收录管理。
 *
 * 首屏由后台动作取一页（含草稿），后续搜索、翻页与写入同样走已登记的动作。类型
 * 计数取全库统计（`fetchRomanceStats`），与列表分页解耦；统计失败时传 null，
 * 管理器的计数处显示占位而不是 0。启用开关的当前值随首屏一并交给管理器，关闭时
 * 页面给出说明，但记录仍可维护。
 */
export default async function RomanceCollectionPage() {
  const [result, statsResult, settings] = await Promise.all([
    fetchRomanceEntries({ in: "dashboard", limit: PAGE_SIZE }),
    fetchRomanceStats({ in: "dashboard" }),
    listSettings(),
  ]);

  const enabled =
    settings.find((setting) => setting.key === "apps.romance.enabled")?.value ===
    true;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">收录</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          浪漫绮绘的收录记录。未发布的记录不出现在前台书架。
        </p>
      </div>

      {result.ok ? (
        <RomanceManager
          initialItems={result.data.items}
          initialCursor={result.data.nextCursor}
          initialStats={statsResult.ok ? statsResult.data : null}
          enabled={enabled}
        />
      ) : (
        <p className="text-sm text-destructive" role="alert">
          读取失败：{result.message}
        </p>
      )}
    </div>
  );
}
