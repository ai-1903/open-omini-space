import type { Metadata } from "next";

import { SettingsSectionForm } from "@/components/dashboard/settings-section-form";
import { descriptorsForSection } from "@/lib/settings/registry";
import { listSettings } from "@/lib/services/settings";
import { APP_NAMES } from "@/lib/apps";
import { serverTimeZone } from "@/lib/time";

export const metadata: Metadata = { title: `设置 · ${APP_NAMES.travel}` };

/**
 * 旅闻纪行的设置。
 *
 * 设置项来自注册表（`apps/travel` 分节），本页直接复用通用设置表单：控件、条件
 * 显隐与保存路径都与其他设置页一致，不另写一套编辑器。地址位于 App 的 basePath
 * 之下，由 App 内部导航直接进入。
 */
export default async function TravelSettingsPage() {
  const settings = await listSettings();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          启用开关、前台展示形态、旅迹与见证的搜索与展示。
        </p>
      </div>

      {/*
        页面设计（hero 与右侧自定义）只在 App 内的「页面设计」页编辑；按 block
        过滤，描述符是否还带分节都不影响。
      */}
      <SettingsSectionForm
        descriptors={descriptorsForSection("apps", "travel").filter(
          (descriptor) =>
            descriptor.block !== "hero" && descriptor.block !== "aside",
        )}
        settings={settings}
        serverZone={serverTimeZone()}
      />
    </div>
  );
}
