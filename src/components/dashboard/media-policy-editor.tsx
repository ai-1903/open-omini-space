"use client";

import * as React from "react";

import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  ALL_FORMATS,
  CHANNELS,
  CHANNEL_DESCRIPTIONS,
  CHANNEL_LABELS,
  MAX_MEDIA_MAX_MB,
  MIN_MEDIA_MAX_MB,
  parsePolicySettings,
  type ChannelPolicy,
  type MediaChannel,
  type MediaPolicySettings,
} from "@/lib/settings/files";
import { cn } from "@/lib/utils";

/**
 * 「设置 → 文件 → 媒体管理」的编辑器。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它不是一个通用表单
 * ══════════════════════════════════════════════════════════════════════════
 * 这一页只有**一个**设置项（`files.mediaPolicy`，值是整个策略的 JSON），而它的内容
 * 是六个通道 × 七项配置 —— 通用渲染器只会给它一个「这段 JSON 有 N 个键」的占位框。
 *
 * 更要紧的是「一键应用全部配置」那个 Toggle：打开时**其余通道的卡片整块消失**，
 * 而不是被禁用或置灰。那是站主 2026-09-12 明确要的（与「设置 → 通用 → 站点图标」
 * 里深色图标那一套同一个做法），而通用表单没有「一个开关把别的字段藏起来」这个概念
 * —— 它的 `visibleWhen` 只能藏一项，藏不了整片。
 *
 * ── 各通道**在相册下面**，而相册单独留在上面 ────────────────────────────
 * 相册既是列表的第一项，也是那个 Toggle 的**来源**（「把相册那一套应用到全部」）。
 * 把它和其余通道混在一起排，读的人会以为它只是碰巧排第一。
 */
export function MediaPolicyEditor({ value }: { value: unknown }) {
  const [draft, setDraft] = React.useState<MediaPolicySettings>(() =>
    parsePolicySettings(value),
  );

  const patchChannel = (channel: MediaChannel, patch: Partial<ChannelPolicy>) =>
    setDraft((previous) => ({
      ...previous,
      channels: {
        ...previous.channels,
        [channel]: { ...previous.channels[channel], ...patch },
      },
    }));

  const others = CHANNELS.filter((channel) => channel !== "album");

  return (
    <StructuredSettingForm
      settingKey="files.mediaPolicy"
      draft={draft}
      savedHint="保存后，下一次上传将按新规则执行；已有文件不受影响。"
    >
      <div className="space-y-6">
        <ChannelCard
          channel="album"
          policy={draft.channels.album}
          onChange={(patch) => patchChannel("album", patch)}
        />

        <div className="space-y-3 rounded-xl bg-muted/30 p-4">
          <ToggleRow
            label="一键应用全部配置"
            hint="启用后，各通道均采用「相册」的配置。各通道已有配置不会被覆盖；停用本开关即恢复。"
            checked={draft.applyAlbumToAll}
            onChange={(next) =>
              setDraft((previous) => ({ ...previous, applyAlbumToAll: next }))
            }
          />

          <ToggleRow
            label="特许从后台上传 SVG"
            hint="启用后，从后台上传时额外允许 SVG，仍会执行内容扫描。SVG 可内嵌脚本，前台上传一律拒绝。"
            checked={draft.allowSvgInAdmin}
            onChange={(next) =>
              setDraft((previous) => ({ ...previous, allowSvgInAdmin: next }))
            }
          />
        </div>

        {/*
          ⚠️ 打开时**整块消失**，不是禁用也不是置灰。

          这与「站点 → 图标」里深色那一套同一个做法：一个被覆盖的配置块留在这里、
          只是变灰，读的人仍然会以为改它有用 —— 而它此刻对行为没有任何影响。
          消失 + 上面那句说明，才是「它们还在、只是暂时不算数」的准确表达。
        */}
        {draft.applyAlbumToAll ? (
          <p className="rounded-xl bg-muted/30 px-4 py-6 text-center text-sm text-muted-foreground">
            {others.length} 个通道当前均采用「相册」的配置。
            <br />
            各通道原有配置保持不变；停用本开关即恢复。
          </p>
        ) : (
          <div className="space-y-4">
            {others.map((channel) => (
              <ChannelCard
                key={channel}
                channel={channel}
                policy={draft.channels[channel]}
                onChange={(patch) => patchChannel(channel, patch)}
              />
            ))}
          </div>
        )}
      </div>
    </StructuredSettingForm>
  );
}

/* -------------------------------------------------------------------------- */
/* 通道卡片                                                                    */
/* -------------------------------------------------------------------------- */

