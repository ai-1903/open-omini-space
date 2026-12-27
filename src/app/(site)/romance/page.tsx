import type { Metadata } from "next";

import { RomanceShelf } from "@/components/site/romance-shelf";
import {
  ROMANCE_KIND_ORDER,
  type RomanceKind,
} from "@/components/site/romance-model";
import { permanentRedirect } from "next/navigation";

import { list } from "@/lib/data";
import { ROMANCE_ENTRY_SUMMARY } from "@/lib/data/collections";
import {
  getRomanceDesignConfig,
  getRomanceDisplayConfig,
} from "@/lib/services/romance";
import { getCommittedSettingValue } from "@/lib/services/settings";

export const metadata: Metadata = {
  title: "浪漫绮绘",
  description: "影视、小说、动漫与游戏的收藏记录。",
};

/** 首屏条数。翻页沿用同一个值，游标在同一条时间线上接续。 */
const PAGE_SIZE = 100;

/** 站主自定义的根地址；非法值一律退回 /romance。 */
async function getRomancePublicPath(): Promise<string> {
  const value = await getCommittedSettingValue<string>(
    "apps.romance.publicPath",
    "/romance",
  );

  if (typeof value !== "string") return "/romance";

  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/romance";

  return trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
}

/**
 * 浪漫绮绘的公开书架。
 *
 * 列表走数据契约的摘要集合：适配器只返回已发布且类型在设置里启用的记录，页面不做
 * 第二层过滤。展示开关（题材、星级、状态与进度）来自公开设置，按已发布版本读取。
 *
 * 详情以弹窗呈现，不另设地址，因此无动态详情路由。
 */
export async function RomanceShelfContent() {
  const [page, config, design] = await Promise.all([
    list(ROMANCE_ENTRY_SUMMARY, { limit: PAGE_SIZE }),
    getRomanceDisplayConfig(),
    getRomanceDesignConfig(),
  ]);

  const categories: RomanceKind[] =
    config.categories.length > 0 ? config.categories : [...ROMANCE_KIND_ORDER];

  return (
    <RomanceShelf
      initialEntries={page.items}
      initialCursor={page.nextCursor}
      design={design}
      display={{
        enabled: config.enabled,
        categories,
        showTags: config.showTags,
        showRating: config.showRating,
        showProgress: config.showProgress,
      }}
    />
  );
}

export default async function RomanceIndexPage() {
  const publicPath = await getRomancePublicPath();

  /* 旧规范根仍被静态路由命中时 308 到当前根；自定义根由 [...path] 兜底渲染。 */
  if (publicPath !== "/romance") {
    permanentRedirect(publicPath);
  }

  return <RomanceShelfContent />;
}
