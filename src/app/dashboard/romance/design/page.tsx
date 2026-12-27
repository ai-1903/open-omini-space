import type { Metadata } from "next";
import Link from "next/link";

import { RomanceDesignForm } from "@/components/dashboard/romance-design-form";
import {
  DEFAULT_ROMANCE_DESIGN,
  ROMANCE_DESIGN_SETTING_KEYS,
} from "@/components/site/romance-model";
import { fetchRomanceDesign } from "@/lib/actions/romance";
import { APP_NAMES } from "@/lib/apps";
import {
  descriptorsForSection,
  detachedDescriptors,
} from "@/lib/settings/registry";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = { title: `页面设计 · ${APP_NAMES.romance}` };

/** 文案字段的展示顺序；主题卡固定放在最前。 */
const FIELD_ORDER = [
  "theme",
  "title",
  "subtitle",
  "eyebrow",
  "copyMovies",
  "copyBooks",
  "copyAnime",
  "copyGames",
] as const;

/**
 * 浪漫绮绘的「页面设计」。
 *
 * 页面标题、眉题、各类型导语与整体主题属于呈现形态，不放在全站设置页；从 App
 * 导航进入。label 与说明取自注册表里的 `block === "design"` 描述符，页面不抄
 * 第二份文案。保存走专用动作，前台读取同一份键与默认值。
 */
export default async function RomanceDesignPage() {
  const result = await fetchRomanceDesign({ in: "dashboard" });

  const descriptors = [
    ...detachedDescriptors("apps"),
    ...descriptorsForSection("apps", "romance"),
  ].filter((descriptor) => descriptor.block === "design");
  const byKey = new Map(descriptors.map((descriptor) => [descriptor.key, descriptor]));

  const fields = FIELD_ORDER.map((field) => {
    const descriptor = byKey.get(ROMANCE_DESIGN_SETTING_KEYS[field]);

    return {
      field,
      label: descriptor?.label ?? field,
      description: descriptor?.description ?? "",
      control: descriptor?.control ?? "text",
    };
  });

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">页面设计</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            浪漫绮绘的标题、导语与整体主题。保存后前台立即生效。
          </p>
        </div>

        <Link
          href="/romance"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          查看前台
        </Link>
      </div>

      {result.ok ? (
        <RomanceDesignForm initial={result.data} fields={fields} />
      ) : (
        <>
          <p className="text-sm text-destructive" role="alert">
            读取失败：{result.message}
          </p>
          <RomanceDesignForm
            initial={DEFAULT_ROMANCE_DESIGN}
            fields={fields}
          />
        </>
      )}
    </div>
  );
}
