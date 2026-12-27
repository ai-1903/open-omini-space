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
  type PageCalloutBlock,
  type PageDividerBlock,
  type PageFaqBlock,
  type PageFaqItem,
  type PageLinkGridBlock,
  type PageLinkGridIconColor,
  type PageLinkGridItem,
  type PageMediaBlock,
  type PageMediaItem,
} from "./contract";

/* 空块构造                                                                     */

export function emptyDividerBlock(): PageDividerBlock {
  return {
    id: newBlockId(),
    type: "divider",
    variant: "line",
    size: "md",
  };
}

export function emptyMediaBlock(): PageMediaBlock {
  return {
    id: newBlockId(),
    type: "media",
    layout: "grid",
    items: [],
  };
}

export function emptyLinkGridBlock(): PageLinkGridBlock {
  return {
    id: newBlockId(),
    type: "linkGrid",
    columns: 3,
    items: [],
  };
}

export function emptyCalloutBlock(): PageCalloutBlock {
  return {
    id: newBlockId(),
    type: "callout",
    tone: "note",
    title: "",
    content: "",
  };
}

export function emptyFaqBlock(): PageFaqBlock {
  return {
    id: newBlockId(),
    type: "faq",
    defaultOpenFirst: true,
    items: [],
  };
}

/* 1. 分割线 / 留白                                                             */

const DIVIDER_VARIANTS: readonly { value: PageDividerBlock["variant"]; label: string }[] = [
  { value: "line", label: "细线" },
  { value: "dashed", label: "虚线" },
  { value: "space", label: "纯留白" },
];

const DIVIDER_SIZES: readonly { value: PageDividerBlock["size"]; label: string }[] = [
  { value: "sm", label: "紧凑" },
  { value: "md", label: "常规" },
  { value: "lg", label: "宽松" },
];

