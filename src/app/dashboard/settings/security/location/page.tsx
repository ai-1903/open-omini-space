import type { Metadata } from "next";

import { LocationServiceView, type LocationGrantRow } from "@/components/location/location-service-view";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { originAppName } from "@/lib/cloud/app-id";
import { CLOUD_SETTING_KEYS, MAP_PROVIDERS } from "@/lib/cloud/settings";
import type { LocationCapability } from "@/lib/location/settings";
import {
  isLocationIntegrationEnabled,
  listLocationGrants,
} from "@/lib/services/location";
import { getSettingValue } from "@/lib/services/settings";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTimeSafe } from "@/lib/time";

export const metadata: Metadata = { title: "位置服务" };

const CAPABILITY_LABELS: Record<LocationCapability, string> = {
  geolocation: "浏览器定位",
  map: "地图数据",
};

const DECISION_LABELS = {
  always: "始终允许",
  denied: "已拒绝",
} as const;

/**
 * 位置服务页。
 *
 * 由静态路由接管「隐私与安全性」分组的位置服务页：授权记录是一张清单，通用设置
 * 渲染器表达不了；未启用时的蒙版与启用提示也需要页面级状态。
 *
 * 记录存在设置系统的 `security.location.grants`，本页只读服务端快照，写入经
 * Server Action 完成。
 */
export default async function LocationServicePage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const [enabled, grants, mapEnabled, mapProvider, time] = await Promise.all([
    isLocationIntegrationEnabled(),
    listLocationGrants(),
    getSettingValue<boolean>(
      CLOUD_SETTING_KEYS.map.enabled,
      false,
      (value) => (typeof value === "boolean" ? value : undefined),
    ),
    getSettingValue<string>(
      CLOUD_SETTING_KEYS.map.provider,
      "openmap",
      (value) => (typeof value === "string" ? value : undefined),
    ),
    getTimeContext(),
  ]);

  const providerLabel =
    MAP_PROVIDERS.find((provider) => provider.value === mapProvider)?.label ??
    mapProvider;

  const rows: LocationGrantRow[] = grants.map((grant) => ({
    appId: grant.appId,
    appName: originAppName(grant.appId) ?? grant.appId,
    capability: grant.capability,
    capabilityLabel: CAPABILITY_LABELS[grant.capability],
    decisionLabel: DECISION_LABELS[grant.decision],
    updatedAtLabel: formatDateTimeSafe(new Date(grant.updatedAt), time),
  }));

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">位置服务</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          浏览器定位与地图数据的授权记录。定位与地图请求统一经位置网关发出。
        </p>
      </div>

      <LocationServiceView
        enabled={enabled}
        grants={rows}
        mapEnabled={mapEnabled}
        mapProviderLabel={providerLabel}
      />
    </div>
  );
}
