"use client";

import * as React from "react";
import { useActionState } from "react";

import { BrandColorPicker } from "@/components/settings/brand-colors";
import {
  SaveBar,
  SettingsSectionForm,
} from "@/components/dashboard/settings-section-form";
import { useToast } from "@/components/feedback/toast";
import { Card, CardContent } from "@/components/ui/card";
import {
  saveSettingsAction,
  type SettingsFormState,
} from "@/lib/actions/settings";
import {
  descriptorsForSection,
  getDescriptor,
  type SettingDescriptor,
} from "@/lib/settings/registry";
import type { SiteSetting } from "@/lib/db/schema";

/**
 * 外观 → 色彩。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这一页是专属面板，而不是继续用通用渲染器
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 通用渲染器的契约是**一个控件对一个键**（`onChange(值)` 只回写一个键）。而
 * 站主 2026-09-13 定的品牌色色卡**一个控件要管三个键**：
 *
 *     点一个预设 → 同时写 `brandLight` 与 `brandDark`
 *     「同调」开关 → 写 `brandLinked`，并决定深色取色器出不出现
 *
 * 硬塞进通用渲染器有两条路，都不能走：把 `onChange` 改成能一次回写多个键（那条窄
 * 契约是几十个控件共用的，为了一页放宽它不划算），或者让色卡自己渲染隐藏输入、
 * 绕过表单草稿（那样「保存」按钮的 pending 状态、校验回显、逐块保存全都接不上）。
 *
 * ── 但只把**品牌色**那一块做成专属的 ─────────────────────────────────────
 * 下面那两块（前景色、语义色）与通用渲染器完全合得来，所以原样交给它。整页重写一遍
 * 会把单选组、颜色控件、密钥遮罩、逐块保存栏全部复制一份 —— 而它们没有任何一处需要
 * 不一样。所以这里做的是**拼接**，不是替换。
 */
export function ColorsPanel({ settings }: { settings: readonly SiteSetting[] }) {
  const brandLight = useSettingValue(
    settings,
    "appearance.brandLight",
    String,
  );
  const brandDark = useSettingValue(settings, "appearance.brandDark", String);
  const brandLinked = useSettingValue(
    settings,
    "appearance.brandLinked",
    Boolean,
  );

  const [draft, setDraft] = React.useState({
    light: brandLight,
    dark: brandDark,
    linked: brandLinked,
  });

  /*
    ⚠️ 只有品牌色这三个键交给**专属卡片自己的表单**；下面那两块由
    `SettingsSectionForm` 渲染并各自提交。

    不滤掉的话，`brandLight` / `brandDark` / `brandLinked` 会因为没有声明 `block`
    而落进「归属不明」那一块，在页面上**再出现一遍**通用控件 —— 于是同一个值有两个
    输入框，改了一个另一个还是旧的。
  */
  const rest = descriptorsForSectionExcluding(BRAND_KEYS);

  return (
    <div className="space-y-10">
      <BrandBlock draft={draft} onChange={setDraft} />

      <SettingsSectionForm
        descriptors={rest}
        settings={settings}
        serverZone=""
      />
    </div>
  );
}

/** 品牌色那一块管的三个键。其余的交回通用渲染器。 */
const BRAND_KEYS = new Set([
  "appearance.brandLight",
  "appearance.brandDark",
  "appearance.brandLinked",
]);

function descriptorsForSectionExcluding(
  excluded: ReadonlySet<string>,
): readonly SettingDescriptor[] {
  return descriptorsForSection("appearance", "colors").filter(
    (descriptor) => !excluded.has(descriptor.key),
  );
}

/** 读一条设置的存值，回退到注册表默认值（数据库还没入种时也要渲染得出东西）。 */
function useSettingValue<T>(
  settings: readonly SiteSetting[],
  key: string,
  coerce: (value: never) => T,
): T {
  const stored = settings.find((setting) => setting.key === key)?.value;
  const fallback = getDescriptor(key)?.default;

  return coerce((stored === undefined ? fallback : stored) as never);
}

/* -------------------------------------------------------------------------- */

function BrandBlock({
  draft,
  onChange,
}: {
  draft: { light: string; dark: string; linked: boolean };
  onChange: (next: { light: string; dark: string; linked: boolean }) => void;
}) {
  const toast = useToast();
  const [state, formAction] = useActionState<SettingsFormState, FormData>(
    saveSettingsAction,
    null,
  );

  React.useEffect(() => {
    if (state?.ok) toast.success("已保存");
  }, [state, toast]);

  return (
    <form action={formAction} className="space-y-4">
      <div>
        <h2 className="text-sm font-medium tracking-tight">品牌色</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          按钮、链接与焦点环使用的颜色。
        </p>
      </div>

      <Card>
        <CardContent className="space-y-6">
          <BrandColorPicker
            light={draft.light}
            dark={draft.dark}
            linked={draft.linked}
            onChange={onChange}
          />

          {/*
            ⚠️ 三个隐藏输入，`name` 就是设置键。

            `saveSettingsAction` 是**按注册表遍历**、用 `formData.getAll(key)` 取值
            的，所以只要这几个键有输入，它就会照常校验与落库 —— 不必为这一页另写一个
            Action。值由 React 从草稿渲染，与上面色卡显示的是同一份状态。
          */}
          <input type="hidden" name="appearance.brandLight" value={draft.light} />
          <input type="hidden" name="appearance.brandDark" value={draft.dark} />
          <input
            type="hidden"
            name="appearance.brandLinked"
            value={draft.linked ? "true" : "false"}
          />
        </CardContent>
      </Card>

      {/*
        ⚠️ 用的是**通用那条保存栏**（从 `settings-section-form` 导出），不自己写一条。
        保存栏这件东西里有几个不成文的约定 —— `useFormStatus` 必须在 `<form>` 内部、
        粘底、磨砂底、`保存中…` 的字样 —— 自己写一遍就有第二套要和它对不齐。
      */}
      <SaveBar error={state && !state.ok ? state.message : undefined} />
    </form>
  );
}
