"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  EyeIcon,
  EyeOffIcon,
  Link2Icon,
  LockIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import * as React from "react";

import { ImagePickerField } from "@/components/media/image-picker-field";
import { VideoPickerField } from "@/components/media/video-picker-field";
import { Button } from "@/components/ui/button";
import { ColorField } from "@/components/ui/color-field";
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
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

import { NEUTRAL_LIGHT_HEX } from "./cta-style";

import {
  newItemId,
  type HeroAdaptiveTitleConfig,
  type HeroAdaptiveTitleItem,
  type HeroCustomLayer,
  type PageHeroBlock,
} from "./contract";
import { responsivePaddingCss, responsiveTitleFontCss } from "./hero-advanced-view";

// 四周边距抽屉（相对比例 + 两侧锁定 / 四周锁定双联动）

type PaddingValue = NonNullable<PageHeroBlock["padding"]>;
const DEFAULT_PADDING: PaddingValue = {
  top: 48,
  right: 48,
  bottom: 48,
  left: 48,
  lockMode: "all",
};

export function HeroPaddingDrawer({
  open,
  onOpenChange,
  padding,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  padding: PageHeroBlock["padding"];
  onChange: (next: PaddingValue) => void;
}) {
  const current: PaddingValue = padding ?? DEFAULT_PADDING;
  const lockMode = current.lockMode ?? "none";

  function setSide(side: "top" | "right" | "bottom" | "left", raw: number): void {
    const val = Math.max(0, Math.min(320, Math.round(raw)));
    if (lockMode === "all") {
      onChange({ top: val, right: val, bottom: val, left: val, lockMode: "all" });
      return;
    }
    if (lockMode === "axis") {
      if (side === "top" || side === "bottom") {
        onChange({ ...current, top: val, bottom: val, lockMode: "axis" });
      } else {
        onChange({ ...current, left: val, right: val, lockMode: "axis" });
      }
      return;
    }
    onChange({ ...current, [side]: val, lockMode: "none" });
  }

  function toggleAxisLock(): void {
    if (lockMode === "axis") {
      onChange({ ...current, lockMode: "none" });
    } else {
      // 切换到两侧锁定：同步上下=top、左右=left
      onChange({
        top: current.top,
        bottom: current.top,
        left: current.left,
        right: current.left,
        lockMode: "axis",
      });
    }
  }

  function toggleAllLock(): void {
    if (lockMode === "all") {
      onChange({ ...current, lockMode: "none" });
    } else {
      // 切换到四周锁定：四边统一为 top，并联动覆盖两侧锁定状态
      onChange({
        top: current.top,
        right: current.top,
        bottom: current.top,
        left: current.top,
        lockMode: "all",
      });
    }
  }

  const sides: Array<{ key: "top" | "right" | "bottom" | "left"; label: string }> = [
    { key: "top", label: "上边距" },
    { key: "bottom", label: "下边距" },
    { key: "left", label: "左边距" },
    { key: "right", label: "右边距" },
  ];

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Hero 四周边距"
      description="数值基于 1440px 基准宽做等比映射，桌面端与移动端保持协调的视觉留白。"
      className="max-w-md"
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={lockMode === "axis" || lockMode === "all" ? "default" : "outline"}
            onClick={toggleAxisLock}
            aria-pressed={lockMode === "axis" || lockMode === "all"}
          >
            <Link2Icon className="size-3.5" data-icon="inline-start" />
            两侧锁定
          </Button>
          <Button
            type="button"
            size="sm"
            variant={lockMode === "all" ? "default" : "outline"}
            onClick={toggleAllLock}
            aria-pressed={lockMode === "all"}
          >
            <LockIcon className="size-3.5" data-icon="inline-start" />
            四周锁定
          </Button>
          <span className="text-xs text-muted-foreground">
            {lockMode === "all"
              ? "四边同步"
              : lockMode === "axis"
                ? "上下 / 左右成对同步"
                : "四边独立"}
          </span>
        </div>

        <div className="space-y-4">
          {sides.map(({ key, label }) => (
            <div key={key} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label>{label}</Label>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={0}
                    max={320}
                    value={current[key]}
                    onChange={(e) => setSide(key, Number(e.target.value) || 0)}
                    className="h-7 w-20 text-right font-mono text-xs"
                  />
                  <span className="text-xs text-muted-foreground">相对单位</span>
                </div>
              </div>
              <Slider
                value={current[key]}
                min={0}
                max={320}
                step={2}
                aria-label={label}
                onChange={(e) => setSide(key, Number(e.target.value))}
              />
            </div>
          ))}
        </div>
      </div>
    </SideDrawer>
  );
}

