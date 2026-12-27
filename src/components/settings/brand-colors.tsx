"use client";

import * as React from "react";

import { ColorField } from "@/components/ui/color-field";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  BRAND_SWATCHES,
  RAINBOW_ID,
  presetForBrand,
  type BrandPreset,
} from "@/lib/settings/theme";
import { cn } from "@/lib/utils";

/**
 * 品牌色色卡 —— OOBE 第 13 步与后台「设置 → 外观 → 色彩」**共用这一个**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站主 2026-09-13 定的四条规矩（顺序就是界面上从上到下的顺序）
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. 只有**一行**色卡：黑白、蓝、紫、粉、红、橙、绿、彩虹。
 * 2. 点前七个**同时写浅色与深色**两个品牌色 —— 预设是一**对**颜色，不是一个颜色。
 *    既然一次点选就把深浅都定好了，此时**不展开任何取色器**。
 * 3. 只有「彩虹」（= 自定义）才展开取色器。彩虹本身没有颜色，它是
 *    「我这一对颜色不属于任何预设」的表示。
 * 4. 「同调品牌色」开关在**深色取色器上方**；打开后深色模式跟随浅色，深色取色器
 *    **整个隐藏**（不是变灰禁用）。
 *
 * ── 为什么「彩虹」的选中是一个本地状态 ──────────────────────────────────
 * 存进库里的只有两个色值，没有任何字段记着「这是预设还是自定义」。所以
 * 「当前是不是自定义」推不出来 —— 用户把自定义调到**恰好等于**某个预设时，
 * 谁也没法从两个色值分辨他的意图。
 *
 * 因此这里用一个本地 `custom` 状态记住「用户点了彩虹」，而不是每次渲染都去比对。
 * 比对只用来算**初始值**。代价是刷新之后会回到「按值判断」，而那时值确实等于那个
 * 预设 —— 界面与数据是一致的，没有说谎。
 *
 * ── 为什么是受控组件、不自己提交 ────────────────────────────────────────
 * OOBE 与后台的保存路径完全不同（一个是向导的 Action，一个是设置表单），
 * 而**这一块的呈现**是同一件事。所以它只吐出 `{light, dark, linked}`，
 * 谁用谁负责把它送走。
 */
export function BrandColorPicker({
  light,
  dark,
  linked,
  onChange,
  disabled,
}: {
  light: string;
  dark: string;
  /** 「同调品牌色」：深色模式跟随浅色。 */
  linked: boolean;
  onChange: (next: { light: string; dark: string; linked: boolean }) => void;
  disabled?: boolean;
}) {
  /*
    ⚠️ 只在**第一次渲染**时按值推算，之后由用户的点击决定。

    写成 `React.useState(() => …)` 而不是每次渲染都算：用户在自定义状态下把颜色
    调成恰好等于某个预设，色卡不该自己跳过去把那个预设标成选中 —— 他并没有点它。
  */
  const [custom, setCustom] = React.useState(
    () => presetForBrand(light, dark) === null,
  );

  const preset: BrandPreset | null = custom ? null : presetForBrand(light, dark);
  const selectedId = preset?.id ?? RAINBOW_ID;

  function choosePreset(next: BrandPreset) {
    setCustom(false);
    /*
      ⚠️ 预设**同时**写两个值，并把「同调」关掉。
      留着同调的话，深色会被折算成浅色（见 `lib/appearance.ts`），
      于是刚写进去的深色值被无视，色卡立刻又不显示这个预设被选中 ——
      点一下却没反应。
    */
    onChange({ light: next.light, dark: next.dark, linked: false });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label>品牌色</Label>

        {/*
          色卡。`role="radiogroup"` + 每格一个 `radio` —— 这本来就是「八选一」，
          而且键盘左右键能切换。用 button 的话键盘用户只能一个个 Tab 过去。
        */}
        <div role="radiogroup" aria-label="品牌色" className="flex flex-wrap gap-2">
          {BRAND_SWATCHES.map((swatch) => {
            const active = swatch.id === selectedId;

            return (
              <button
                key={swatch.id}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={swatch.label}
                title={swatch.label}
                disabled={disabled}
                onClick={() => {
                  if (swatch.kind === "custom") {
                    setCustom(true);
                    return;
                  }

                  choosePreset(swatch);
                }}
                className={cn(
                  "size-8 shrink-0 rounded-full border transition-all disabled:cursor-not-allowed disabled:opacity-50",
                  active
                    ? "ring-2 ring-ring ring-offset-2 ring-offset-background"
                    : "border-border hover:scale-105",
                )}
                style={
                  swatch.kind === "custom"
                    ? { background: RAINBOW_GRADIENT }
                    : { background: swatch.light }
                }
              />
            );
          })}
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          预设同时设置浅色与深色两种模式。
        </p>
      </div>

      {/*
        ⚠️ 取色器**只在自定义时出现**。预设状态下展开它们是错的：那两个值刚被预设
        定好，展开只会让人以为还需要再调一遍。
      */}
      {custom ? (
        <div className="space-y-4 border-t border-border pt-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <Label htmlFor="brand-linked">同调品牌色</Label>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                深色模式使用与浅色模式相同的品牌色。
              </p>
            </div>

            <Switch
              id="brand-linked"
              checked={linked}
              disabled={disabled}
              onCheckedChange={(next) => onChange({ light, dark, linked: next })}
              className="mt-0.5"
            />
          </div>

          {/*
            深色在上、浅色在下，同调开关又在深色之上 —— 站主指定的顺序。
            开关一开，深色这一整块消失（而不是变灰）：变灰仍然占着位置，会让人以为
            「这里有个东西现在是禁用的」，而实际上深色此刻根本没有自己的值。
          */}
          {linked ? null : (
            <ColorField
              id="brand-dark"
              label="深色模式"
              value={dark}
              onChange={(value) => onChange({ light, dark: value, linked })}
            />
          )}

          <ColorField
            id="brand-light"
            label="浅色模式"
            value={light}
            onChange={(value) => onChange({ light: value, dark, linked })}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * 「彩虹」那一格的底色。
 *
 * 用 `conic-gradient` 画一圈色相而不是放一张图片：色卡是界面的一部分，跟着主题走，
 * 塞一张位图进来就有了两份资源要维护，而且深浅模式下还得各做一张。
 */
const RAINBOW_GRADIENT =
  "conic-gradient(from 0deg, #ff3b30, #ff9500, #ffcc00, #34c759, #007aff, #5856d6, #af52de, #ff3b30)";
