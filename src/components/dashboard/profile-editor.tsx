"use client";

import * as React from "react";

import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { ProfileCard } from "@/components/site/profile-card";
import { Card, CardContent } from "@/components/ui/card";
import { ImageField } from "@/components/ui/image-field";
import { InlineMultiPicker } from "@/components/ui/inline-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { TimezoneField } from "@/components/ui/timezone-field";
import type { SocialEntry } from "@/lib/settings/chrome";
import {
  INDICATOR_TONES,
  MAX_PROFILE_BIO_LENGTH,
  MAX_PROFILE_LINKS,
  MAX_PROFILE_NAME_LENGTH,
  type IndicatorTone,
  type ProfileLink,
  type SiteProfile,
} from "@/lib/settings/profile";
import { parseProfile } from "@/lib/validation/profile";

/**
 * 「外观 → 首页屏幕 → 站长」的编辑器。
 *
 * ── 预览用的就是首页那一张名片 ──────────────────────────────────────────
 * `<ProfileCard preview>` 是**同一个组件**，不是照着重画的一份。Hero 那边已经证明了
 * 这条路的必要性：抄出来的预览迟早会在某个字段上与真页面对不上，而那种偏差要刚好改到
 * 那一项才看得见。
 *
 * 预览跟着本地草稿走 —— 换指示灯颜色、改名字，预览立刻变，不用保存、也不用去前台刷新。
 *
 * ── 「一键应用社交链接」隐藏的是哪一半 ──────────────────────────────────
 * 打开时手写的那份清单整块消失，换成从站点社交链接里勾选。不是「两个都显示、以某一
 * 个为准」：那样站主会同时看到两份互相矛盾的清单，而其中一份是死的。
 */
