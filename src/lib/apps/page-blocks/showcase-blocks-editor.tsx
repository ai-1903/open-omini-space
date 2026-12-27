"use client";

import * as React from "react";

import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { ImagePickerField } from "@/components/media/image-picker-field";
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

import {
  newBlockId,
  newItemId,
  type PageBannerBlock,
  type PageCtaButton,
  type PageMarqueeBlock,
  type PageMarqueeItem,
  type PageShowcaseStripBlock,
  type PageShowcaseStripItem,
} from "./contract";

/* 空块构造                                                                     */

export function emptyBannerBlock(): PageBannerBlock {
  return {
    id: newBlockId(),
    type: "banner",
    backgroundMode: "gradient",
    image: "",
    gradient: "",
    overlayOpacity: 45,
    eyebrow: "",
    title: "",
    description: "",
    buttons: [],
    common: { width: "full" },
  };
}

export function emptyMarqueeBlock(): PageMarqueeBlock {
  return {
    id: newBlockId(),
    type: "marquee",
    direction: "left",
    speed: "normal",
    pauseOnHover: true,
    items: [],
    common: { width: "full" },
  };
}

export function emptyShowcaseStripBlock(): PageShowcaseStripBlock {
  return {
    id: newBlockId(),
    type: "showcaseStrip",
    title: "",
    subtitle: "",
    aspect: "landscape",
    items: [],
    common: { width: "full" },
  };
}

/* 1. 通栏视觉横幅（Banner）                                                     */

const BANNER_BG_MODES: readonly {
  value: PageBannerBlock["backgroundMode"];
  label: string;
}[] = [
  { value: "gradient", label: "渐变" },
  { value: "image", label: "背景图片" },
  { value: "surface", label: "主题表面" },
];

const BUTTON_VARIANTS: readonly {
  value: PageCtaButton["variant"];
  label: string;
}[] = [
  { value: "primary", label: "主按钮" },
  { value: "secondary", label: "次按钮" },
];

function emptyBannerButton(): PageCtaButton {
  return { id: newItemId(), label: "", href: "", variant: "primary" };
}

