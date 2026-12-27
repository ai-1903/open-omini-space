import { MapPinIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { SettingsSectionForm } from "@/components/dashboard/settings-section-form";
import { APP_NAMES } from "@/lib/apps";
import {
  SECRET_CONTROLS,
  descriptorsForSection,
} from "@/lib/settings/registry";
import { listSettings } from "@/lib/services/settings";
import { serverTimeZone } from "@/lib/time";

export const metadata: Metadata = { title: APP_NAMES.cloud };

/**
 * 云集成的功能管理。
 *
 * 表单复用设置系统的通用分块渲染器：控件、密钥不回显、分块保存与其它设置页一致。
 * 设置项登记在注册表的 `apps/cloud` 分节，因此同一批值也能在「设置」的 App 分组
 * 中查看与保存，两处共用同一个保存动作。
 *
 * 密钥只以「是否已配置」的形式传给客户端：`settings` 在递下去之前已把 secret 控件的
 * 值抹成空串。
 */
export default async function CloudFeaturesPage() {
  const settings = await listSettings();
  const descriptors = descriptorsForSection("apps", "cloud");

  const secretKeys = new Set(
    descriptors
      .filter((descriptor) => SECRET_CONTROLS.has(descriptor.control))
      .map((descriptor) => descriptor.key),
  );

  const clientSettings = settings.map((setting) =>
    secretKeys.has(setting.key) ? { ...setting, value: "" } : setting,
  );

  const secretsSet = settings
    .filter(
      (setting) =>
        secretKeys.has(setting.key) &&
        typeof setting.value === "string" &&
        setting.value !== "",
    )
    .map((setting) => setting.key);

  const enabled = settings.find(
    (setting) => setting.key === "apps.cloud.enabled",
  )?.value;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {APP_NAMES.cloud}
            </h1>
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {enabled === true ? "已启用" : "未启用"}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            气象、地图与影视三类外部服务的接入配置。
          </p>
        </div>

        <Link
          href="/dashboard/settings/security/location"
          className="inline-flex items-center gap-1.5 rounded-md bg-card px-2.5 py-1.5 text-xs text-muted-foreground ring-1 ring-border transition-colors hover:text-foreground"
        >
          <MapPinIcon aria-hidden className="size-3.5" />
          位置服务
        </Link>
      </div>

      <SettingsSectionForm
        descriptors={descriptors}
        settings={clientSettings}
        secretsSet={secretsSet}
        serverZone={serverTimeZone()}
      />
    </div>
  );
}
