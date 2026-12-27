"use client";

import * as React from "react";

import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { Card, CardContent } from "@/components/ui/card";
import { ImageField } from "@/components/ui/image-field";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  ICON_SCHEMES,
  ICON_SLOTS,
  type IconScheme,
  type IconSlot,
  type SiteIcons as SiteIconsConfig,
} from "@/lib/settings/chrome";
import { parseSiteIcons } from "@/lib/validation/site-icons";

/**
 * 「通用 → 站点图标」的编辑器。
 *
 * 两页卡片，按配色分组而不是排成一张 3×2 的表格。分组是这里唯一有意义的维度：用户
 * 脑子里问的是「深色下长什么样」，而不是「第二行第三列是什么」—— 按配色切开之后，
 * 每个分组自己就是一整套完整的站点外观。
 *
 * 没有实时示意图。`HeroEditor` 有一块是因为 Hero 有形态、媒体、底色三层组合，光看
 * 表单字段想不出结果长什么样；而一个 24px 的图标摆在站名旁边，`ImageField` 里那个
 * 缩略图已经把它说清楚了，再画一个假页头只是把同样的事情换个地方说一遍。
 */
export function SiteIconEditor({
  value,
  hint,
}: {
  value: unknown;
  /**
   * 「支持哪几种格式、单个文件多大」那一句，由服务端按当前设置算好。
   *
   * ⚠️ 它**不是**写在这里的字面量。这一处从前写死「不超过 1 MB」，而站长把上限
   * 改掉之后界面还在说旧数字 —— 那不是文案旧了，是界面在说一句与事实相反的话。
   * `null` 表示这一页没拿到（见 `page.tsx` 的 `NEEDS_UPLOAD_HINTS`）。
   *
   * ⚠️ 它**可选**，是因为初始化向导（`components/setup/oobe-wizard.tsx`）也渲染这个
   * 组件，而那条链路上拿不到设置页的 context。不传时那句说明**不显示** ——
   * 这是有意的：显示一句写死的旧上限，比暂时没有那句话糟糕得多。
   * 要给它补上，得让向导自己把这份数据读出来递下来，而不是在这里退回到字面量。
   */
  hint?: string | null;
}) {
  const [draft, setDraft] = React.useState<SiteIconsConfig>(() =>
    parseSiteIcons(value),
  );

  const setSlot = (scheme: IconScheme, slot: IconSlot, next: string) =>
    setDraft((previous) => ({
      ...previous,
      [scheme]: { ...previous[scheme], [slot]: next },
    }));

  return (
    <StructuredSettingForm
      settingKey="site.icons"
      draft={draft}
      savedHint="保存后立即生效。"
    >
      <div className="space-y-8">
        {ICON_SCHEMES.map((scheme) => {
          /*
            同步打开时深色那三个上传位整块消失。不是禁用、也不是置灰 —— 它们的位置
            完全由上面那个开关的结果决定，留着一个看得见却填了不生效的输入框，比不留
            更让人困惑。
          */
          const synced = scheme.id === "dark" && draft.darkFollowsLight;

          return (
            <section key={scheme.id} className="space-y-3">
              <div>
                <h2 className="text-sm font-medium">{scheme.label}</h2>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {scheme.hint}
                </p>
              </div>

              <Card>
                <CardContent className="space-y-6">
                  {scheme.id === "dark" ? (
                    <SyncToggle
                      checked={draft.darkFollowsLight}
                      onChange={(next) =>
                        setDraft((previous) => ({
                          ...previous,
                          darkFollowsLight: next,
                        }))
                      }
                    />
                  ) : null}

                  {synced ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      停用本开关即可为深色模式单独设置。
                    </p>
                  ) : (
                    ICON_SLOTS.map((slot) => (
                      <ImageField
                        key={slot.id}
                        kind="icon"
                        id={`icon-${scheme.id}-${slot.id}`}
                        label={slot.label}
                        hint={slot.hint}
                        value={draft[scheme.id][slot.id]}
                        onChange={(next) => setSlot(scheme.id, slot.id, next)}
                      />
                    ))
                  )}
                </CardContent>
              </Card>
            </section>
          );
        })}

        <p className="text-xs leading-relaxed text-muted-foreground">
          {hint ? `${hint} ` : ""}
          SVG 应携带
          <code className="mx-1 font-mono">viewBox</code>
          属性。
        </p>

        <p className="text-xs leading-relaxed text-muted-foreground">
          所有位置均留空时，站点将退回默认外观。
        </p>
      </div>
    </StructuredSettingForm>
  );
}

/**
 * 深色模式那一页顶部的开关。
 *
 * 位置在深色那三个上传位**之上**，因为它说的是「下面那三个要不要存在」。放在下面
 * 或者放到页面底部，读者会先看到三个输入框、再去想它们是什么意思。
 *
 * 这个开关不进表单的 `name=` 体系 —— 整份草稿由 `StructuredSettingForm` 序列化提交，
 * 开关只是改 `draft` 里的一个字段。
 */
function SyncToggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border pb-6">
      <div className="min-w-0">
        <Label htmlFor="icon-sync-dark">同步到浅色模式</Label>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          深色模式直接使用浅色模式的整套图标；已填写的深色图标将保留。
        </p>
      </div>

      <Switch
        id="icon-sync-dark"
        checked={checked}
        onCheckedChange={onChange}
        className="mt-0.5"
      />
    </div>
  );
}
