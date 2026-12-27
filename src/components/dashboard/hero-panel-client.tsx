"use client";

import * as React from "react";

import { Module } from "@/components/dashboard/module";
import {
  HomepageModeEditor,
  type EligibleHomepageOption,
} from "@/components/dashboard/homepage-mode-editor";
import { AppearancePageForm } from "@/components/settings/appearance-page-form";
import type { HomepageConfig, HomepageMode } from "@/lib/settings/homepage";

/**
 * 「外观：首页设计」客户端布局协调器。
 *
 * 切换「选择页面」模式时仅隐藏仅属经典模式的「多功能区」；
 * 「首页屏幕（Hero）」与「站长名片」保持可见，供经典模式与选择「跟随站点设置」的块复用。
 */
export function HeroPanelClient({
  initialConfig,
  eligiblePages,
  heroSlot,
  profileSlot,
  homeModulesSlot,
}: {
  initialConfig: HomepageConfig;
  eligiblePages: readonly EligibleHomepageOption[];
  heroSlot: React.ReactNode;
  profileSlot: React.ReactNode;
  homeModulesSlot: React.ReactNode;
}) {
  const [mode, setMode] = React.useState<HomepageMode>(initialConfig.mode);

  return (
    <AppearancePageForm page="hero">
      <Module title="首页模式">
        <HomepageModeEditor
          initialConfig={initialConfig}
          eligiblePages={eligiblePages}
          onModeChange={setMode}
        />
      </Module>

      <Module
        title={mode === "page" ? "站点默认首屏（Hero）" : "首页屏幕"}
      >
        {heroSlot}
      </Module>

      <Module
        title={mode === "page" ? "站点默认站长名片" : "站长名片"}
      >
        {profileSlot}
      </Module>

      <fieldset disabled={mode !== "classic"} hidden={mode !== "classic"} className="min-w-0">
        <Module title="多功能区">{homeModulesSlot}</Module>
      </fieldset>
    </AppearancePageForm>
  );
}