// 自定义叠层抽屉

const MAX_HERO_LAYERS = 8;
const HERO_LAYER_LABELS = { image: "图片", video: "视频", svg: "SVG" } as const;

export function HeroLayersDrawer({
  open,
  onOpenChange,
  layers,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  layers: readonly HeroCustomLayer[];
  onChange: (next: HeroCustomLayer[]) => void;
}) {
  function addLayer(kind: HeroCustomLayer["kind"]): void {
    if (layers.length >= MAX_HERO_LAYERS) return;
    onChange([
      ...layers,
      {
        id: newItemId(),
        kind,
        src: "",
        opacity: 100,
        objectFit: "cover",
        parallax: 0,
        hoverScale: false,
        visible: true,
      },
    ]);
  }

  function updateLayer(id: string, patch: Partial<HeroCustomLayer>): void {
    onChange(layers.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  function removeLayer(id: string): void {
    onChange(layers.filter((l) => l.id !== id));
  }

  function moveLayer(index: number, delta: -1 | 1): void {
    const target = index + delta;
    if (target < 0 || target >= layers.length) return;
    const next = [...layers];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onChange(next);
  }

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="自定义叠层"
      description="从底到顶排列图片、视频和 SVG。每层可单独设置视差与悬停放大。"
      className="max-w-lg"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {(["image", "video", "svg"] as const).map((kind) => (
            <Button
              key={kind}
              type="button"
              size="sm"
              variant="outline"
              disabled={layers.length >= MAX_HERO_LAYERS}
              onClick={() => addLayer(kind)}
            >
              <PlusIcon className="size-3.5" data-icon="inline-start" />
              添加{kind === "svg" ? " SVG " : HERO_LAYER_LABELS[kind]}层
            </Button>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">
            {layers.length} / {MAX_HERO_LAYERS} 层
          </span>
        </div>

        {layers.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/70 px-4 py-8 text-center text-xs text-muted-foreground">
            尚未添加图层。
          </p>
        ) : (
          <div className="space-y-3">
            {layers.map((layer, index) => (
              <div
                key={layer.id}
                className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium">
                    图层 {index + 1} · {HERO_LAYER_LABELS[layer.kind]}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={layer.visible === false ? "显示图层" : "隐藏图层"}
                      onClick={() =>
                        updateLayer(layer.id, { visible: layer.visible === false })
                      }
                    >
                      {layer.visible === false ? (
                        <EyeOffIcon className="size-3.5" />
                      ) : (
                        <EyeIcon className="size-3.5" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={index === 0}
                      aria-label="下移一层"
                      onClick={() => moveLayer(index, -1)}
                    >
                      <ArrowUpIcon className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={index === layers.length - 1}
                      aria-label="上移一层"
                      onClick={() => moveLayer(index, 1)}
                    >
                      <ArrowDownIcon className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="删除图层"
                      onClick={() => removeLayer(layer.id)}
                    >
                      <Trash2Icon className="size-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>

                {layer.kind === "image" ? (
                  <ImagePickerField
                    id={`hero-layer-img-${layer.id}`}
                    label="图片地址"
                    value={layer.src}
                    onChange={(src) => updateLayer(layer.id, { src })}
                    kind="image"
                    rawAddress
                  />
                ) : layer.kind === "video" ? (
                  <VideoPickerField
                    id={`hero-layer-video-${layer.id}`}
                    label="视频地址"
                    value={layer.src}
                    onChange={(src) => updateLayer(layer.id, { src })}
                  />
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor={`hero-layer-svg-${layer.id}`}>SVG 代码</Label>
                    <Textarea
                      id={`hero-layer-svg-${layer.id}`}
                      aria-describedby={`hero-layer-svg-hint-${layer.id}`}
                      value={layer.svgCode ?? ""}
                      maxLength={32_000}
                      rows={5}
                      spellCheck={false}
                      className="font-mono"
                      onChange={(event) => updateLayer(layer.id, { svgCode: event.target.value })}
                    />
                    <p id={`hero-layer-svg-hint-${layer.id}`} className="text-xs text-muted-foreground">
                      渲染前会自动清洗 SVG，移除脚本和外部引用。
                    </p>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>填充方式</Label>
                    <Select
                      value={layer.objectFit}
                      items={[
                        { value: "cover", label: "铺满裁切（cover）" },
                        { value: "contain", label: "完整适应（contain）" },
                      ]}
                      onValueChange={(next) => {
                        if (next) {
                          updateLayer(layer.id, {
                            objectFit: next as "cover" | "contain",
                          });
                        }
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="cover">铺满裁切（cover）</SelectItem>
                        <SelectItem value="contain">完整适应（contain）</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2">
                    <Label className="text-xs">悬停放大</Label>
                    <Switch
                      checked={layer.hoverScale}
                      onCheckedChange={(hoverScale) =>
                        updateLayer(layer.id, { hoverScale })
                      }
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <Label>不透明度</Label>
                      <span className="tabular-nums text-muted-foreground">
                        {layer.opacity}%
                      </span>
                    </div>
                    <Slider
                      value={layer.opacity}
                      min={0}
                      max={100}
                      step={5}
                      onChange={(e) =>
                        updateLayer(layer.id, { opacity: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <Label>视差强度</Label>
                      <span className="tabular-nums text-muted-foreground">
                        {layer.parallax}%
                      </span>
                    </div>
                    <Slider
                      value={layer.parallax}
                      min={0}
                      max={100}
                      step={5}
                      onChange={(e) =>
                        updateLayer(layer.id, { parallax: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </SideDrawer>
  );
}

// 自适应标题与 Auto Layout 抽屉

const DEFAULT_ADAPTIVE_TITLE: HeroAdaptiveTitleConfig = {
  direction: "column",
  justify: "center",
  align: "start",
  gap: 16,
  items: [
    {
      id: "default-title",
      kind: "text",
      text: "Hello World",
      fontSize: 96,
      fontWeight: 600,
      color: "auto",
    },
  ],
};

const JUSTIFY_OPTIONS: readonly {
  value: HeroAdaptiveTitleConfig["justify"];
  label: string;
}[] = [
  { value: "start", label: "起始对齐（顶/左）" },
  { value: "center", label: "居中对齐" },
  { value: "end", label: "末尾对齐（底/右）" },
  { value: "between", label: "两端对齐" },
  { value: "evenly", label: "平均分布（两端留白）" },
];

const ALIGN_OPTIONS: readonly {
  value: HeroAdaptiveTitleConfig["align"];
  label: string;
}[] = [
  { value: "start", label: "顶部 / 起始对齐" },
  { value: "center", label: "中轴居中对齐" },
  { value: "end", label: "底部 / 末尾对齐" },
];

const WEIGHT_OPTIONS = [300, 400, 500, 600, 700, 800, 900] as const;
const MAX_TITLE_ITEMS = 12;

export function HeroAdaptiveTitleDrawer({
  open,
  onOpenChange,
  config,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: HeroAdaptiveTitleConfig | undefined;
  onChange: (next: HeroAdaptiveTitleConfig) => void;
}) {
  const current = config ?? DEFAULT_ADAPTIVE_TITLE;

  function patch(partial: Partial<HeroAdaptiveTitleConfig>): void {
    onChange({ ...current, ...partial });
  }

  function addItem(kind: "text" | "badge"): void {
    if (current.items.length >= MAX_TITLE_ITEMS) return;
    patch({
      items: [
        ...current.items,
        {
          id: newItemId(),
          kind,
          text: kind === "badge" ? "FEATURED" : "新标题",
          fontSize: kind === "badge" ? 18 : 72,
          fontWeight: kind === "badge" ? 500 : 600,
          color: "auto",
        },
      ],
    });
  }

  function updateItem(id: string, partial: Partial<HeroAdaptiveTitleItem>): void {
    patch({
      items: current.items.map((item) =>
        item.id === id ? { ...item, ...partial } : item,
      ),
    });
  }

  function removeItem(id: string): void {
    patch({ items: current.items.filter((item) => item.id !== id) });
  }

  function moveItem(index: number, delta: -1 | 1): void {
    const target = index + delta;
    if (target < 0 || target >= current.items.length) return;
    const next = [...current.items];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    patch({ items: next });
  }

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="自适应标题与自动布局"
      description="支持添加多条标题或眉标 Badge；字号按 1440px 基准等比缩放，窄屏保持不换行。"
      className="max-w-lg"
    >
      <div className="space-y-5">
        {/* 顶部实时比例预览 */}
        <div
          style={{ containerType: "inline-size" }}
          className={cn(
            "sticky top-0 z-10 flex min-h-36 w-full overflow-hidden rounded-xl border border-border/80 bg-foreground/90 p-5 text-background shadow-sm",
            current.direction === "row" ? "flex-row" : "flex-col",
            current.justify === "start" && "justify-start",
            current.justify === "center" && "justify-center",
            current.justify === "end" && "justify-end",
            current.justify === "between" && "justify-between",
            current.justify === "evenly" && "justify-evenly",
            current.align === "start" && "items-start",
            current.align === "center" && "items-center",
            current.align === "end" && "items-end",
          )}
        >
          <div
            className={cn(
              "flex size-full",
              current.direction === "row" ? "flex-row" : "flex-col",
              current.justify === "start" && "justify-start",
              current.justify === "center" && "justify-center",
              current.justify === "end" && "justify-end",
              current.justify === "between" && "justify-between",
              current.justify === "evenly" && "justify-evenly",
              current.align === "start" && "items-start",
              current.align === "center" && "items-center",
              current.align === "end" && "items-end",
            )}
            style={{ gap: responsivePaddingCss(current.gap) }}
          >
            {current.items.map((item) => {
              const isAuto = !item.color || item.color === "auto";
              return (
                <span
                  key={item.id}
                  className={cn(
                    "whitespace-nowrap leading-none",
                    item.kind === "badge" &&
                      "rounded-full border border-background/30 bg-background/15 px-2.5 py-1",
                  )}
                  style={{
                    fontSize: responsiveTitleFontCss(
                      item.fontSize,
                      item.text.length + (item.kind === "badge" ? 4 : 0),
                    ),
                    fontWeight: item.fontWeight,
                    color: isAuto ? undefined : item.color,
                  }}
                >
                  {item.text || "（空）"}
                </span>
              );
            })}
          </div>
        </div>

        {/* Auto Layout 容器设置 */}
        <section className="space-y-3 rounded-xl border border-border/70 p-3.5">
          <p className="text-sm font-medium">自动布局（Auto Layout）</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>排列方向</Label>
              <Select
                value={current.direction}
                items={[
                  { value: "column", label: "垂直分布" },
                  { value: "row", label: "水平分布" },
                ]}
                onValueChange={(next) => {
                  if (next) patch({ direction: next as "row" | "column" });
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="column">垂直分布</SelectItem>
                  <SelectItem value="row">水平分布</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>主轴对齐</Label>
              <Select
                value={current.justify}
                items={JUSTIFY_OPTIONS}
                onValueChange={(next) => {
                  if (next) {
                    patch({
                      justify: next as HeroAdaptiveTitleConfig["justify"],
                    });
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {JUSTIFY_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>交叉轴对齐</Label>
              <Select
                value={current.align}
                items={ALIGN_OPTIONS}
                onValueChange={(next) => {
                  if (next) {
                    patch({ align: next as HeroAdaptiveTitleConfig["align"] });
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ALIGN_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <Label>元素间距</Label>
                <span className="tabular-nums text-muted-foreground">
                  {current.gap}
                </span>
              </div>
              <Slider
                value={current.gap}
                min={0}
                max={120}
                step={2}
                onChange={(e) => patch({ gap: Number(e.target.value) })}
              />
            </div>
          </div>
        </section>

        {/* 内容项列表 */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={current.items.length >= MAX_TITLE_ITEMS}
              onClick={() => addItem("text")}
            >
              <PlusIcon className="size-3.5" data-icon="inline-start" />
              添加标题
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={current.items.length >= MAX_TITLE_ITEMS}
              onClick={() => addItem("badge")}
            >
              <PlusIcon className="size-3.5" data-icon="inline-start" />
              添加眉标 Badge
            </Button>
            <span className="ml-auto text-xs text-muted-foreground">
              {current.items.length} / {MAX_TITLE_ITEMS} 项
            </span>
          </div>

          <div className="space-y-3">
            {current.items.map((item, index) => {
              const isAutoColor = !item.color || item.color === "auto";
              return (
                <div
                  key={item.id}
                  className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium">
                      第 {index + 1} 项 ·{" "}
                      {item.kind === "badge" ? "眉标 Badge" : "标题文本"}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={index === 0}
                        onClick={() => moveItem(index, -1)}
                        aria-label="上移"
                      >
                        <ArrowUpIcon className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={index === current.items.length - 1}
                        onClick={() => moveItem(index, 1)}
                        aria-label="下移"
                      >
                        <ArrowDownIcon className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => removeItem(item.id)}
                        aria-label="删除"
                      >
                        <Trash2Icon className="size-3.5 text-destructive" />
                      </Button>
                    </div>
                  </div>

                  <Input
                    value={item.text}
                    placeholder={
                      item.kind === "badge" ? "眉标文字…" : "输入标题内容…"
                    }
                    onChange={(e) =>
                      updateItem(item.id, { text: e.target.value })
                    }
                  />

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label className="text-xs">字号（基准 1440px）</Label>
                        <Input
                          type="number"
                          min={12}
                          max={320}
                          value={item.fontSize}
                          onChange={(e) =>
                            updateItem(item.id, {
                              fontSize: Math.max(
                                12,
                                Math.min(320, Number(e.target.value) || 12),
                              ),
                            })
                          }
                          className="h-7 w-18 text-right font-mono text-xs"
                        />
                      </div>
                      <Slider
                        value={item.fontSize}
                        min={12}
                        max={320}
                        step={2}
                        onChange={(e) =>
                          updateItem(item.id, {
                            fontSize: Number(e.target.value),
                          })
                        }
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">字重</Label>
                      <Select
                        value={String(item.fontWeight)}
                        items={WEIGHT_OPTIONS.map((w) => ({
                          value: String(w),
                          label: String(w),
                        }))}
                        onValueChange={(next) => {
                          if (next) {
                            updateItem(item.id, { fontWeight: Number(next) });
                          }
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {WEIGHT_OPTIONS.map((w) => (
                            <SelectItem key={w} value={String(w)}>
                              {w}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border border-border/60 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs">颜色默认（随背景明暗自动）</Label>
                      <Switch
                        checked={isAutoColor}
                        onCheckedChange={(checked) =>
                          updateItem(item.id, {
                            color: checked ? "auto" : NEUTRAL_LIGHT_HEX,
                          })
                        }
                      />
                    </div>
                    {!isAutoColor ? (
                      <ColorField
                        id={`hero-title-color-${item.id}`}
                        label="自定义颜色"
                        value={item.color}
                        onChange={(color) => updateItem(item.id, { color })}
                      />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </SideDrawer>
  );
}
