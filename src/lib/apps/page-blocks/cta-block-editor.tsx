"use client";

import { SlidersHorizontalIcon, SquareMousePointerIcon } from "lucide-react";
import * as React from "react";

import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { ImagePickerField } from "@/components/media/image-picker-field";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import {
  newItemId,
  PAGE_CTA_MASKS,
  PAGE_CTA_STYLE_LABELS,
  PAGE_CTA_STYLES,
  PAGE_CTA_TEXTURES,
  type PageCtaBlock,
  type PageCtaButton,
  type PageCtaColor,
  type PageCtaFontWeight,
  type PageCtaMask,
  type PageCtaTextSize,
  type PageCtaTexture,
} from "./contract";
import {
  CTA_FONT_WEIGHT_LABELS,
  CTA_STYLE_HINTS,
  CTA_STYLE_SWATCHES,
  CTA_TEXT_SIZE_LABELS,
  safeCtaHref,
} from "./cta-style";

/**
 * 号召行动块的后台编辑。
 *
 * 风格选择在最上：七个预设加一个自定义，每个预设给出实际配色的色带。只有选中
 * 「自定义」时才展开颜色、背景图、纹理与按钮样式的编辑区，预设风格的颜色不可调。
 *
 * 每个颜色项是「与默认相同」开关加浅色、深色两个取色器：默认值走站点主题令牌，
 * 关闭开关后才需要分别给两种主题取值。取值全部来自 props.block，本组件不另存副本。
 */

const TEXT_SIZE_OPTIONS: readonly { value: PageCtaTextSize; label: string }[] = [
  { value: "sm", label: CTA_TEXT_SIZE_LABELS.sm },
  { value: "md", label: CTA_TEXT_SIZE_LABELS.md },
  { value: "lg", label: CTA_TEXT_SIZE_LABELS.lg },
];

const FONT_WEIGHT_OPTIONS: readonly { value: PageCtaFontWeight; label: string }[] = [
  { value: "normal", label: CTA_FONT_WEIGHT_LABELS.normal },
  { value: "medium", label: CTA_FONT_WEIGHT_LABELS.medium },
  { value: "semibold", label: CTA_FONT_WEIGHT_LABELS.semibold },
];

const BUTTON_VARIANT_OPTIONS: readonly {
  value: PageCtaButton["variant"];
  label: string;
}[] = [
  { value: "primary", label: "主要" },
  { value: "secondary", label: "次要" },
];

const MASK_LABELS: Record<PageCtaMask, string> = {
  none: "无",
  fade: "向下渐隐",
  vignette: "四周渐隐",
  inset: "上下内缩",
};

const TEXTURE_LABELS: Record<PageCtaTexture, string> = {
  none: "无",
  contour: "等高线",
  particles: "粒子",
  grain: "颗粒",
};

const MAX_BUTTONS = 3;

function createButton(): PageCtaButton {
  return { id: newItemId(), label: "", href: "", variant: "primary" };
}

function buttonLabel(button: PageCtaButton, index: number): string {
  const label = button.label.trim();
  if (label !== "") return label;

  return `第 ${index + 1} 个按钮`;
}

