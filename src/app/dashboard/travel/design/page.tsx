import type { Metadata } from "next";

import {
  TravelDesignAside,
  TravelDesignPanel,
} from "@/components/dashboard/travel-design-panel";
import { APP_NAMES } from "@/lib/apps";
import {
  descriptorsForSection,
  detachedDescriptors,
  getDescriptor,
} from "@/lib/settings/registry";
import {
  TRAVEL_HERO_KEYS,
  type TravelHeroSettings,
} from "@/lib/settings/travel-hero";
import { listSettings } from "@/lib/services/settings";
import { getTravelHeroConfig } from "@/lib/services/travel";
import { serverTimeZone } from "@/lib/time";

export const metadata: Metadata = { title: `页面设计 · ${APP_NAMES.travel}` };

/**
 * 旅闻纪行的「页面设计」。
 *
 * 列表页顶部看板（标题、说明、背景、看板标签、统计项显隐）属于呈现形态，不属于
 * 全站设置；从「设置」的 App 分组移到 App 导航里。
 *
 * 13 个键仍由注册表登记（label 与说明从描述符取，不在页面里抄第二份），保存走
 * 专用动作 `saveTravelHero`，与前台读取共用同一份键映射。
 */
export default async function TravelDesignPage() {
  const [hero, settings] = await Promise.all([
    getTravelHeroConfig(),
    listSettings(),
  ]);

  const fields = Object.entries(TRAVEL_HERO_KEYS).map(([field, key]) => {
    const descriptor = getDescriptor(key);

    return {
      field: field as keyof TravelHeroSettings,
      label: descriptor?.label ?? field,
      description: descriptor?.description ?? "",
      control: descriptor?.control ?? "text",
    };
  });

  const asideFields = [
    ...detachedDescriptors("apps"),
    ...descriptorsForSection("apps", "travel"),
  ].filter((descriptor) => descriptor.block === "aside")
    .map((descriptor) => ({
      key: descriptor.key,
      label: descriptor.label,
      description: descriptor.description ?? "",
      control: descriptor.control,
    }));

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">页面设计</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          旅闻纪行列表页顶部的标题、看板与背景。保存后前台立即生效。
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          可用占位符：{`{year}`}、{`{daysPassed}`}、{`{daysLeft}`}，由前台按站点时区
          替换。当前时区 {serverTimeZone()}。
        </p>
      </div>

      <TravelDesignPanel fields={fields} initial={hero} />

      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">下一站与目的地</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            列表页看板右侧的图片、「下一站」标签与两张目的地卡片；详情页右侧沿用同一组
            图片与标签。留空则对应区块不显示。
          </p>
        </div>

        <TravelDesignAside
          fields={asideFields}
          settings={settings.map((setting) => ({
            key: setting.key,
            value: setting.value,
          }))}
        />
      </div>
    </div>
  );
}
