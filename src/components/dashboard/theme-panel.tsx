"use client";

import { CheckIcon, SlidersHorizontalIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { useActionState } from "react";

import { SaveBar } from "@/components/dashboard/settings-section-form";
import { useToast } from "@/components/feedback/toast";
import {
  saveSettingsAction,
  type SettingsFormState,
} from "@/lib/actions/settings";
import { getDescriptor } from "@/lib/settings/registry";
import type { SiteSetting } from "@/lib/db/schema";
import {
  THEME_INTENSITY_DEFAULT,
  THEME_PRESETS,
  type ThemePresetId,
} from "@/lib/theme/presets";
import { cn } from "@/lib/utils";

/**
 * 外观 → 主题。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这一页是专属面板，而不是继续用通用渲染器
 * ══════════════════════════════════════════════════════════════════════════
 * 通用渲染器的契约是**一个控件对一个键**。而这里要让站主选一个主题，靠的是
 * **看得见它长什么样** —— 每个选项旁边那一格预览是这一页的全部意义。一个下拉框
 * 列出「空域 / 晨昏」两个词，站主只能猜。
 *
 * 所以三个键（主题 id 与两档强度）交给这一页自己的表单，用隐藏输入提交 ——
 * 与 `colors-panel.tsx` 同一套做法，`saveSettingsAction` 照常按注册表遍历、
 * 校验、落库，不必为这一页另写一个 Action。
 *
 * ── 强度不在这一页 ──────────────────────────────────────────────────────
 * 它们在那条主题自己的**配置子页**里（`…/appearance/theme/<id>`）。这一页只负责
 * 「选哪个」，子页负责「那个主题有多浓」。不可配置的主题没有子页，也就没有入口。
 */

export function ThemePanel({ settings }: { settings: readonly SiteSetting[] }) {
  const [draft, setDraft] = React.useState(() => ({
    presetId: readSetting<ThemePresetId>(settings, "appearance.theme", "void"),
    light: readSetting<number>(
      settings,
      "appearance.themeIntensityLight",
      THEME_INTENSITY_DEFAULT.light,
    ),
    dark: readSetting<number>(
      settings,
      "appearance.themeIntensityDark",
      THEME_INTENSITY_DEFAULT.dark,
    ),
  }));

  return <ThemeBlock draft={draft} onChange={setDraft} />;
}

/**
 * 读一条设置的存值，回退到注册表默认值。
 *
 * 与 `colors-panel.tsx` 那个同名函数是同一个形状 —— 数据库还没入种时也要渲染得出
 * 东西，而 `getDescriptor` 是唯一知道默认值的地方。
 */
function readSetting<T>(
  settings: readonly SiteSetting[],
  key: string,
  fallback: T,
): T {
  const stored = settings.find((setting) => setting.key === key)?.value;
  const value = stored === undefined ? getDescriptor(key)?.default : stored;

  return (value === undefined || value === null ? fallback : value) as T;
}

function ThemeBlock({
  draft,
  onChange,
}: {
  draft: { presetId: ThemePresetId; light: number; dark: number };
  onChange: (next: {
    presetId: ThemePresetId;
    light: number;
    dark: number;
  }) => void;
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
        <h2 className="text-sm font-medium tracking-tight">主题</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          决定页面是否呈现颜色。选中后，可配置的主题将显示设置入口。
        </p>
      </div>

      {/*
        ⚠️ 用 `role="radiogroup"` 而不是一串按钮：选项互斥，读屏应念出
        「单选，三选一」而不是「按钮」。键盘的左右键也要能换选项，属于单选的约定。
      */}
      {/*
        每一格即 Card Stack：背景与设置页网格项同档，不再用描边从页面底色上区分。
        选中态改由外圈 ring 表达，填充层级不变。
      */}
      <div
        role="radiogroup"
        aria-label="主题"
        className="grid gap-4 sm:grid-cols-2"
      >
            {THEME_PRESETS.map((preset) => {
              const active = preset.id === draft.presetId;

              return (
                <div key={preset.id} className="flex flex-col gap-3">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() =>
                      onChange({ ...draft, presetId: preset.id })
                    }
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
                        return;

                      event.preventDefault();
                      const at = THEME_PRESETS.findIndex(
                        (item) => item.id === preset.id,
                      );
                      const step = event.key === "ArrowRight" ? 1 : -1;
                      const next =
                        THEME_PRESETS[
                          (at + step + THEME_PRESETS.length) %
                            THEME_PRESETS.length
                        ];
                      if (next) onChange({ ...draft, presetId: next.id });
                    }}
                    className={cn(
                      "w-full rounded-xl bg-card p-3 text-left transition-colors duration-150 ease-standard motion-reduce:transition-none",
                      "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      active
                        ? "ring-2 ring-ring"
                        : "ring-1 ring-transparent hover:bg-muted/50",
                    )}
                  >
                    <ThemePreview presetId={preset.id} />

                    <div className="mt-3 flex items-center gap-2">
                      <span className="text-sm font-medium">{preset.name}</span>
                      {active ? (
                        <CheckIcon
                          aria-hidden
                          className="size-3.5 text-primary"
                        />
                      ) : null}
                    </div>
                    {/* 主题描述暂为空串：空串不渲染成一个空段落。 */}
                    {preset.description ? (
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {preset.description}
                      </p>
                    ) : null}
                  </button>

                  {/*
                    ⚠️ 配置入口**只出现在选中的那个可配置主题上**。
                    每个可配置主题都常挂一个「配置」的话，站主会以为点它能进那个主题的
                    设置 —— 而没选中它时，进去改的其实是另一个主题的数字。
                  */}
                  {active && preset.configurable ? (
                    <Link
                      href={`/dashboard/settings/appearance/theme/${preset.id}`}
                      className="inline-flex items-center gap-1.5 self-start rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors duration-150 ease-standard hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none"
                    >
                      <SlidersHorizontalIcon aria-hidden className="size-3.5" />
                      配置「{preset.name}」
                    </Link>
                  ) : null}
                </div>
              );
            })}
          </div>

      {/*
        三个隐藏输入，`name` 就是设置键，与 `colors-panel.tsx` 的做法一致：
        `saveSettingsAction` 按注册表遍历、用 `formData.getAll(key)` 取值，
        因此只要对应键有输入，就会照常校验与落库。
      */}
      <input type="hidden" name="appearance.theme" value={draft.presetId} />
      <input
        type="hidden"
        name="appearance.themeIntensityLight"
        value={String(draft.light)}
      />
      <input
        type="hidden"
        name="appearance.themeIntensityDark"
        value={String(draft.dark)}
      />

      {/*
        用的是**通用那条保存栏**（从 `settings-section-form` 导出），不自己写一条。
        粘底、磨砂底、保存中状态这些约定它已经有一份，自己再写一遍就有第二套要对齐。
      */}
      <SaveBar error={state && !state.ok ? state.message : undefined} />
    </form>
  );
}

