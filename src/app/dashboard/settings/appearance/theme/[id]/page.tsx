import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ThemeConfigForm } from "@/components/dashboard/theme-config-form";
import { SettingsSectionForm } from "@/components/dashboard/settings-section-form";
import { requireEditor } from "@/lib/auth/guard";
import { descriptorsForSection } from "@/lib/settings/registry";
import { listSettings } from "@/lib/services/settings";
import { serverTimeZone } from "@/lib/time";
import { themePreset } from "@/lib/theme/presets";

/**
 * 一个主题的配置页。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它不在侧边栏里，靠主区域左上角那个返回按钮回去
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `dashboard/identity/[group]` 那一系列、以及设置页自己那两个层级是同一种形状：
 * 二级页面从列表点进来，返回靠页头那一个链接。侧边栏只放一级入口 ——
 * 每多一层就往侧边栏加一条，它很快就会变成一棵要读的树。
 *
 * ── 只有可配置的主题有这一页 ────────────────────────────────────────────
 * `notFound()` 而不是渲染一个空的配置页：不可配置的主题在列表里**根本不可点**
 * （见 `theme-panel.tsx`），能手打这个地址进来的只有两种情况 —— 打错了，或者
 * 那个主题后来被改成不可配置了。两种都该是 404，而不是一页写着「这个主题没有
 * 配置项」的东西。
 */
/**
 * 主题详情页不渲染的键。
 *
 * `appearance.theme` 是「切换主题」，列表页是唯一入口；详情页再出现一次等于同一个
 * 设置有两个控件。两个强度项属主题选择的结果，由晨昏主题的配置页呈现，不是某个主题
 * 自身的配置。
 *
 * 过滤只影响渲染，不影响保存：被排除的键不提交，服务端对未提交的键跳过，存值不变。
 */
const THEME_PAGE_EXCLUDED_KEYS = new Set([
  "appearance.theme",
  "appearance.themeIntensityLight",
  "appearance.themeIntensityDark",
]);

function themeSectionDescriptors() {
  return descriptorsForSection("appearance", "theme").filter(
    (descriptor) => !THEME_PAGE_EXCLUDED_KEYS.has(descriptor.key),
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const preset = themePreset(id);

  return { title: preset ? `${preset.name}主题` : "主题" };
}

export default async function ThemeConfigPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireEditor();

  const { id } = await params;
  const preset = themePreset(id);
  if (!preset || !preset.configurable) notFound();

  const settings = await listSettings();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <Link
          href="/dashboard/settings/appearance/theme"
          className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
          主题
        </Link>

        <h1 className="mt-4 text-2xl font-semibold tracking-tight">
          {preset.name}
        </h1>
        {/* 主题描述由站主另行给出，暂为空串；空串不渲染成一个空的段落。 */}
        {preset.description ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {preset.description}
          </p>
        ) : null}
      </header>

      {/*
        尘世主题的配置项全部由设置注册表驱动：背景、遮罩、导航栏共十余项，控件覆盖
        图片、视频、颜色、开关与滑杆，条件显隐由通用表单按当前草稿求值。颜色控件即
        0.40 的调色板组件。

        晨昏主题仍是专属界面：强度滑杆与实时预览成对出现，逐项通用化会失去预览。
      */}
      {preset.id === "mortal" ? (
        <SettingsSectionForm
          descriptors={themeSectionDescriptors()}
          settings={settings}
          serverZone={serverTimeZone()}
          presetValues={{ "appearance.theme": preset.id }}
        />
      ) : (
        <ThemeConfigForm presetId={preset.id} settings={settings} />
      )}
    </div>
  );
}
