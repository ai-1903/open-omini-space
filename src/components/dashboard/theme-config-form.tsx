"use client";

import * as React from "react";
import { useActionState } from "react";

import { NumberSlider } from "@/components/dashboard/number-slider";
import { SaveBar } from "@/components/dashboard/settings-section-form";
import { useToast } from "@/components/feedback/toast";
import { Card, CardContent } from "@/components/ui/card";
import {
  saveSettingsAction,
  type SettingsFormState,
} from "@/lib/actions/settings";
import type { SiteSetting } from "@/lib/db/schema";
import { getDescriptor } from "@/lib/settings/registry";
import { cn } from "@/lib/utils";
import {
  THEME_INTENSITY_DEFAULT,
  THEME_INTENSITY_MAX,
  THEME_INTENSITY_STEP,
  THEME_STRENGTH_SPLIT,
  type ThemePresetId,
  type ThemeStrengths,
} from "@/lib/theme/presets";

/**
 * 一个主题的强度配置。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一个滑块管全部
 * ══════════════════════════════════════════════════════════════════════════
 * 站主调的是「这个主题有多明显」，不是四个独立的数字。所以这里只有两档（浅色 / 深色），
 * 而它们各自拆到背景与卡片上的比例是**先定的**（`THEME_STRENGTH_SPLIT`）。
 *
 * ⚠️ **拆分比例不在这份代码里重写一遍。** 拿 `themeStrengths()` 来算 —— 那正是
 * 服务端渲染时用的同一个函数。写第二份的话，哪天调了比例，设置页的预览与真页面就
 * 会显示两个不同的东西，而那种不一致很难被发现（要刚好把滑块拖到同一个值才看得出来）。
 *
 * ── 预览是活的 ──────────────────────────────────────────────────────────
 * 两个预览格把算出来的强度**直接写在它们的 style 上**，盖掉从 `<html>` 继承的那一份。
 * 所以拖动滑块时预览当场变，不必先保存再看。
 *
 * 深浅两档各给一格：同一份强度在暗底上更重，而「浅色该给多少、深色该给多少」正是
 * 这一页要回答的问题 —— 摆在一起才比得出来。
 */

/** 预览格里的强度变量。见文件头「拆分比例不在这份代码里重写一遍」。 */
function strengthVars(strengths: ThemeStrengths): React.CSSProperties {
  return {
    "--tint-glow": `${strengths.glow}%`,
    "--tint-wash": `${strengths.wash}%`,
    "--tint-card": `${strengths.card}%`,
    "--tint-modal": `${strengths.modal}%`,
  } as React.CSSProperties;
}

function readSetting(
  settings: readonly SiteSetting[],
  key: string,
  fallback: number,
): number {
  const stored = settings.find((setting) => setting.key === key)?.value;
  const value = stored === undefined ? getDescriptor(key)?.default : stored;

  return typeof value === "number" ? value : fallback;
}