/**
 * 一个主题长什么样的一格示例。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与真页面走**同一套变量**
 * ══════════════════════════════════════════════════════════════════════════
 * 这一格自己不写任何颜色，只是把 `data-tint` 与那两个类名（`tint-page` /
 * `tint-surface`）摆好 —— 剩下的全由 `globals.css` 里那几条规则算。
 *
 * ⚠️ **因此它不会与真效果走散。** 预览件与真页面画两遍是这类界面最常见的毛病，
 * 而根源永远是同一样东西被写了两份。这里一份都没有：改了主题的变量，预览与真页面
 * 一起变。
 *
 * 色相与强度都从祖先继承（`<html>` 上那份），所以这一格显示的就是**此刻这一套
 * 设置下的样子** —— 站主调完强度回来，这一格也跟着变。
 */
function ThemePreview({ presetId }: { presetId: ThemePresetId }) {
  return (
    <div
      data-tint={presetId}
      /*
        ⚠️ 强度变量**无条件写**，而不是「不是 morning 就什么都不写」。

        选择器 `[data-tint="morning"] .tint-surface` 匹配的是**任何后代** —— 包括
        包在 `<html data-tint="morning">` 之下的、这一格标着 `void` 的预览。
        不写变量的话，那一格会继承页面上正在生效的强度，于是「空域」的预览显示成
        了「晨昏」的效果。

        写 0 是最省事也最不容易再错的做法：那些规则照旧匹配，但算出来的透明度是 0，
        画不出来任何东西。比去构造一个「让祖先的规则不匹配」的选择器可靠得多。
      */
      style={
        presetId === "morning"
          ? undefined
          : ({
              "--tint-glow": "0%",
              "--tint-wash": "0%",
              "--tint-card": "0%",
              "--tint-modal": "0%",
            } as React.CSSProperties)
      }
      aria-hidden
      className="tint-page relative h-24 overflow-hidden rounded-lg bg-background"
    >
      {/* 一小片内容，用来撑出「这是一页」的感觉 */}
      <div className="absolute inset-x-3 top-3 flex flex-col gap-1.5">
        <div className="h-2 w-12 rounded-full bg-foreground/25" />
        <div className="h-1.5 w-20 rounded-full bg-foreground/10" />
      </div>

      {/* 一张小卡片，走的就是真卡片那个类 */}
      <div className="tint-surface absolute inset-x-3 bottom-3 rounded-md bg-card/60 p-2">
        <div className="h-1.5 w-10 rounded-full bg-foreground/25" />
        <div className="mt-1.5 h-1.5 w-16 rounded-full bg-foreground/10" />
      </div>
    </div>
  );
}
