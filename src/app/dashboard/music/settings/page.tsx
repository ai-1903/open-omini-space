import type { Metadata } from "next";

import { SettingsSectionForm } from "@/components/dashboard/settings-section-form";
import { APP_NAMES } from "@/lib/apps";
import { descriptorsForSection } from "@/lib/settings/registry";
import { listSettings } from "@/lib/services/settings";
import { serverTimeZone } from "@/lib/time";

export const metadata: Metadata = { title: `设置 · ${APP_NAMES.music}` };

/**
 * 音乐舱的设置。
 *
 * 设置项来自注册表（`apps/music` 分节），本页复用通用设置表单：控件、条件显隐与
 * 保存路径与其他 App 设置页一致，不另写一套编辑器。地址位于 App 的 basePath 之下，
 * 由 App 内部导航直接进入。
 */
export default async function MusicSettingsPage() {
  const settings = await listSettings();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          启用开关、搜索可见性与前台呈现位置。
        </p>
      </div>

      <SettingsSectionForm
        descriptors={descriptorsForSection("apps", "music")}
        settings={settings}
        serverZone={serverTimeZone()}
      />
    </div>
  );
}