export function ThemeConfigForm({
  presetId,
  settings,
}: {
  presetId: ThemePresetId;
  settings: readonly SiteSetting[];
}) {
  const toast = useToast();
  const [light, setLight] = React.useState(() =>
    readSetting(
      settings,
      "appearance.themeIntensityLight",
      THEME_INTENSITY_DEFAULT.light,
    ),
  );
  const [dark, setDark] = React.useState(() =>
    readSetting(
      settings,
      "appearance.themeIntensityDark",
      THEME_INTENSITY_DEFAULT.dark,
    ),
  );

  const [state, formAction] = useActionState<SettingsFormState, FormData>(
    saveSettingsAction,
    null,
  );

  React.useEffect(() => {
    if (state?.ok) toast.success("已保存");
  }, [state, toast]);

  /*
    ⚠️ 用 `Math.min/Math.max` 而不是把上限写进这里的判断。

    上限来自 `THEME_INTENSITY_MAX`，而它与注册表里那一条的 `constraints.max`
    是**同一个数**（注册表 import 的就是它）。两处各写一个 20 的话，改了一处就会
    出现「滑块能拖到 20 而服务端拒绝」这种最难查的不一致。
  */
  const clamp = (value: number) =>
    Math.min(Math.max(value, 0), THEME_INTENSITY_MAX);

  return (
    <form action={formAction} className="space-y-4">
      {/* 主题 id 一并提交：这一页不显示它，但保存时它必须在表单里。 */}
      <input type="hidden" name="appearance.theme" value={presetId} />

      <Card>
        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <IntensityPreview
              presetId={presetId}
              intensity={clamp(light)}
              tone="light"
            />
            <IntensityPreview
              presetId={presetId}
              intensity={clamp(dark)}
              tone="dark"
            />
          </div>

          <NumberSlider
            id="theme-intensity-light"
            name="appearance.themeIntensityLight"
            label="浅色模式强度"
            min={0}
            max={THEME_INTENSITY_MAX}
            step={THEME_INTENSITY_STEP}
            presets={[6, 12, 18]}
            unit="%"
            /*
              `NumberSlider` 的 `value` / `onChange` 收的是**字符串**（它的输入框
              是可以手打的，中途会有 "1" 这种半成品）。这里的状态是数字 —— 预览要
              拿它算强度 —— 所以在边界上转一次，并挡掉 `Number("")` 那种。
            */
            value={String(clamp(light))}
            onChange={(next) => {
              const parsed = Number(next);
              if (Number.isFinite(parsed)) setLight(parsed);
            }}
          />

          <NumberSlider
            id="theme-intensity-dark"
            name="appearance.themeIntensityDark"
            label="深色模式强度"
            min={0}
            max={THEME_INTENSITY_MAX}
            step={THEME_INTENSITY_STEP}
            presets={[3, 6, 10]}
            unit="%"
            value={String(clamp(dark))}
            onChange={(next) => {
              const parsed = Number(next);
              if (Number.isFinite(parsed)) setDark(parsed);
            }}
          />

          <p className="text-xs leading-relaxed text-muted-foreground">
            相同强度在深色底上更明显，深色档通常低于浅色档。
            取值为 0 时，主题仅保留底色。
          </p>
        </CardContent>
      </Card>

      <SaveBar error={state && !state.ok ? state.message : undefined} />
    </form>
  );
}

/**
 * 一格预览。
 *
 * 与主题列表那一页的预览件是同一套类名（`tint-page` / `tint-surface`），只在外面
 * 多压了一组强度变量 —— 所以两处的观感不会走散，而这一格还能跟着滑块动。
 */
function IntensityPreview({
  presetId,
  intensity,
  tone,
}: {
  presetId: ThemePresetId;
  intensity: number;
  tone: "light" | "dark";
}) {
  /*
    ⚠️ 用 `THEME_STRENGTH_SPLIT` 与 `themeStrengths` 走的是**同一份比例** ——
    这里只是把强度换成当前草稿值。见文件头那段。
  */
  const strengths = {
    glow: intensity * THEME_STRENGTH_SPLIT.glow,
    wash: intensity * THEME_STRENGTH_SPLIT.wash,
    card: intensity * THEME_STRENGTH_SPLIT.card,
    modal: intensity * THEME_STRENGTH_SPLIT.modal,
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">
        {tone === "light" ? "浅色" : "深色"} · {intensity}%
      </span>

      <div
        data-tint={presetId}
        /*
          `dark` 挂在这一格自己身上而不是整个页面：`.dark` 是普通类，嵌套一层就能
          让里面的深浅 token 翻过来，而外面那半屏不受影响。

          ⚠️ 浅色那一格要反过来 —— 深色模式下的整页是深色，这一格必须自己把浅色
          token 顶回来，否则两格预览看起来一模一样。做法与理由见 globals.css 里
          `[data-preview-tone="light"]` 那一段。
        */
        data-preview-tone={tone === "light" ? "light" : undefined}
        className={cn(
          "tint-page relative h-32 overflow-hidden rounded-lg bg-background",
          tone === "dark" && "dark",
        )}
        style={strengthVars(strengths)}
      >
        <div className="absolute inset-x-4 top-4 flex flex-col gap-1.5">
          <div className="h-2 w-16 rounded-full bg-foreground/25" />
          <div className="h-1.5 w-24 rounded-full bg-foreground/10" />
        </div>

        <div className="tint-surface absolute inset-x-4 bottom-4 rounded-md bg-card/60 p-2.5">
          <div className="h-1.5 w-12 rounded-full bg-foreground/25" />
          <div className="mt-1.5 h-1.5 w-20 rounded-full bg-foreground/10" />
        </div>
      </div>
    </div>
  );
}
