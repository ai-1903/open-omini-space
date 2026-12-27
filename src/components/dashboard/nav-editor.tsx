"use client";

import Link from "next/link";
import * as React from "react";

import { NavBehaviorPreview } from "@/components/dashboard/nav-behavior-preview";
import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { SocialIcon } from "@/components/social-links";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  NAV_BEHAVIORS,
  socialEntryLabel,
  type Nav,
  type NavLink,
  type Social,
  type SocialPlatform,
} from "@/lib/settings/chrome";
import { parseNav } from "@/lib/validation/nav";

/**
 * 导航栏编辑器。
 *
 * 三件事：链接、滚动行为、以及顶栏右侧挑哪一个社交项。
 *
 * ── 社交项的下拉只列出已配置的 ──────────────────────────────────────────
 * 它读的是「社交链接」那一页的设置，而不是自己再存一份地址。所以这里的选择项只有
 * 已经配好的那些；一个都没配时给出去那边的入口，而不是摆一个空下拉。
 *
 * ── 默认不显示 ──────────────────────────────────────────────────────────
 * `headerSocial` 默认 `null`。原先顶栏那个 GitHub 按钮是硬编码的，迁移之后不再
 * 默认占着位置 —— 它的地址已经作为一项存进了社交列表，要不要摆到顶栏由这里决定。
 */
export function NavEditor({
  value,
  social,
}: {
  value: unknown;
  social: Social;
}) {
  const [draft, setDraft] = React.useState<Nav>(() => parseNav(value));

  const set = <K extends keyof Nav>(key: K, next: Nav[K]) =>
    setDraft((previous) => ({ ...previous, [key]: next }));

  /*
   * Base UI 的 Select 不接受 `null` 作为选项值，所以「不显示」需要一个哨兵值。
   * 它刻意长得不像任何合法的 platform，以免真被当成一个平台写进配置。
   */
  const NONE = "__none__";

  const socialOptions = [
    { value: NONE, label: "不显示" },
    ...social.map((entry) => ({
      value: entry.platform,
      label: socialEntryLabel(entry),
    })),
  ];

  const selected = draft.headerSocial;
  // 引用悬空：这里指向的平台已经不在社交列表里了（那一项被删掉或改了平台）。
  // 渲染时会退化成「不显示」，但让人在后台看见原因比默默消失好。
  const dangling = selected !== null && !social.some((e) => e.platform === selected);

  const previewEntry = social.find((entry) => entry.platform === selected);

  return (
    <StructuredSettingForm
      settingKey="appearance.nav"
      draft={draft}
      savedHint="公开页面的顶栏将立即更新。"
    >
      <Card>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="nav-behavior">滚动行为</Label>
            <Select
              value={draft.behavior}
              onValueChange={(next) =>
                set("behavior", (next ?? "sticky") as Nav["behavior"])
              }
              // `items` 是收起态显示中文标签的必要条件：Base UI 从已渲染的
              // `SelectItem` 上取标签，而弹出层要打开才挂载。少了它，触发器会
              // 退回打印原始值（"sticky"）。
              items={NAV_BEHAVIORS.map(({ id, label }) => ({
                value: id,
                label,
              }))}
            >
              <SelectTrigger id="nav-behavior" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {NAV_BEHAVIORS.map((behavior) => (
                  <SelectItem key={behavior.id} value={behavior.id}>
                    {behavior.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {/*
              示意图跟着 `draft.behavior` 走，所以换下拉框时它立刻变 —— 不用保存，
              也不用去前台刷新看。它自带一行图注（行为名 + 说明），原先这里那句单独的
              说明文字因此并了进去，免得同一句话说两遍。
            */}
            <NavBehaviorPreview behavior={draft.behavior} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="nav-header-social">顶栏社交入口</Label>
            <Select
              value={selected ?? NONE}
              onValueChange={(next) =>
                set(
                  "headerSocial",
                  !next || next === NONE ? null : (next as SocialPlatform),
                )
              }
              items={socialOptions}
            >
              <SelectTrigger id="nav-header-social" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {socialOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {social.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                尚未配置任何社交链接。前往{" "}
                <Link
                  href="/dashboard/settings/appearance/layout"
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  社交链接
                </Link>{" "}
                添加一项后方可选择。
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                选项来自「社交链接」中已配置的项目。
              </p>
            )}

            {dangling ? (
              <p className="text-xs text-destructive">
                原先所选的社交项已不在社交列表中；保存后，顶栏将不呈现任何社交入口。
              </p>
            ) : null}

            {previewEntry ? (
              <div className="flex items-center gap-2 rounded-lg bg-muted/40 px-3 py-2">
                <span className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground">
                  <SocialIcon entry={previewEntry} className="size-4" />
                </span>
                <span className="text-xs text-muted-foreground">
                  顶栏右侧将呈现此图标；点击后跳转至{" "}
                  <span className="font-mono">{previewEntry.href}</span>
                </span>
              </div>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label>导航链接</Label>
            <p className="text-xs text-muted-foreground">
              指向首页内位置时，须使用带斜杠的路径。
            </p>

            <RepeatableList
              items={draft.links}
              onChange={(links) => set("links", links)}
              max={8}
              addLabel="添加导航链接"
              emptyLabel="尚未添加导航链接。"
              labelOf={(link, index) =>
                link.label.trim() === "" ? `第 ${index + 1} 项` : link.label
              }
              createItem={() => ({ label: "", href: "" }) satisfies NavLink}
              renderItem={(link, index) => (
                <div className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_1fr]">
                  <div className="space-y-1.5">
                    <Label htmlFor={`nav-link-label-${index}`} className="sr-only">
                      导航名称
                    </Label>
                    <Input
                      id={`nav-link-label-${index}`}
                      value={link.label}
                      onChange={(event) =>
                        set(
                          "links",
                          draft.links.map((current, i) =>
                            i === index
                              ? { ...current, label: event.target.value }
                              : current,
                          ),
                        )
                      }
                      placeholder="名称"
                      className="text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`nav-link-href-${index}`} className="sr-only">
                      导航地址
                    </Label>
                    <Input
                      id={`nav-link-href-${index}`}
                      value={link.href}
                      onChange={(event) =>
                        set(
                          "links",
                          draft.links.map((current, i) =>
                            i === index
                              ? { ...current, href: event.target.value }
                              : current,
                          ),
                        )
                      }
                      placeholder="/posts 或 /#gallery"
                      className="font-mono text-sm"
                    />
                  </div>
                </div>
              )}
            />
          </div>
        </CardContent>
      </Card>
    </StructuredSettingForm>
  );
}
