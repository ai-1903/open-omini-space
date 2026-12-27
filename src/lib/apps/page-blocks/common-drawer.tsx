"use client";

import * as React from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

import type {
  PageBlockCommon,
  PageBlockSpacing,
  PageBlockWidth,
} from "./contract";

const WIDTH_OPTIONS: readonly {
  value: PageBlockWidth;
  label: string;
  desc: string;
  barWidth: string;
  fullBleed?: boolean;
}[] = [
  { value: "compact", label: "紧凑", desc: "48rem 阅读窄幅", barWidth: "48%" },
  { value: "regular", label: "常规（默认）", desc: "60.5rem 标准版心", barWidth: "68%" },
  { value: "wide", label: "更宽", desc: "80rem 宽屏容器", barWidth: "84%" },
  { value: "full", label: "通栏", desc: "铺满视口全宽", barWidth: "100%", fullBleed: true },
];

const SPACING_OPTIONS: readonly { value: PageBlockSpacing; label: string }[] = [
  { value: "none", label: "无" },
  { value: "compact", label: "紧凑" },
  { value: "regular", label: "常规" },
  { value: "relaxed", label: "宽松" },
];

/**
 * 块通用设置抽屉（由块右键菜单「编辑」或移动端「⋯ / 编辑」打开）。
 *
 * 严格遵循设计定稿 g1-a：2×2 可视化宽度档位、上下间距分段控件、块备注名与锚点 ID。
 * `binding` 字段在数据层保留透传，本批不在抽屉界面渲染。
 */
export function BlockCommonDrawer({
  open,
  onOpenChange,
  blockTitle,
  common,
  defaultWidth = "regular",
  pageShowsToc = false,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  blockTitle: string;
  common: PageBlockCommon | undefined;
  defaultWidth?: PageBlockWidth;
  pageShowsToc?: boolean;
  onChange: (next: PageBlockCommon) => void;
}) {
  const width: PageBlockWidth = common?.width ?? defaultWidth;
  const spacing: PageBlockSpacing = common?.spacing ?? "regular";
  const label = common?.label ?? "";
  const anchor = common?.anchor ?? "";
  const showToc = common?.showToc ?? true;

  function patch(partial: Partial<PageBlockCommon>): void {
    onChange({
      ...common,
      ...partial,
    });
  }

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="块通用设置"
      description={blockTitle}
      className="max-w-sm"
    >
      <div className="space-y-6">
        <div className="space-y-2">
          <Label>宽度档位</Label>
          <div
            role="radiogroup"
            aria-label="宽度档位"
            className="grid grid-cols-2 gap-2"
          >
            {WIDTH_OPTIONS.map((option) => {
              const selected = width === option.value;

              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => patch({ width: option.value })}
                  className={cn(
                    "rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected
                      ? "border-foreground bg-muted/40 ring-1 ring-foreground"
                      : "border-border/70 bg-card hover:border-foreground/40",
                  )}
                >
                  <div
                    className={cn(
                      "mb-2 flex h-4 items-center justify-center rounded bg-muted",
                      option.fullBleed ? "px-0" : "px-1.5",
                    )}
                    aria-hidden
                  >
                    <span
                      className={cn(
                        "h-2 bg-foreground",
                        option.fullBleed ? "rounded-[3px]" : "rounded-[2px]",
                      )}
                      style={{ width: option.barWidth }}
                    />
                  </div>
                  <span className="block text-xs font-semibold text-foreground">
                    {option.label}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    {option.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="block-common-spacing">上下间距</Label>
          <Select
            value={spacing}
            items={SPACING_OPTIONS}
            onValueChange={(next) => {
              if (next) patch({ spacing: next as PageBlockSpacing });
            }}
          >
            <SelectTrigger id="block-common-spacing" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SPACING_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            控制当前块与相邻区块之间的垂直留白；通栏衔接时可选「无」。
          </p>
        </div>

        {pageShowsToc ? (
          <div className="flex items-start justify-between gap-3 rounded-lg border border-border/70 bg-muted/20 p-3">
            <div className="space-y-1">
              <Label htmlFor="block-common-show-toc" className="cursor-pointer">
                在此块显示目录
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">
                关闭后，主内容滚动经过该块时右侧目录会渐变隐藏，离开后恢复。
              </p>
            </div>
            <Switch
              id="block-common-show-toc"
              checked={showToc}
              onCheckedChange={(checked) => patch({ showToc: checked })}
            />
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="block-common-label">块备注名</Label>
          <Input
            id="block-common-label"
            value={label}
            maxLength={40}
            placeholder="例如：首页精选摄影"
            onChange={(event) => patch({ label: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            仅在后台折叠栏显示，便于区分多个同类块。
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="block-common-anchor">自定义锚点 ID</Label>
          <Input
            id="block-common-anchor"
            value={anchor}
            maxLength={64}
            placeholder="例如：featured-photos"
            onChange={(event) => patch({ anchor: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            字母开头，仅含字母、数字、连字符或下划线；可用于页面内 #锚点 跳转。
          </p>
        </div>
      </div>
    </SideDrawer>
  );
}