export function ProfileEditor({
  value,
  social,
  serverZone,
}: {
  value: unknown;
  /** 站点的社交链接清单。「一键应用」时从里面挑。 */
  social: readonly SocialEntry[];
  /** 服务器时区，给时区字段的提示用。 */
  serverZone: string;
}) {
  const [draft, setDraft] = React.useState<SiteProfile>(() =>
    parseProfile(value),
  );

  const set = <K extends keyof SiteProfile>(key: K, next: SiteProfile[K]) =>
    setDraft((previous) => ({ ...previous, [key]: next }));

  const useSocial = draft.links.useSocial;

  /*
    改手写清单里的第 `n` 条。

    `RepeatableList` 的 `renderItem` 只给 `(item, index)`，改动要经由
    `onChange` 送回整个数组 —— 这样「一份数据一个来源」在类型上就是成立的：列表
    组件自己不留副本。
  */
  const updateLink = (index: number, next: ProfileLink) =>
    set("links", {
      ...draft.links,
      custom: draft.links.custom.map((item, i) => (i === index ? next : item)),
    });

  return (
    <div className="space-y-8">
      {/* ── 预览 ───────────────────────────────────────────────────────── */}
      <section className="space-y-3">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          当前效果
        </h2>
        {/*
          预览外面套一层卡片：名片本身没有边框（它在首页是直接铺在版心上的），
          不圈起来会与下面的表单糊成一片，看不出哪一块是「效果」。
        */}
        <Card>
          <CardContent>
            <ProfileCard profile={draft} social={[...social]} preview />
          </CardContent>
        </Card>
      </section>

      <StructuredSettingForm
        settingKey="appearance.profile"
        draft={draft}
        savedHint="首页的名片将立即更新。"
      >
        <Card>
          <CardContent className="space-y-6">
            {/* ── 身份 ─────────────────────────────────────────────── */}
            <ImageField
              id="profile-avatar"
              label="头像"
              hint="留空时不显示头像。"
              value={draft.avatar}
              onChange={(next) => set("avatar", next)}
            />

            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="profile-name">站长名</Label>
                <Input
                  id="profile-name"
                  value={draft.name}
                  maxLength={MAX_PROFILE_NAME_LENGTH}
                  onChange={(event) => set("name", event.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="profile-handle">@ID</Label>
                <Input
                  id="profile-handle"
                  value={draft.handle}
                  maxLength={MAX_PROFILE_NAME_LENGTH}
                  onChange={(event) => set("handle", event.target.value)}
                  className="text-sm"
                />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  留空时不显示。
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="profile-bio">签名</Label>
              <Textarea
                id="profile-bio"
                rows={3}
                value={draft.bio}
                maxLength={MAX_PROFILE_BIO_LENGTH}
                onChange={(event) => set("bio", event.target.value)}
              />
            </div>

            {/* ── 所在地与在做的事 ─────────────────────────────────── */}
            <TimezoneField
              id="profile-timezone"
              label="站长所在时区"
              hint="显示为 GMT+8 形式的偏移标签。与站点时区相互独立：站点时区决定时间的呈现方式，本项说明站长所在位置。"
              value={draft.timeZone}
              serverZone={serverZone}
              onChange={(next) => set("timeZone", next)}
            />

            <div className="space-y-2">
              <Label htmlFor="profile-working-on">Working on</Label>
              <Input
                id="profile-working-on"
                value={draft.workingOn}
                maxLength={120}
                onChange={(event) => set("workingOn", event.target.value)}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                留空时不显示。
              </p>
            </div>

            {/* ── 指示灯 ───────────────────────────────────────────── */}
            <div className="grid gap-5 sm:grid-cols-[10rem_1fr]">
              <div className="space-y-2">
                <Label htmlFor="profile-tone">指示灯</Label>
                <Select
                  value={draft.indicator.tone}
                  onValueChange={(next) =>
                    set("indicator", {
                      ...draft.indicator,
                      tone: (next ?? "green") as IndicatorTone,
                    })
                  }
                  items={INDICATOR_TONES.map(({ id, label }) => ({
                    value: id,
                    label,
                  }))}
                >
                  <SelectTrigger id="profile-tone" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INDICATOR_TONES.map((tone) => (
                      <SelectItem key={tone.id} value={tone.id}>
                        {tone.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="profile-tone-text">指示灯文字</Label>
                <Input
                  id="profile-tone-text"
                  value={draft.indicator.text}
                  maxLength={80}
                  onChange={(event) =>
                    set("indicator", {
                      ...draft.indicator,
                      text: event.target.value,
                    })
                  }
                />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  留空时不显示指示灯。
                </p>
              </div>
            </div>

            {/* ── 链接 ─────────────────────────────────────────────── */}
            <div className="space-y-4 border-t border-border pt-6">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <Label htmlFor="profile-use-social">
                    使用站点的社交链接
                  </Label>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    启用后可从「通用 → 社交链接」中挑选，无需重新填写地址。
                  </p>
                </div>
                <Switch
                  id="profile-use-social"
                  checked={useSocial}
                  onCheckedChange={(next) =>
                    set("links", { ...draft.links, useSocial: next })
                  }
                />
              </div>

              {useSocial ? (
                <SocialPicker
                  social={social}
                  selected={draft.links.social}
                  onChange={(next) =>
                    set("links", { ...draft.links, social: next })
                  }
                />
              ) : (
                <RepeatableList<ProfileLink>
                  items={draft.links.custom}
                  onChange={(next) =>
                    set("links", { ...draft.links, custom: next })
                  }
                  createItem={() => ({ label: "", href: "", note: "" })}
                  labelOf={(item, index) =>
                    item.label.trim() === "" ? `链接 ${index + 1}` : item.label
                  }
                  addLabel="添加链接"
                  emptyLabel="尚未添加链接。"
                  max={MAX_PROFILE_LINKS}
                  renderItem={(item, index) => (
                    <div className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Input
                          value={item.label}
                          placeholder="显示名称"
                          onChange={(event) =>
                            updateLink(index, {
                              ...item,
                              label: event.target.value,
                            })
                          }
                        />
                        <Input
                          value={item.href}
                          placeholder="/rss.xml 或 https://…"
                          onChange={(event) =>
                            updateLink(index, {
                              ...item,
                              href: event.target.value,
                            })
                          }
                          className="font-mono text-sm"
                        />
                      </div>
                      <Input
                        value={item.note}
                        placeholder="悬停提示，可留空"
                        onChange={(event) =>
                          updateLink(index, {
                            ...item,
                            note: event.target.value,
                          })
                        }
                        className="text-xs"
                      />
                    </div>
                  )}
                />
              )}
            </div>
          </CardContent>
        </Card>
      </StructuredSettingForm>
    </div>
  );
}

/**
 * 从站点的社交链接里挑几个显示。
 *
 * 用复选框而不是 `checkbox-list` 那个通用控件：那个控件服务于「注册表驱动 + 数据库
 * 提供选项」的场景（值随表单提交），而这里是草稿式保存、选项来自一个已经传下来的
 * 数组。硬套过去要为一个不需要的能力付出一层间接。
 */
function SocialPicker({
  social,
  selected,
  onChange,
}: {
  social: readonly SocialEntry[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
}) {
  if (social.length === 0) {
    return (
      <p className="rounded-lg bg-muted/30 px-3 py-6 text-center text-xs text-muted-foreground">
        尚未配置社交链接。可先到「通用 → 社交链接」添加。
      </p>
    );
  }

  return (
    <InlineMultiPicker
      ariaLabel="显示哪些社交链接"
      caption="显示哪些"
      options={social.map((entry) => ({
        value: entry.platform,
        label: entry.label || entry.href,
        description: entry.platform,
      }))}
      values={selected}
      onChange={onChange}
    />
  );
}
