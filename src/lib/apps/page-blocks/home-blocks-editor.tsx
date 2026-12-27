"use client";

import { LayersIcon, Maximize2Icon, TypeIcon } from "lucide-react";
import * as React from "react";

import { ImagePickerField } from "@/components/media/image-picker-field";
import { VideoPickerField } from "@/components/media/video-picker-field";
import { Button } from "@/components/ui/button";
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
import { DEFAULT_HERO, type Hero } from "@/lib/settings/hero";
import { DEFAULT_PROFILE, type SiteProfile as Profile } from "@/lib/settings/profile";

import {
  newBlockId,
  type PageGalleryBlock,
  type PageHeadingBlock,
  type PageHeadingFontStyle,
  type PageHeroBlock,
  type PageLiveTextBlock,
  type PageMomentsBlock,
  type PageProfileBlock,
  type PageUpdateFrequencyBlock,
  type PageUpdateFrequencyStyle,
} from "./contract";
import {
  HeroAdaptiveTitleDrawer,
  HeroLayersDrawer,
  HeroPaddingDrawer,
} from "./hero-block-editor-drawers";

const SOURCE_OPTIONS = [
  { value: "site", label: "跟随站点设置" },
  { value: "custom", label: "自定义" },
] as const;

const HERO_FORM_OPTIONS = [
  { value: "banner", label: "横幅" },
  { value: "fullscreen", label: "全屏" },
] as const;

const HERO_BG_KIND_OPTIONS = [
  { value: "image", label: "背景图片" },
  { value: "video", label: "背景视频" },
  { value: "svg", label: "SVG 代码" },
  { value: "layers", label: "自定义叠层" },
] as const;

const HERO_SURFACE_OPTIONS = [
  { value: "poster", label: "海报（左标题 + 右头像）" },
  { value: "adaptiveTitle", label: "自适应标题（Auto Layout）" },
] as const;

const ALIGN_OPTIONS = [
  { value: "left", label: "左对齐" },
  { value: "center", label: "居中" },
] as const;

const HEADING_FONT_OPTIONS: readonly {
  value: PageHeadingFontStyle;
  label: string;
}[] = [
  { value: "sans", label: "默认无衬线" },
  { value: "serif", label: "衬线体（Reading 风格）" },
];

const LIVETEXT_VARIANT_OPTIONS = [
  { value: "banner", label: "横幅条" },
  { value: "capsule", label: "紧凑胶囊" },
] as const;

const UPDATE_FREQ_STYLE_OPTIONS: readonly {
  value: PageUpdateFrequencyStyle;
  label: string;
}[] = [
  { value: "bars", label: "月度柱状图（悬停气泡）" },
  { value: "heatmap", label: "GitHub 风格按天热力图" },
];

/* 空块构造                                                                     */

export function emptyHeroBlock(): PageHeroBlock {
  return {
    id: newBlockId(),
    type: "hero",
    source: "site",
    showLiveText: true,
    common: { width: "full" },
  };
}

export function emptyProfileBlock(): PageProfileBlock {
  return {
    id: newBlockId(),
    type: "profile",
    source: "site",
  };
}

export function emptyHeadingBlock(): PageHeadingBlock {
  return {
    id: newBlockId(),
    type: "heading",
    eyebrow: "",
    title: "",
    description: "",
    align: "left",
  };
}

export function emptyLiveTextBlock(): PageLiveTextBlock {
  return {
    id: newBlockId(),
    type: "liveText",
    variant: "banner",
    limit: 6,
  };
}

export function emptyGalleryBlock(): PageGalleryBlock {
  return {
    id: newBlockId(),
    type: "gallery",
    limit: 7,
  };
}

export function emptyMomentsBlock(): PageMomentsBlock {
  return {
    id: newBlockId(),
    type: "moments",
    limit: 3,
  };
}

export function emptyUpdateFrequencyBlock(): PageUpdateFrequencyBlock {
  return {
    id: newBlockId(),
    type: "updateFrequency",
    title: "",
  };
}

/* 编辑器                                                                       */

