import type { Metadata } from "next";

import { RomanceDataPanel } from "@/components/dashboard/romance-data-panel";
import { APP_NAMES } from "@/lib/apps";

export const metadata: Metadata = { title: `数据 · ${APP_NAMES.romance}` };

/**
 * 浪漫绮绘的数据 App。
 *
 * 与 betaDevuki `media-log/*.json` 同形状的导入导出；导入默认写入草稿，统计与逐条
 * 错误由动作层返回后在本页展示。
 */
export default function RomanceDataPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">数据</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          导入与导出 media-log 结构的 JSON，竖版与横版海报分别对应 img 与 bg。
          导入写入草稿，默认未发布。
        </p>
      </div>

      <RomanceDataPanel />
    </div>
  );
}