export function BannerBlockEditor({
  block,
  onChange,
}: {
  block: PageBannerBlock;
  onChange: (next: PageBannerBlock) => void;
}) {
  function setButtons(buttons: PageCtaButton[]): void {
    onChange({ ...block, buttons });
  }

  function updateButton(index: number, patch: Partial<PageCtaButton>): void {
    setButtons(
      block.buttons.map((b, i) => (i === index ? { ...b, ...patch } : b)),
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>背景模式</Label>
          <Select
            value={block.backgroundMode}
            items={BANNER_BG_MODES}
            onValueChange={(next) => {
              if (next) {
                onChange({
                  ...block,
                  backgroundMode: next as PageBannerBlock["backgroundMode"],
                });
              }
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BANNER_BG_MODES.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {block.backgroundMode === "image" ? (
          <div className="space-y-1">
            <Label>暗色遮罩强度（0–90%）</Label>
            <Input
              type="number"
              min={0}
              max={90}
              value={block.overlayOpacity}
              onChange={(e) =>
                onChange({
                  ...block,
                  overlayOpacity: Math.max(
                    0,
                    Math.min(90, Number(e.target.value) || 0),
                  ),
                })
              }
            />
          </div>
        ) : null}
      </div>

      {block.backgroundMode === "image" ? (
        <ImagePickerField
          id={`banner-img-${block.id}`}
          label="横幅背景图"
          value={block.image}
          onChange={(image) => onChange({ ...block, image })}
          kind="image"
        />
      ) : null}

      {block.backgroundMode === "gradient" ? (
        <div className="space-y-1">
          <Label>CSS 渐变表达式</Label>
          <Input
            value={block.gradient}
            maxLength={300}
            placeholder="留空则使用默认深色主题渐变，或填入 linear-gradient(...)"
            onChange={(e) => onChange({ ...block, gradient: e.target.value })}
          />
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label>眉标</Label>
          <Input
            value={block.eyebrow}
            maxLength={60}
            placeholder="例如：SPECIAL FEATURE"
            onChange={(e) => onChange({ ...block, eyebrow: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label>主标题</Label>
          <Input
            value={block.title}
            maxLength={120}
            placeholder="横幅标题"
            onChange={(e) => onChange({ ...block, title: e.target.value })}
          />
        </div>
      </div>

      <div className="space-y-1">
        <Label>描述文案</Label>
        <Textarea
          rows={2}
          value={block.description}
          maxLength={400}
          placeholder="简要说明文案"
          onChange={(e) => onChange({ ...block, description: e.target.value })}
        />
      </div>

      <RepeatableList
        items={block.buttons}
        onChange={setButtons}
        createItem={emptyBannerButton}
        max={2}
        addLabel="添加行动按钮"
        emptyLabel="可选添加最多 2 个行动按钮。"
        labelOf={(b, idx) => b.label.trim() || `按钮 ${idx + 1}`}
        renderItem={(btn, idx) => (
          <div className="space-y-2.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>按钮文案</Label>
                <Input
                  value={btn.label}
                  maxLength={40}
                  placeholder="例如：浏览归档"
                  onChange={(e) =>
                    updateButton(idx, { label: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>跳转地址</Label>
                <Input
                  value={btn.href}
                  maxLength={500}
                  placeholder="/posts 或 https://..."
                  onChange={(e) => updateButton(idx, { href: e.target.value })}
                />
              </div>
            </div>
            <div className="max-w-xs space-y-1.5">
              <Label>按钮样式</Label>
              <Select
                value={btn.variant}
                items={BUTTON_VARIANTS}
                onValueChange={(next) => {
                  if (next) {
                    updateButton(idx, {
                      variant: next as PageCtaButton["variant"],
                    });
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BUTTON_VARIANTS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}
      />
    </div>
  );
}

/* 2. 通栏滚动展示带（Marquee）                                                  */

const MARQUEE_DIRS: readonly { value: PageMarqueeBlock["direction"]; label: string }[] = [
  { value: "left", label: "向左滚动" },
  { value: "right", label: "向右滚动" },
];

const MARQUEE_SPEEDS: readonly { value: PageMarqueeBlock["speed"]; label: string }[] = [
  { value: "slow", label: "慢速" },
  { value: "normal", label: "常规" },
  { value: "fast", label: "快速" },
];

function emptyMarqueeItem(): PageMarqueeItem {
  return { id: newItemId(), label: "", icon: "", image: "", href: "" };
}

export function MarqueeBlockEditor({
  block,
  onChange,
}: {
  block: PageMarqueeBlock;
  onChange: (next: PageMarqueeBlock) => void;
}) {
  function setItems(items: PageMarqueeItem[]): void {
    onChange({ ...block, items });
  }

  function updateItem(index: number, patch: Partial<PageMarqueeItem>): void {
    setItems(
      block.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>滚动方向</Label>
          <Select
            value={block.direction}
            items={MARQUEE_DIRS}
            onValueChange={(next) => {
              if (next) {
                onChange({
                  ...block,
                  direction: next as PageMarqueeBlock["direction"],
                });
              }
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MARQUEE_DIRS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>滚动速度</Label>
          <Select
            value={block.speed}
            items={MARQUEE_SPEEDS}
            onValueChange={(next) => {
              if (next) {
                onChange({ ...block, speed: next as PageMarqueeBlock["speed"] });
              }
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MARQUEE_SPEEDS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs text-foreground">
        <Switch
          checked={block.pauseOnHover}
          onCheckedChange={(pauseOnHover) =>
            onChange({ ...block, pauseOnHover })
          }
        />
        <span>鼠标悬停时暂停滚动</span>
      </label>

      <RepeatableList
        items={block.items}
        onChange={setItems}
        createItem={emptyMarqueeItem}
        max={40}
        addLabel="添加展示项"
        emptyLabel="尚未添加滚动条目。"
        labelOf={(item, idx) => item.label.trim() || `条目 ${idx + 1}`}
        renderItem={(item, idx) => (
          <div className="space-y-2.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>文本</Label>
                <Input
                  value={item.label}
                  maxLength={60}
                  placeholder="例如：胶片摄影"
                  onChange={(e) => updateItem(idx, { label: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>链接（可选）</Label>
                <Input
                  value={item.href}
                  maxLength={500}
                  placeholder="/gallery 或 https://..."
                  onChange={(e) => updateItem(idx, { href: e.target.value })}
                />
              </div>
            </div>
            <ImagePickerField
              id={`marquee-img-${block.id}-${item.id}`}
              label="小图标 / 缩略图（可选）"
              value={item.image}
              onChange={(image) => updateItem(idx, { image })}
              kind="icon"
            />
          </div>
        )}
      />
    </div>
  );
}

/* 3. 通栏横向画廊（ShowcaseStrip）                                              */

const STRIP_ASPECTS: readonly {
  value: PageShowcaseStripBlock["aspect"];
  label: string;
}[] = [
  { value: "landscape", label: "横图 4:3" },
  { value: "square", label: "方图 1:1" },
  { value: "portrait", label: "竖图 3:4" },
];

function emptyShowcaseItem(): PageShowcaseStripItem {
  return { id: newItemId(), image: "", title: "", subtitle: "", href: "" };
}

export function ShowcaseStripBlockEditor({
  block,
  onChange,
}: {
  block: PageShowcaseStripBlock;
  onChange: (next: PageShowcaseStripBlock) => void;
}) {
  function setItems(items: PageShowcaseStripItem[]): void {
    onChange({ ...block, items });
  }

  function updateItem(
    index: number,
    patch: Partial<PageShowcaseStripItem>,
  ): void {
    setItems(
      block.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label>画廊标题（可选）</Label>
          <Input
            value={block.title}
            maxLength={80}
            placeholder="例如：近期胶片与旅行记录"
            onChange={(e) => onChange({ ...block, title: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label>卡片比例</Label>
          <Select
            value={block.aspect}
            items={STRIP_ASPECTS}
            onValueChange={(next) => {
              if (next) {
                onChange({
                  ...block,
                  aspect: next as PageShowcaseStripBlock["aspect"],
                });
              }
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STRIP_ASPECTS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1">
        <Label>副说明（可选）</Label>
        <Input
          value={block.subtitle}
          maxLength={160}
          placeholder="显示在标题下方"
          onChange={(e) => onChange({ ...block, subtitle: e.target.value })}
        />
      </div>

      <RepeatableList
        items={block.items}
        onChange={setItems}
        createItem={emptyShowcaseItem}
        max={24}
        addLabel="添加画廊卡片"
        emptyLabel="尚未添加卡片；前台默认首张卡片左缘与常规版心对齐，右侧延展至通栏。"
        labelOf={(item, idx) => item.title.trim() || `卡片 ${idx + 1}`}
        renderItem={(item, idx) => (
          <div className="space-y-2.5">
            <ImagePickerField
              id={`strip-img-${block.id}-${item.id}`}
              label="卡片图片"
              value={item.image}
              onChange={(image) => updateItem(idx, { image })}
              kind="image"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>标题</Label>
                <Input
                  value={item.title}
                  maxLength={80}
                  placeholder="例如：京都鸭川的傍晚"
                  onChange={(e) => updateItem(idx, { title: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>副标（可选）</Label>
                <Input
                  value={item.subtitle}
                  maxLength={80}
                  placeholder="例如：Leica Q3 · 2026-10"
                  onChange={(e) =>
                    updateItem(idx, { subtitle: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>点击链接（可选）</Label>
              <Input
                value={item.href}
                maxLength={500}
                placeholder="/gallery 或 https://..."
                onChange={(e) => updateItem(idx, { href: e.target.value })}
              />
            </div>
          </div>
        )}
      />
    </div>
  );
}