export function CtaBlockEditor({
  block,
  onChange,
}: {
  block: PageCtaBlock;
  onChange: (next: PageCtaBlock) => void;
}) {
  const baseId = `cta-block-${block.id}`;
  const [buttonsDrawerOpen, setButtonsDrawerOpen] = React.useState(false);
  const [customDrawerOpen, setCustomDrawerOpen] = React.useState(false);

  function setButtons(buttons: PageCtaButton[]): void {
    // 一块至少保留一个按钮位；要减少到零只能删掉整块。
    if (buttons.length === 0) return;

    onChange({ ...block, buttons });
  }

  function updateButton(index: number, patch: Partial<PageCtaButton>): void {
    setButtons(
      block.buttons.map((button, current) =>
        current === index ? { ...button, ...patch } : button,
      ),
    );
  }

  function setCustom(patch: Partial<PageCtaBlock["custom"]>): void {
    onChange({ ...block, custom: { ...block.custom, ...patch } });
  }

  const custom = block.custom;
  const activeButtonsCount = block.buttons.filter(
    (b) => b.label.trim() !== "" || b.href.trim() !== "",
  ).length;
  const summaryParts = [
    `风格：${PAGE_CTA_STYLE_LABELS[block.style]}`,
    `按钮：${activeButtonsCount || block.buttons.length} 个`,
    ...(block.style === "custom"
      ? [
          custom.background.texture !== "none"
            ? `纹理：${TEXTURE_LABELS[custom.background.texture]}`
            : null,
          custom.background.image.trim() !== "" ? "含背景图" : null,
        ]
      : []),
  ].filter(Boolean);

  return (
    <div className="space-y-4">
      {/* 风格与快捷配置栏 */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-[12rem] flex-1 space-y-1.5">
          <Label htmlFor={baseId + "-style"}>风格</Label>
          <Select
            value={block.style}
            items={PAGE_CTA_STYLES.map((style) => ({
              value: style,
              label: PAGE_CTA_STYLE_LABELS[style],
            }))}
            onValueChange={(next) => {
              if (next) onChange({ ...block, style: next as PageCtaBlock["style"] });
            }}
          >
            <SelectTrigger id={baseId + "-style"} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_CTA_STYLES.map((style) => (
                <SelectItem key={style} value={style}>
                  <span className="inline-flex items-center gap-2">
                    <span
                      aria-hidden
                      className="inline-block size-3 rounded-sm border border-border/50"
                      style={{ background: CTA_STYLE_SWATCHES[style] }}
                    />
                    <span>{PAGE_CTA_STYLE_LABELS[style]}</span>
                    <span className="text-xs text-muted-foreground">
                      · {CTA_STYLE_HINTS[style]}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setButtonsDrawerOpen(true)}
          >
            <SquareMousePointerIcon className="size-3.5" data-icon="inline-start" />
            按钮组（{block.buttons.length}）
          </Button>
          {block.style === "custom" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCustomDrawerOpen(true)}
            >
              <SlidersHorizontalIcon className="size-3.5" data-icon="inline-start" />
              自定义配置
            </Button>
          ) : null}
        </div>
      </div>

      {/* 标题与说明 */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={baseId + "-title"}>标题</Label>
          <Input
            id={baseId + "-title"}
            value={block.title}
            placeholder="选填。"
            onChange={(event) =>
              onChange({ ...block, title: event.target.value })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={baseId + "-description"}>说明</Label>
          <Textarea
            id={baseId + "-description"}
            rows={2}
            value={block.description}
            placeholder="选填。"
            onChange={(event) =>
              onChange({ ...block, description: event.target.value })
            }
          />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {summaryParts.join(" · ")}
      </p>

      {/* 按钮组配置抽屉 */}
      <SideDrawer
        open={buttonsDrawerOpen}
        onOpenChange={setButtonsDrawerOpen}
        title="按钮组配置"
        description="一至三个。链接为站内路径（以 / 开头）或 https 地址；未填写链接的按钮不呈现。"
        className="max-w-md"
      >
        <RepeatableList
          items={block.buttons}
          onChange={setButtons}
          createItem={createButton}
          labelOf={buttonLabel}
          addLabel="添加按钮"
          emptyLabel="尚未添加按钮。"
          max={MAX_BUTTONS}
          renderItem={(button, index) => {
            const trimmedHref = button.href.trim();
            const hrefInvalid =
              trimmedHref !== "" && safeCtaHref(trimmedHref) === null;

            return (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={baseId + "-button-" + index + "-label"}>
                      文字
                    </Label>
                    <Input
                      id={baseId + "-button-" + index + "-label"}
                      value={button.label}
                      onChange={(event) =>
                        updateButton(index, { label: event.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={baseId + "-button-" + index + "-href"}>
                      链接
                    </Label>
                    <Input
                      id={baseId + "-button-" + index + "-href"}
                      value={button.href}
                      placeholder="https://… 或 /page"
                      aria-invalid={hrefInvalid}
                      onChange={(event) =>
                        updateButton(index, { href: event.target.value })
                      }
                    />
                    {hrefInvalid ? (
                      <p className="text-xs text-destructive">
                        链接需为站内路径（以 / 开头）或 https 地址。
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={baseId + "-button-" + index + "-variant"}>
                    类型
                  </Label>
                  <Select
                    value={button.variant}
                    items={BUTTON_VARIANT_OPTIONS}
                    onValueChange={(next) => {
                      if (next) {
                        updateButton(index, {
                          variant: next as PageCtaButton["variant"],
                        });
                      }
                    }}
                  >
                    <SelectTrigger
                      id={baseId + "-button-" + index + "-variant"}
                      className="w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BUTTON_VARIANT_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            );
          }}
        />
      </SideDrawer>

      {/* 自定义样式配置抽屉（含顶部交互 Demo） */}
      <SideDrawer
        open={customDrawerOpen && block.style === "custom"}
        onOpenChange={setCustomDrawerOpen}
        title="号召行动自定义配置"
        description="实时预览支持悬停与按压反馈，不会触发真实页面跳转。"
        className="max-w-lg"
      >
        <div className="space-y-5">
          <CtaCustomDemoPreview block={block} />

          <EditorSection
            title="边框与背景"
            description="边框宽度为 0 时不画边框；圆角 0 至 40 像素。"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <CtaRange
                id={baseId + "-border-width"}
                label="边框宽度"
                value={custom.border.width}
                min={0}
                max={8}
                unit=" 像素"
                onChange={(width) =>
                  setCustom({ border: { ...custom.border, width } })
                }
              />
              <CtaRange
                id={baseId + "-border-radius"}
                label="圆角"
                value={custom.border.radius}
                min={0}
                max={40}
                unit=" 像素"
                onChange={(radius) =>
                  setCustom({ border: { ...custom.border, radius } })
                }
              />
            </div>
            <CtaColorEditor
              id={baseId + "-border-color"}
              label="边框颜色"
              value={custom.border.color}
              onChange={(color) => setCustom({ border: { ...custom.border, color } })}
            />
            <CtaColorEditor
              id={baseId + "-background-color"}
              label="背景色"
              value={custom.background.color}
              onChange={(color) =>
                setCustom({ background: { ...custom.background, color } })
              }
            />
          </EditorSection>

          <EditorSection
            title="背景图"
            description="背景图铺满整块；透明度、模糊、饱和度与遮罩共同决定呈现强度。"
          >
            <ImagePickerField
              id={baseId + "-background-image"}
              label="背景图"
              value={custom.background.image}
              onChange={(image) =>
                setCustom({ background: { ...custom.background, image } })
              }
              kind="image"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <CtaRange
                id={baseId + "-image-opacity"}
                label="透明度"
                value={custom.background.imageOpacity}
                min={0}
                max={100}
                unit="%"
                onChange={(imageOpacity) =>
                  setCustom({
                    background: { ...custom.background, imageOpacity },
                  })
                }
              />
              <CtaRange
                id={baseId + "-image-blur"}
                label="模糊"
                value={custom.background.imageBlur}
                min={0}
                max={40}
                unit=" 像素"
                onChange={(imageBlur) =>
                  setCustom({ background: { ...custom.background, imageBlur } })
                }
              />
              <CtaRange
                id={baseId + "-image-saturation"}
                label="饱和度"
                value={custom.background.imageSaturation}
                min={0}
                max={200}
                unit="%"
                onChange={(imageSaturation) =>
                  setCustom({
                    background: { ...custom.background, imageSaturation },
                  })
                }
              />
              <div className="space-y-1.5">
                <p className="text-sm font-medium">遮罩</p>
                <Select
                  value={custom.background.mask}
                  onValueChange={(mask) => {
                    if (mask === null) return;
                    setCustom({ background: { ...custom.background, mask } });
                  }}
                  items={PAGE_CTA_MASKS.map((mask) => ({
                    value: mask,
                    label: MASK_LABELS[mask],
                  }))}
                >
                  <SelectTrigger className="w-full" aria-label="背景图遮罩">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAGE_CTA_MASKS.map((mask) => (
                      <SelectItem key={mask} value={mask}>
                        {MASK_LABELS[mask]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </EditorSection>

          <EditorSection
            title="纹理"
            description="等高线与粒子在块进入视口后按需加载，颗粒为纯 CSS 生成。"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <p className="text-sm font-medium">纹理</p>
                <Select
                  value={custom.background.texture}
                  onValueChange={(next) => {
                    if (next === null) return;
                    setCustom({
                      background: { ...custom.background, texture: next },
                    });
                  }}
                  items={PAGE_CTA_TEXTURES.map((texture) => ({
                    value: texture,
                    label: TEXTURE_LABELS[texture],
                  }))}
                >
                  <SelectTrigger className="w-full" aria-label="纹理">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAGE_CTA_TEXTURES.map((texture) => (
                      <SelectItem key={texture} value={texture}>
                        {TEXTURE_LABELS[texture]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <CtaRange
                id={baseId + "-texture-opacity"}
                label="纹理透明度"
                value={custom.background.textureOpacity}
                min={0}
                max={100}
                unit="%"
                onChange={(textureOpacity) =>
                  setCustom({
                    background: { ...custom.background, textureOpacity },
                  })
                }
              />
            </div>

            {custom.background.texture === "none" ? null : (
              <CtaColorEditor
                id={baseId + "-texture-color"}
                label="纹理颜色"
                value={custom.background.textureColor}
                onChange={(color) =>
                  setCustom({
                    background: { ...custom.background, textureColor: color },
                  })
                }
              />
            )}
          </EditorSection>

          <EditorSection title="标题">
            <div className="grid gap-4 sm:grid-cols-2">
              <CtaSelectField
                id={baseId + "-title-size"}
                label="字号"
                value={custom.title.size}
                options={TEXT_SIZE_OPTIONS}
                onChange={(size) =>
                  setCustom({ title: { ...custom.title, size } })
                }
              />
              <CtaSelectField
                id={baseId + "-title-weight"}
                label="字重"
                value={custom.title.weight}
                options={FONT_WEIGHT_OPTIONS}
                onChange={(weight) =>
                  setCustom({ title: { ...custom.title, weight } })
                }
              />
            </div>
            <CtaColorEditor
              id={baseId + "-title-color"}
              label="标题颜色"
              value={custom.title.color}
              onChange={(color) => setCustom({ title: { ...custom.title, color } })}
            />
          </EditorSection>

          <EditorSection title="说明">
            <div className="grid gap-4 sm:grid-cols-2">
              <CtaSelectField
                id={baseId + "-subtitle-size"}
                label="字号"
                value={custom.subtitle.size}
                options={TEXT_SIZE_OPTIONS}
                onChange={(size) =>
                  setCustom({ subtitle: { ...custom.subtitle, size } })
                }
              />
              <CtaSelectField
                id={baseId + "-subtitle-weight"}
                label="字重"
                value={custom.subtitle.weight}
                options={FONT_WEIGHT_OPTIONS}
                onChange={(weight) =>
                  setCustom({ subtitle: { ...custom.subtitle, weight } })
                }
              />
            </div>
            <CtaColorEditor
              id={baseId + "-subtitle-color"}
              label="说明颜色"
              value={custom.subtitle.color}
              onChange={(color) =>
                setCustom({ subtitle: { ...custom.subtitle, color } })
              }
            />
          </EditorSection>

          <EditorSection
            title="按钮"
            description="背景色与文字色用于主要按钮；次要按钮为空心样式，使用文字色与边框色。"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <CtaRange
                id={baseId + "-button-border-width"}
                label="边框宽度"
                value={custom.button.borderWidth}
                min={0}
                max={8}
                unit=" 像素"
                onChange={(borderWidth) =>
                  setCustom({ button: { ...custom.button, borderWidth } })
                }
              />
              <CtaRange
                id={baseId + "-button-radius"}
                label="圆角"
                value={custom.button.radius}
                min={0}
                max={40}
                unit=" 像素"
                onChange={(radius) =>
                  setCustom({ button: { ...custom.button, radius } })
                }
              />
              <CtaSelectField
                id={baseId + "-button-size"}
                label="字号"
                value={custom.button.size}
                options={TEXT_SIZE_OPTIONS}
                onChange={(size) =>
                  setCustom({ button: { ...custom.button, size } })
                }
              />
              <CtaSelectField
                id={baseId + "-button-weight"}
                label="字重"
                value={custom.button.weight}
                options={FONT_WEIGHT_OPTIONS}
                onChange={(weight) =>
                  setCustom({ button: { ...custom.button, weight } })
                }
              />
            </div>

            <CtaColorEditor
              id={baseId + "-button-background"}
              label="按钮背景色"
              value={custom.button.background}
              onChange={(background) =>
                setCustom({ button: { ...custom.button, background } })
              }
            />
            <CtaColorEditor
              id={baseId + "-button-text"}
              label="按钮文字色"
              value={custom.button.textColor}
              onChange={(textColor) =>
                setCustom({ button: { ...custom.button, textColor } })
              }
            />
            <CtaColorEditor
              id={baseId + "-button-border"}
              label="按钮边框色"
              value={custom.button.borderColor}
              onChange={(borderColor) =>
                setCustom({ button: { ...custom.button, borderColor } })
              }
            />
          </EditorSection>
        </div>
      </SideDrawer>
    </div>
  );
}

function CtaSelectField<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value}
        items={options}
        onValueChange={(next) => {
          if (next) onChange(next as T);
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const DEMO_TITLE_SIZE: Record<PageCtaTextSize, string> = {
  sm: "text-base",
  md: "text-lg",
  lg: "text-xl",
};

const DEMO_SUBTITLE_SIZE: Record<PageCtaTextSize, string> = {
  sm: "text-xs",
  md: "text-sm",
  lg: "text-base",
};

const DEMO_BUTTON_SIZE: Record<PageCtaTextSize, string> = {
  sm: "px-3 py-1.5 text-xs",
  md: "px-4 py-2 text-sm",
  lg: "px-5 py-2.5 text-base",
};

const DEMO_WEIGHT: Record<PageCtaFontWeight, string> = {
  normal: "font-normal",
  medium: "font-medium",
  semibold: "font-semibold",
};

/** 抽屉顶部的实时交互预览 Demo：保留 hover / active 按压反馈，禁用真实跳转。 */
function CtaCustomDemoPreview({ block }: { block: PageCtaBlock }) {
  const { custom } = block;
  const resolveColor = (c: PageCtaColor, fallback: string) =>
    c.useDefault ? fallback : c.light || c.dark || fallback;

  const titleText = block.title.trim() || "示例号召标题";
  const descText =
    block.description.trim() || "此处实时预览边框、背景、文字与按钮的交互手感。";
  const previewButtons =
    block.buttons.length > 0
      ? block.buttons
      : [{ id: "demo", label: "主要操作", href: "#", variant: "primary" as const }];

  return (
    <div className="sticky top-0 z-10 -mx-1 bg-background/95 pb-3 pt-0.5 backdrop-blur-sm">
      <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
        <span>实时交互预览</span>
        <span>仅演示态 · 不触发跳转</span>
      </div>
      <div
        className="relative overflow-hidden p-5 transition-all"
        style={{
          borderWidth: `${custom.border.width}px`,
          borderStyle: custom.border.width > 0 ? "solid" : "none",
          borderColor: resolveColor(custom.border.color, "var(--border)"),
          borderRadius: `${custom.border.radius}px`,
          backgroundColor: resolveColor(custom.background.color, "var(--card)"),
        }}
      >
        {custom.background.image.trim() !== "" ? (
          // eslint-disable-next-line @next/next/no-img-element -- 实时预览背景图
          <img
            src={custom.background.image}
            alt=""
            aria-hidden
            className="pointer-events-none absolute inset-0 size-full object-cover"
            style={{
              opacity: custom.background.imageOpacity / 100,
              filter: `blur(${custom.background.imageBlur}px) saturate(${custom.background.imageSaturation}%)`,
            }}
          />
        ) : null}

        <div className="relative z-10 space-y-3">
          <div className="space-y-1">
            <p
              className={cn(
                "leading-snug tracking-tight",
                DEMO_TITLE_SIZE[custom.title.size],
                DEMO_WEIGHT[custom.title.weight],
              )}
              style={{
                color: resolveColor(custom.title.color, "var(--foreground)"),
              }}
            >
              {titleText}
            </p>
            <p
              className={cn(
                "leading-relaxed",
                DEMO_SUBTITLE_SIZE[custom.subtitle.size],
                DEMO_WEIGHT[custom.subtitle.weight],
              )}
              style={{
                color: resolveColor(
                  custom.subtitle.color,
                  "var(--muted-foreground)",
                ),
              }}
            >
              {descText}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {previewButtons.map((btn, i) => {
              const isPrimary = btn.variant === "primary";
              const bg = isPrimary
                ? resolveColor(custom.button.background, "var(--primary)")
                : "transparent";
              const text = isPrimary
                ? resolveColor(
                    custom.button.textColor,
                    "var(--primary-foreground)",
                  )
                : resolveColor(custom.button.textColor, "var(--foreground)");
              const border = resolveColor(
                custom.button.borderColor,
                "var(--border)",
              );

              return (
                <button
                  key={btn.id || i}
                  type="button"
                  onClick={(event) => event.preventDefault()}
                  className={cn(
                    "cursor-pointer transition-all hover:opacity-90 active:scale-[0.97]",
                    DEMO_BUTTON_SIZE[custom.button.size],
                    DEMO_WEIGHT[custom.button.weight],
                  )}
                  style={{
                    backgroundColor: bg,
                    color: text,
                    borderWidth: `${custom.button.borderWidth}px`,
                    borderStyle:
                      custom.button.borderWidth > 0 ? "solid" : "none",
                    borderColor: border,
                    borderRadius: `${custom.button.radius}px`,
                  }}
                >
                  {btn.label.trim() || `按钮 ${i + 1}`}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function EditorSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 border-t border-border/60 pt-4">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{title}</h3>
        {description === undefined ? null : (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}

function CtaRange({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-xs tabular-nums text-muted-foreground">
          {value}
          {unit}
        </span>
      </div>
      <Slider
        id={id}
        value={value}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

function CtaColorEditor({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: PageCtaColor;
  onChange: (next: PageCtaColor) => void;
}) {
  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={id + "-default"}>{label}</Label>
          <p className="text-xs leading-relaxed text-muted-foreground">
            与默认相同时使用站点主题的对应颜色。
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-muted-foreground">与默认相同</span>
          <Switch
            id={id + "-default"}
            checked={value.useDefault}
            onCheckedChange={(next) => onChange({ ...value, useDefault: next })}
          />
        </div>
      </div>

      {value.useDefault ? null : (
        <div className="grid gap-3 sm:grid-cols-2">
          <ColorField
            id={id + "-light"}
            label="浅色模式"
            value={value.light}
            onChange={(light) => onChange({ ...value, light })}
          />
          <ColorField
            id={id + "-dark"}
            label="深色模式"
            value={value.dark}
            onChange={(dark) => onChange({ ...value, dark })}
          />
        </div>
      )}
    </div>
  );
}