export function HeroBlockEditor({
  block,
  onChange,
}: {
  block: PageHeroBlock;
  onChange: (next: PageHeroBlock) => void;
}) {
  const custom: Hero = block.custom ?? DEFAULT_HERO;
  const [paddingOpen, setPaddingOpen] = React.useState(false);
  const [layersOpen, setLayersOpen] = React.useState(false);
  const [titleOpen, setTitleOpen] = React.useState(false);

  const backgroundKind = block.backgroundKind ?? "image";
  const surfaceMode = block.surfaceMode ?? "poster";
  const showSocialLinks = block.showSocialLinks ?? true;
  const layers = block.layers ?? [];
  const titleCount = block.adaptiveTitle?.items.length ?? 0;

  function patchCustom(patch: Partial<Hero>): void {
    onChange({
      ...block,
      source: "custom",
      custom: { ...custom, ...patch },
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>配置来源</Label>
          <Select
            value={block.source}
            items={SOURCE_OPTIONS}
            onValueChange={(next) => {
              if (!next) return;
              const source = next as "site" | "custom";
              onChange({
                ...block,
                source,
                custom: source === "custom" ? custom : block.custom,
              });
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SOURCE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {block.source === "custom" ? (
          <div className="space-y-1.5">
            <Label>展示形态</Label>
            <Select
              value={custom.form}
              items={HERO_FORM_OPTIONS}
              onValueChange={(next) => {
                if (next) patchCustom({ form: next as Hero["form"] });
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HERO_FORM_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      {block.source === "site" ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            当前跟随「外观 / 首页设计 / 站点默认首屏（Hero）」配置。
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-xs text-foreground">
              <Switch
                checked={showSocialLinks}
                onCheckedChange={(checked) =>
                  onChange({ ...block, showSocialLinks: checked })
                }
              />
              <span>显示社交链接</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground">
              <Switch
                checked={block.showLiveText}
                onCheckedChange={(showLiveText) =>
                  onChange({ ...block, showLiveText })
                }
              />
              <span>嵌入一言胶囊</span>
            </label>
          </div>
        </div>
      ) : (
        <div className="space-y-4 rounded-xl border border-border/60 bg-muted/20 p-3.5">
          {/* 快捷抽屉入口栏 */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPaddingOpen(true)}
            >
              <Maximize2Icon className="size-3.5" data-icon="inline-start" />
              四周边距
              {block.padding
                ? ` (${block.padding.top}/${block.padding.right}/${block.padding.bottom}/${block.padding.left})`
                : ""}
            </Button>

            {custom.form === "fullscreen" && backgroundKind === "layers" ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setLayersOpen(true)}
              >
                <LayersIcon className="size-3.5" data-icon="inline-start" />
                自定义叠层（{layers.length} 层）
              </Button>
            ) : null}

            {custom.form === "fullscreen" && surfaceMode === "adaptiveTitle" ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setTitleOpen(true)}
              >
                <TypeIcon className="size-3.5" data-icon="inline-start" />
                配置自适应标题（{titleCount} 项）
              </Button>
            ) : null}
          </div>

          {custom.form === "fullscreen" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>背景类型</Label>
                <Select
                  value={backgroundKind}
                  items={HERO_BG_KIND_OPTIONS}
                  onValueChange={(next) => {
                    if (next) {
                      onChange({
                        ...block,
                        backgroundKind: next as PageHeroBlock["backgroundKind"],
                      });
                    }
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {HERO_BG_KIND_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>表面内容模式</Label>
                <Select
                  value={surfaceMode}
                  items={HERO_SURFACE_OPTIONS}
                  onValueChange={(next) => {
                    if (next) {
                      onChange({
                        ...block,
                        surfaceMode: next as PageHeroBlock["surfaceMode"],
                      });
                    }
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {HERO_SURFACE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : null}

          {/* 背景配置区 */}
          {custom.form !== "fullscreen" || backgroundKind === "image" ? (
            <ImagePickerField
              id={`hero-media-${block.id}`}
              label="背景图片"
              value={custom.media.src}
              onChange={(src) =>
                patchCustom({ media: { ...custom.media, type: "image", src } })
              }
              kind="image"
            />
          ) : null}

          {custom.form === "fullscreen" && backgroundKind === "video" ? (
            <div className="space-y-3">
              <VideoPickerField
                id={`hero-background-video-${block.id}`}
                label="背景视频地址"
                value={block.videoUrl ?? ""}
                onChange={(videoUrl) => onChange({ ...block, videoUrl })}
              />
              <label className="flex items-center gap-2 text-xs text-foreground">
                <Switch
                  checked={block.useImageAsPoster ?? false}
                  onCheckedChange={(useImageAsPoster) =>
                    onChange({ ...block, useImageAsPoster })
                  }
                />
                <span>将下方背景图片作为视频加载前的占位图（poster）</span>
              </label>
              {block.useImageAsPoster ? (
                <ImagePickerField
                  id={`hero-poster-${block.id}`}
                  label="视频占位图"
                  value={custom.media.src}
                  onChange={(src) =>
                    patchCustom({
                      media: { ...custom.media, type: "image", src },
                    })
                  }
                  kind="image"
                />
              ) : null}
            </div>
          ) : null}

          {custom.form === "fullscreen" && backgroundKind === "svg" ? (
            <div className="space-y-1.5">
              <Label>粘贴 SVG 代码</Label>
              <Textarea
                rows={4}
                className="font-mono text-xs"
                value={block.svgCode ?? ""}
                placeholder="<svg viewBox='0 0 1440 900' ...>...</svg>"
                onChange={(e) =>
                  onChange({ ...block, svgCode: e.target.value })
                }
              />
              <p className="text-xs text-muted-foreground">
                前台渲染前会自动剥离脚本、事件属性及外部危险引用。
              </p>
            </div>
          ) : null}

          {/* 表面内容（海报模式） */}
          {custom.form !== "fullscreen" || surfaceMode === "poster" ? (
            <div className="space-y-3 border-t border-border/60 pt-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>主标题</Label>
                  <Input
                    value={custom.title}
                    onChange={(e) => patchCustom({ title: e.target.value })}
                    placeholder="留空则不显示"
                  />
                </div>
                <div className="space-y-1">
                  <Label>副标题</Label>
                  <Input
                    value={custom.subtitle}
                    onChange={(e) => patchCustom({ subtitle: e.target.value })}
                    placeholder="留空则不显示"
                  />
                </div>
              </div>
              <ImagePickerField
                id={`hero-avatar-${block.id}`}
                label="海报头像（选填）"
                value={custom.avatar}
                onChange={(avatar) => patchCustom({ avatar })}
                kind="image"
              />
              {custom.form === "fullscreen" ? (
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <label className="flex items-center gap-2 text-xs text-foreground">
                    <Switch
                      checked={showSocialLinks}
                      onCheckedChange={(checked) =>
                        onChange({ ...block, showSocialLinks: checked })
                      }
                    />
                    <span>显示社交链接</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-foreground">
                    <Switch
                      checked={block.showLiveText}
                      onCheckedChange={(showLiveText) =>
                        onChange({ ...block, showLiveText })
                      }
                    />
                    <span>嵌入一言胶囊</span>
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}

          <HeroPaddingDrawer
            open={paddingOpen}
            onOpenChange={setPaddingOpen}
            padding={block.padding}
            onChange={(padding) => onChange({ ...block, padding })}
          />
          <HeroLayersDrawer
            open={layersOpen}
            onOpenChange={setLayersOpen}
            layers={layers}
            onChange={(nextLayers) => onChange({ ...block, layers: nextLayers })}
          />
          <HeroAdaptiveTitleDrawer
            open={titleOpen}
            onOpenChange={setTitleOpen}
            config={block.adaptiveTitle}
            onChange={(adaptiveTitle) => onChange({ ...block, adaptiveTitle })}
          />
        </div>
      )}
    </div>
  );
}

const SAFE_DEFAULT_PROFILE: Profile = {
  ...DEFAULT_PROFILE,
  links: {
    ...DEFAULT_PROFILE.links,
    custom: DEFAULT_PROFILE.links.custom.filter(
      (link) => !link.href.toLowerCase().startsWith("mailto:"),
    ),
  },
};

export function ProfileBlockEditor({
  block,
  onChange,
}: {
  block: PageProfileBlock;
  onChange: (next: PageProfileBlock) => void;
}) {
  const custom: Profile = block.custom ?? SAFE_DEFAULT_PROFILE;

  function patchCustom(patch: Partial<Profile>): void {
    onChange({
      ...block,
      source: "custom",
      custom: { ...custom, ...patch },
    });
  }

  return (
    <div className="space-y-4">
      <div className="max-w-xs space-y-1.5">
        <Label>配置来源</Label>
        <Select
          value={block.source}
          items={SOURCE_OPTIONS}
          onValueChange={(next) => {
            if (!next) return;
            const source = next as "site" | "custom";
            onChange({
              ...block,
              source,
              custom: source === "custom" ? custom : block.custom,
            });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SOURCE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {block.source === "site" ? (
        <p className="text-xs text-muted-foreground">
          当前跟随「外观 / 首页设计 / 站点默认站长名片」配置。
        </p>
      ) : (
        <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>昵称</Label>
              <Input
                value={custom.name}
                onChange={(e) => patchCustom({ name: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label>Handle</Label>
              <Input
                value={custom.handle}
                onChange={(e) => patchCustom({ handle: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label>正在进行（Working on）</Label>
            <Input
              value={custom.workingOn}
              onChange={(e) => patchCustom({ workingOn: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label>简介</Label>
            <Textarea
              rows={2}
              value={custom.bio}
              onChange={(e) => patchCustom({ bio: e.target.value })}
            />
          </div>
          <ImagePickerField
            id={`profile-avatar-${block.id}`}
            label="头像"
            value={custom.avatar}
            onChange={(avatar) => patchCustom({ avatar })}
            kind="image"
          />
        </div>
      )}
    </div>
  );
}

export function HeadingBlockEditor({
  block,
  onChange,
}: {
  block: PageHeadingBlock;
  onChange: (next: PageHeadingBlock) => void;
}) {
  const fontStyle: PageHeadingFontStyle = block.fontStyle ?? "sans";

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label>眉标（Eyebrow）</Label>
          <Input
            value={block.eyebrow}
            maxLength={60}
            placeholder="例如：Writing"
            onChange={(e) => onChange({ ...block, eyebrow: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label>对齐方式</Label>
          <Select
            value={block.align}
            items={ALIGN_OPTIONS}
            onValueChange={(next) => {
              if (next) {
                onChange({ ...block, align: next as "left" | "center" });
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
          <Label>字体风格</Label>
          <Select
            value={fontStyle}
            items={HEADING_FONT_OPTIONS}
            onValueChange={(next) => {
              if (next) {
                onChange({
                  ...block,
                  fontStyle: next as PageHeadingFontStyle,
                });
              }
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HEADING_FONT_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-1">
        <Label>标题</Label>
        <Input
          value={block.title}
          maxLength={120}
          placeholder="例如：最新文章"
          onChange={(e) => onChange({ ...block, title: e.target.value })}
        />
      </div>
      <div className="space-y-1">
        <Label>描述</Label>
        <Textarea
          rows={2}
          value={block.description}
          maxLength={300}
          placeholder="可选说明文案；三行均留空时前台不占位。"
          onChange={(e) => onChange({ ...block, description: e.target.value })}
        />
      </div>
    </div>
  );
}

export function LiveTextBlockEditor({
  block,
  onChange,
}: {
  block: PageLiveTextBlock;
  onChange: (next: PageLiveTextBlock) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label>展示形态</Label>
        <Select
          value={block.variant}
          items={LIVETEXT_VARIANT_OPTIONS}
          onValueChange={(next) => {
            if (next) {
              onChange({ ...block, variant: next as "banner" | "capsule" });
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LIVETEXT_VARIANT_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label>轮播条数（1–12）</Label>
        <Input
          type="number"
          min={1}
          max={12}
          value={block.limit}
          onChange={(e) =>
            onChange({
              ...block,
              limit: Math.max(1, Math.min(12, Number(e.target.value) || 6)),
            })
          }
        />
      </div>
    </div>
  );
}

export function GalleryBlockEditor({
  block,
  onChange,
}: {
  block: PageGalleryBlock;
  onChange: (next: PageGalleryBlock) => void;
}) {
  return (
    <div className="max-w-xs space-y-1">
      <Label>显示照片数（1–12）</Label>
      <Input
        type="number"
        min={1}
        max={12}
        value={block.limit}
        onChange={(e) =>
          onChange({
            ...block,
            limit: Math.max(1, Math.min(12, Number(e.target.value) || 7)),
          })
        }
      />
      <p className="text-xs text-muted-foreground">
        读取站内相册最新照片，首张通栏、其余网格排布。
      </p>
    </div>
  );
}

export function MomentsBlockEditor({
  block,
  onChange,
}: {
  block: PageMomentsBlock;
  onChange: (next: PageMomentsBlock) => void;
}) {
  return (
    <div className="max-w-xs space-y-1">
      <Label>显示动态条数（1–10）</Label>
      <Input
        type="number"
        min={1}
        max={10}
        value={block.limit}
        onChange={(e) =>
          onChange({
            ...block,
            limit: Math.max(1, Math.min(10, Number(e.target.value) || 3)),
          })
        }
      />
      <p className="text-xs text-muted-foreground">
        按发布时间倒序展示站内已发布动态。
      </p>
    </div>
  );
}

export function UpdateFrequencyBlockEditor({
  block,
  onChange,
}: {
  block: PageUpdateFrequencyBlock;
  onChange: (next: PageUpdateFrequencyBlock) => void;
}) {
  const style: PageUpdateFrequencyStyle = block.style ?? "bars";

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label>可选标题覆盖</Label>
        <Input
          value={block.title}
          maxLength={80}
          placeholder="留空则使用组件默认标题"
          onChange={(e) => onChange({ ...block, title: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label>展示样式</Label>
        <Select
          value={style}
          items={UPDATE_FREQ_STYLE_OPTIONS}
          onValueChange={(next) => {
            if (next) {
              onChange({
                ...block,
                style: next as PageUpdateFrequencyStyle,
              });
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {UPDATE_FREQ_STYLE_OPTIONS.map((opt) => (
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