export function DividerBlockEditor({
  block,
  onChange,
}: {
  block: PageDividerBlock;
  onChange: (next: PageDividerBlock) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label>样式</Label>
        <Select
          value={block.variant}
          items={DIVIDER_VARIANTS}
          onValueChange={(next) => {
            if (next) onChange({ ...block, variant: next as PageDividerBlock["variant"] });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DIVIDER_VARIANTS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label>留白高度</Label>
        <Select
          value={block.size}
          items={DIVIDER_SIZES}
          onValueChange={(next) => {
            if (next) onChange({ ...block, size: next as PageDividerBlock["size"] });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DIVIDER_SIZES.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

/* 2. 图片 / 图集                                                               */

const MEDIA_LAYOUTS: readonly { value: PageMediaBlock["layout"]; label: string }[] = [
  { value: "single", label: "单图大图" },
  { value: "grid", label: "网格" },
  { value: "masonry", label: "瀑布流" },
];

function emptyMediaItem(): PageMediaItem {
  return { id: newItemId(), src: "", alt: "", caption: "" };
}

export function MediaBlockEditor({
  block,
  onChange,
}: {
  block: PageMediaBlock;
  onChange: (next: PageMediaBlock) => void;
}) {
  function setItems(items: PageMediaItem[]): void {
    onChange({ ...block, items });
  }

  function updateItem(index: number, patch: Partial<PageMediaItem>): void {
    setItems(
      block.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }

  return (
    <div className="space-y-4">
      <div className="max-w-xs space-y-1.5">
        <Label>排版方式</Label>
        <Select
          value={block.layout}
          items={MEDIA_LAYOUTS}
          onValueChange={(next) => {
            if (next) onChange({ ...block, layout: next as PageMediaBlock["layout"] });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MEDIA_LAYOUTS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <RepeatableList
        items={block.items}
        onChange={setItems}
        createItem={emptyMediaItem}
        max={12}
        addLabel="添加图片"
        emptyLabel="尚未添加图片，最多可添加 12 张。"
        labelOf={(item, idx) => item.caption.trim() || item.alt.trim() || `图片 ${idx + 1}`}
        renderItem={(item, idx) => (
          <div className="space-y-3">
            <ImagePickerField
              id={`media-src-${block.id}-${item.id}`}
              label="图片"
              value={item.src}
              onChange={(src) => updateItem(idx, { src })}
              kind="image"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>替代文本（Alt）</Label>
                <Input
                  value={item.alt}
                  maxLength={120}
                  placeholder="无障碍描述"
                  onChange={(e) => updateItem(idx, { alt: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>图注（可选）</Label>
                <Input
                  value={item.caption}
                  maxLength={160}
                  placeholder="显示在图片下方"
                  onChange={(e) => updateItem(idx, { caption: e.target.value })}
                />
              </div>
            </div>
          </div>
        )}
      />
    </div>
  );
}

/* 3. 链接卡片网格（图标语义色 + 图标与颜色解耦 + 支持相册自定义图标）              */

const LINK_GRID_COLUMNS: readonly { value: "2" | "3" | "4"; label: string }[] = [
  { value: "2", label: "2 列" },
  { value: "3", label: "3 列" },
  { value: "4", label: "4 列" },
];

export const LINK_GRID_ICON_OPTIONS = [
  { value: "link", label: "链接" },
  { value: "book-open", label: "书本" },
  { value: "camera", label: "相机" },
  { value: "terminal", label: "终端 / 代码" },
  { value: "compass", label: "指南针" },
  { value: "music", label: "音乐" },
  { value: "sparkles", label: "星芒" },
  { value: "globe", label: "网页" },
  { value: "folder", label: "归档" },
  { value: "mail", label: "邮件" },
] as const;

const LINK_GRID_COLOR_OPTIONS: readonly {
  value: PageLinkGridIconColor;
  label: string;
}[] = [
  { value: "default", label: "默认（中性）" },
  { value: "note", label: "提示蓝（Note）" },
  { value: "success", label: "成功绿（Success）" },
  { value: "warning", label: "警告黄（Warning）" },
  { value: "destructive", label: "危险红（Destructive）" },
  { value: "important", label: "重要紫（Important）" },
];

function emptyLinkGridItem(): PageLinkGridItem {
  return {
    id: newItemId(),
    title: "",
    description: "",
    href: "",
    icon: "link",
    iconColor: "note",
    customIconUrl: "",
    openInNewTab: false,
  };
}

export function LinkGridBlockEditor({
  block,
  onChange,
}: {
  block: PageLinkGridBlock;
  onChange: (next: PageLinkGridBlock) => void;
}) {
  function setItems(items: PageLinkGridItem[]): void {
    onChange({ ...block, items });
  }

  function updateItem(index: number, patch: Partial<PageLinkGridItem>): void {
    setItems(
      block.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }

  return (
    <div className="space-y-4">
      <div className="max-w-xs space-y-1.5">
        <Label>桌面端列数</Label>
        <Select
          value={String(block.columns)}
          items={LINK_GRID_COLUMNS}
          onValueChange={(v) => {
            if (!v) return;
            onChange({
              ...block,
              columns: v === "4" ? 4 : v === "2" ? 2 : 3,
            });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LINK_GRID_COLUMNS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <RepeatableList
        items={block.items}
        onChange={setItems}
        createItem={emptyLinkGridItem}
        max={24}
        addLabel="添加链接卡片"
        emptyLabel="尚未添加链接卡片。"
        labelOf={(item, idx) => item.title.trim() || `卡片 ${idx + 1}`}
        renderItem={(item, idx) => (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>标题</Label>
                <Input
                  value={item.title}
                  maxLength={60}
                  placeholder="例如：年度书架"
                  onChange={(e) => updateItem(idx, { title: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>链接地址</Label>
                <Input
                  value={item.href}
                  maxLength={500}
                  placeholder="/reading 或 https://..."
                  onChange={(e) => updateItem(idx, { href: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label>说明</Label>
              <Input
                value={item.description}
                maxLength={140}
                placeholder="简短描述（可选）"
                onChange={(e) =>
                  updateItem(idx, { description: e.target.value })
                }
              />
            </div>

            {/* 图标选择与语义色设置解耦，并支持从相册/媒体库选择自定义图标 */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>内置图标</Label>
                <Select
                  value={item.icon || "link"}
                  items={LINK_GRID_ICON_OPTIONS}
                  onValueChange={(icon) =>
                    updateItem(idx, { icon: icon ?? "link" })
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LINK_GRID_ICON_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label>图标语义色</Label>
                <Select
                  value={item.iconColor}
                  items={LINK_GRID_COLOR_OPTIONS}
                  onValueChange={(iconColor) =>
                    updateItem(idx, {
                      iconColor: (iconColor as PageLinkGridIconColor) ?? "note",
                    })
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LINK_GRID_COLOR_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <ImagePickerField
              id={`link-grid-icon-${block.id}-${item.id}`}
              label="自定义图标（从相册/媒体库选择，优先于内置图标）"
              value={item.customIconUrl}
              onChange={(customIconUrl) => updateItem(idx, { customIconUrl })}
              kind="icon"
            />

            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch
                checked={item.openInNewTab}
                onCheckedChange={(openInNewTab) =>
                  updateItem(idx, { openInNewTab })
                }
              />
              <span>在新标签页打开</span>
            </label>
          </div>
        )}
      />
    </div>
  );
}

/* 4. 提示框 / 公告栏                                                           */

const CALLOUT_TONES: readonly { value: PageCalloutBlock["tone"]; label: string }[] = [
  { value: "note", label: "提示" },
  { value: "info", label: "信息" },
  { value: "tip", label: "建议" },
  { value: "warning", label: "警告" },
  { value: "danger", label: "危险" },
];

export function CalloutBlockEditor({
  block,
  onChange,
}: {
  block: PageCalloutBlock;
  onChange: (next: PageCalloutBlock) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="max-w-xs space-y-1.5">
        <Label>语义色档位</Label>
        <Select
          value={block.tone}
          items={CALLOUT_TONES}
          onValueChange={(next) => {
            if (next) onChange({ ...block, tone: next as PageCalloutBlock["tone"] });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CALLOUT_TONES.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label>标题</Label>
        <Input
          value={block.title}
          maxLength={80}
          placeholder="例如：站点说明"
          onChange={(e) => onChange({ ...block, title: e.target.value })}
        />
      </div>
      <div className="space-y-1">
        <Label>正文内容</Label>
        <Textarea
          rows={3}
          value={block.content}
          maxLength={2000}
          placeholder="填写公告或说明文案"
          onChange={(e) => onChange({ ...block, content: e.target.value })}
        />
      </div>
    </div>
  );
}

/* 5. 折叠问答 / FAQ                                                            */

function emptyFaqItem(): PageFaqItem {
  return { id: newItemId(), question: "", answer: "" };
}

export function FaqBlockEditor({
  block,
  onChange,
}: {
  block: PageFaqBlock;
  onChange: (next: PageFaqBlock) => void;
}) {
  function setItems(items: PageFaqItem[]): void {
    onChange({ ...block, items });
  }

  function updateItem(index: number, patch: Partial<PageFaqItem>): void {
    setItems(
      block.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }

  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-xs text-foreground">
        <Switch
          checked={block.defaultOpenFirst}
          onCheckedChange={(defaultOpenFirst) =>
            onChange({ ...block, defaultOpenFirst })
          }
        />
        <span>默认展开第一条问答</span>
      </label>

      <RepeatableList
        items={block.items}
        onChange={setItems}
        createItem={emptyFaqItem}
        max={30}
        addLabel="添加问答"
        emptyLabel="尚未添加问答条目。"
        labelOf={(item, idx) => item.question.trim() || `问答 ${idx + 1}`}
        renderItem={(item, idx) => (
          <div className="space-y-2.5">
            <div className="space-y-1">
              <Label>问题</Label>
              <Input
                value={item.question}
                maxLength={160}
                placeholder="例如：如何订阅本站更新？"
                onChange={(e) => updateItem(idx, { question: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label>回答</Label>
              <Textarea
                rows={3}
                value={item.answer}
                maxLength={2000}
                placeholder="填写回答内容"
                onChange={(e) => updateItem(idx, { answer: e.target.value })}
              />
            </div>
          </div>
        )}
      />
    </div>
  );
}