function ChannelCard({
  channel,
  policy,
  onChange,
}: {
  channel: MediaChannel;
  policy: ChannelPolicy;
  onChange: (patch: Partial<ChannelPolicy>) => void;
}) {
  return (
    <Card>
      <CardContent className="space-y-5">
        <div>
          <h3 className="text-sm font-medium">{CHANNEL_LABELS[channel]}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {CHANNEL_DESCRIPTIONS[channel]}
          </p>
        </div>

        <div className="space-y-3">
          <SizeField
            id={`${channel}-image-max`}
            label="图片上限"
            value={policy.imageMaxMb}
            onChange={(imageMaxMb) => onChange({ imageMaxMb })}
          />

          <FormatPicker
            legend="图片白名单"
            hint="选定后，仅所选格式可以上传。未选择任何格式时，本通道不接受图片。"
            selected={policy.imageAllow}
            onChange={(imageAllow) => onChange({ imageAllow })}
          />

          <FormatPicker
            legend="图片黑名单"
            hint="选定的格式一律拒绝，优先于白名单。未选择表示没有额外限制。"
            selected={policy.imageBlock}
            onChange={(imageBlock) => onChange({ imageBlock })}
          />
        </div>

        <div className="space-y-3 border-t border-border pt-4">
          {/*
            「这个通道收不收视频」是一个独立开关，而不是「视频白名单是否为空」的
            派生结果 —— 站长清空视频白名单时多半想说的是「暂时不收」，而一个空清单
            与「关掉这个开关」在界面上应该看起来不同。
          */}
          <label className="flex items-center justify-between gap-3">
            <span className="text-sm">允许上传视频</span>
            <Switch
              checked={policy.videoEnabled}
              onCheckedChange={(videoEnabled) => onChange({ videoEnabled })}
            />
          </label>

          {policy.videoEnabled ? (
            <div className="space-y-3">
              <SizeField
                id={`${channel}-video-max`}
                label="视频上限"
                value={policy.videoMaxMb}
                onChange={(videoMaxMb) => onChange({ videoMaxMb })}
              />

              <FormatPicker
                legend="视频白名单"
                hint="选定后，仅所选视频格式可以上传。"
                selected={policy.videoAllow}
                onChange={(videoAllow) => onChange({ videoAllow })}
              />

              <FormatPicker
                legend="视频黑名单"
                hint="选定的视频格式一律拒绝，优先于白名单。"
                selected={policy.videoBlock}
                onChange={(videoBlock) => onChange({ videoBlock })}
              />
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* 小件                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一个开关 + 它的说明。
 *
 * 说明写在开关**下面**而不是右边：这两句都不短（一个要讲清「保留各自值」，
 * 一个要讲清「前台仍然不收」），挤在右边会把开关挤到角落里。
 */
function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="space-y-1.5">
      <label className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">{label}</span>
        <Switch checked={checked} onCheckedChange={onChange} />
      </label>
      <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
    </div>
  );
}

/**
 * 大小上限。
 *
 * ⚠️ 空输入不写回 0：`Number("")` 是 0，而 0 MB 会让那一档的上传**永远失败** ——
 * 一次清空输入框的动作就会静默地把这个通道废掉。所以空值时保持原值，等站长填。
 */
function SizeField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}（MB）
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min={MIN_MEDIA_MAX_MB}
        max={MAX_MEDIA_MAX_MB}
        /*
          ⚠️ `step="any"`，**不要给它一个数字**。

          数字输入框的「有效值」是一个网格：`min + n × step`。而这个框的 `min` 是
          0.1（`MIN_MEDIA_MAX_MB`），于是网格整体偏了半格 —— 合法值落在 0.1、0.2、
          …… 1.0、1.1 上，而**整数要恰好落在网格上需要浮点精确整除**，6 就不行。
          填 6 会被浏览器拒掉，报出来的是一句让人摸不着头脑的
          「两个最接近的有效值为 5.6 和 6.1」。

          这一处 2026-09-12 撞过一次，当时的修法是「让 `step` 与 `min` 同源」——
          **那没修到根上**：把 `min` 也当成步进的基准，正是网格偏位的来源。
          正确做法是不参与这个网格：边界由 `min` / `max` 管（它们和 `step` 是两套
          校验），而「这个数到底行不行」最终由服务端的 `clampMb()` 说了算。

          `step="any"` 下输入框两侧的上下箭头步进是 1，正好是这里最常用的粒度。
        */
        step="any"
        value={String(value)}
        className="max-w-40"
        onChange={(event) => {
          const next = Number(event.target.value);
          if (event.target.value.trim() === "" || !Number.isFinite(next)) return;
          onChange(next);
        }}
      />
    </div>
  );
}

/**
 * 一组格式的勾选框。
 *
 * 候选来自 `ALL_FORMATS`（含 SVG）—— **黑名单尤其需要完整的候选**：一个选不到的
 * 格式就是禁不掉的格式。
 */
function FormatPicker({
  legend,
  hint,
  selected,
  onChange,
}: {
  legend: string;
  hint: string;
  selected: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const toggle = (mime: string) => {
    onChange(
      selected.includes(mime)
        ? selected.filter((item) => item !== mime)
        : [...selected, mime],
    );
  };

  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {ALL_FORMATS.map((format) => {
          const on = selected.includes(format.value);

          return (
            <button
              key={format.value}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(format.value)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs transition-colors",
                on
                  ? "border-foreground/30 bg-foreground text-background"
                  : "border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              {format.label}
            </button>
          );
        })}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
    </fieldset>
  );
}
