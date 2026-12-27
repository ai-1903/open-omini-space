import { SettingsIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { MusicManager } from "@/components/dashboard/music-manager";
import { APP_NAMES } from "@/lib/apps";
import { listMusicTracksPage } from "@/lib/services/music";
import { listSettings } from "@/lib/services/settings";

export const metadata: Metadata = { title: APP_NAMES.music };

/**
 * 音乐舱的控制台入口。
 *
 * 曲目管理：搜索、分页、新建、编辑、删除、启用与重排。前台播放器是否出现由
 * `apps.music.enabled` 与 `apps.music.sitePlayer` 决定，本页只维护数据与开关入口。
 * 首屏经服务层取一页，后续翻页与写入走已登记的动作。
 */
export default async function MusicPage() {
  const [page, settings] = await Promise.all([
    listMusicTracksPage({ limit: 20 }),
    listSettings(),
  ]);

  const enabledValue = settings.find(
    (setting) => setting.key === "apps.music.enabled",
  )?.value;
  const enabled = enabledValue === true;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {APP_NAMES.music}
            </h1>
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {enabled ? "已启用" : "未启用"}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            曲目与播放范围。前台播放器按启用开关与「全站播放器」设置呈现。
          </p>
        </div>

        <Link
          href="/dashboard/music/settings"
          className="inline-flex items-center gap-1.5 rounded-md bg-card px-2.5 py-1.5 text-xs text-muted-foreground ring-1 ring-border transition-colors hover:text-foreground"
        >
          <SettingsIcon aria-hidden className="size-3.5" />
          音乐舱设置
        </Link>
      </div>

      <MusicManager
        initialItems={page.items}
        initialCursor={page.nextCursor}
        enabled={enabled}
      />
    </div>
  );
}
