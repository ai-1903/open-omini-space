import type { Metadata } from "next";

import { APP_NAMES } from "@/lib/apps";
import { SettingsSectionForm } from "@/components/dashboard/settings-section-form";
import { descriptorsForSection } from "@/lib/settings/registry";
import { listSettings } from "@/lib/services/settings";
import { serverTimeZone } from "@/lib/time";

export const metadata: Metadata = { title: `设置 · ${APP_NAMES.romance}` };

/**
 * 浪漫绮绘的设置。
 *
 * 设置项来自注册表（`apps/romance` 分节），本页直接复用通用设置表单：启用、搜索、
 * 收录类型与前台呈现开关的控件与保存路径与其他 App 设置页一致，不另写编辑器。
 */
export default async function RomanceSettingsPage() {
  const settings = await listSettings();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          启用开关、搜索范围与前台呈现方式。
        </p>
      </div>

      {/*
        页面设计（标题、导语与主题）只在 App 内的「页面设计」页编辑；按 block
        过滤，描述符是否还带分节都不影响。
      */}
      <SettingsSectionForm
        descriptors={descriptorsForSection("apps", "romance").filter(
          (descriptor) => descriptor.block !== "design",
        )}
        settings={settings}
        serverZone={serverTimeZone()}
      />
    </div>
  );
}
