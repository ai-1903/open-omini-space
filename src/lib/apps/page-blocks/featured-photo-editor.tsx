"use client";

import { SlidersHorizontalIcon } from "lucide-react";
import * as React from "react";

import { ImagePickerField } from "@/components/media/image-picker-field";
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
import { SideDrawer } from "@/components/ui/side-drawer";
import { Switch } from "@/components/ui/switch";

import {
  newBlockId,
  PAGE_FEATURED_PHOTO_ASPECTS,
  type PageFeaturedPhotoAspect,
  type PageFeaturedPhotoBlock,
  type PageFeaturedPhotoExifOverride,
} from "./contract";

const ASPECT_LABELS: Record<PageFeaturedPhotoAspect, string> = {
  auto: "原图比例",
  "16:9": "16:9 宽屏",
  "3:2": "3:2 经典相机",
  "4:3": "4:3 画幅",
};

export function emptyFeaturedPhotoBlock(): PageFeaturedPhotoBlock {
  return {
    id: newBlockId(),
    type: "featuredPhoto",
    mediaUrl: "",
    alt: "",
    caption: "",
    aspectRatio: "auto",
    showExif: true,
    enableLightbox: true,
  };
}

export function FeaturedPhotoBlockEditor({
  block,
  onChange,
}: {
  block: PageFeaturedPhotoBlock;
  onChange: (next: PageFeaturedPhotoBlock) => void;
}) {
  const baseId = `featured-photo-${block.id}`;
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  const aspect: PageFeaturedPhotoAspect = block.aspectRatio ?? "auto";
  const showExif = block.showExif ?? true;
  const enableLightbox = block.enableLightbox ?? true;
  const exif: PageFeaturedPhotoExifOverride = block.exifOverride ?? {};

  function patch(partial: Partial<PageFeaturedPhotoBlock>): void {
    onChange({ ...block, ...partial });
  }

  function patchExif(partial: Partial<PageFeaturedPhotoExifOverride>): void {
    patch({ exifOverride: { ...exif, ...partial } });
  }

  const summaryParts = [
    `画幅：${ASPECT_LABELS[aspect]}`,
    showExif ? "悬停显示 EXIF" : "隐藏 EXIF",
    enableLightbox ? "支持灯箱" : "禁用灯箱",
  ];

  return (
    <div className="space-y-4">
      <ImagePickerField
        id={`${baseId}-media`}
        label="选择照片"
        value={block.mediaUrl}
        onChange={(mediaUrl) => patch({ mediaUrl })}
        kind="image"
        rawAddress
      />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-[10rem] flex-1 space-y-1.5">
          <Label htmlFor={`${baseId}-aspect`}>画幅比例</Label>
          <Select
            value={aspect}
            items={PAGE_FEATURED_PHOTO_ASPECTS.map((ratio) => ({
              value: ratio,
              label: ASPECT_LABELS[ratio],
            }))}
            onValueChange={(next) => {
              if (next) patch({ aspectRatio: next as PageFeaturedPhotoAspect });
            }}
          >
            <SelectTrigger id={`${baseId}-aspect`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_FEATURED_PHOTO_ASPECTS.map((ratio) => (
                <SelectItem key={ratio} value={ratio}>
                  {ASPECT_LABELS[ratio]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setDrawerOpen(true)}
        >
          <SlidersHorizontalIcon className="size-3.5" data-icon="inline-start" />
          EXIF 与展示配置
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">{summaryParts.join(" · ")}</p>

      <SideDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="高级照片配置"
        description="默认自动读取站内相册已解析的 EXIF；手动填写可覆盖或补充外部图片的拍摄参数。"
        className="max-w-md"
      >
        <div className="space-y-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 p-3">
              <div className="space-y-0.5">
                <Label htmlFor={`${baseId}-show-exif`}>悬停显示拍摄参数</Label>
                <p className="text-xs text-muted-foreground">
                  悬停时底部浮现柔和深色渐变与居中 EXIF 信息。
                </p>
              </div>
              <Switch
                id={`${baseId}-show-exif`}
                checked={showExif}
                onCheckedChange={(checked) => patch({ showExif: checked })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 p-3">
              <div className="space-y-0.5">
                <Label htmlFor={`${baseId}-lightbox`}>点击查看大图（灯箱）</Label>
                <p className="text-xs text-muted-foreground">
                  开启后访客可点击画框以全屏光箱浏览原图。
                </p>
              </div>
              <Switch
                id={`${baseId}-lightbox`}
                checked={enableLightbox}
                onCheckedChange={(checked) => patch({ enableLightbox: checked })}
              />
            </div>
          </div>

          <div className="space-y-3 border-t border-border/60 pt-4">
            <p className="text-sm font-medium">文本与说明</p>
            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-alt`}>替代文本（Alt）</Label>
              <Input
                id={`${baseId}-alt`}
                value={block.alt ?? ""}
                placeholder="用于无障碍朗读与图片无法加载时的提示"
                onChange={(e) => patch({ alt: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-caption`}>底部图注（选填）</Label>
              <Input
                id={`${baseId}-caption`}
                value={block.caption ?? ""}
                placeholder="例如：江之电车窗外的海面"
                onChange={(e) => patch({ caption: e.target.value })}
              />
            </div>
          </div>

          <div className="space-y-3 border-t border-border/60 pt-4">
            <p className="text-sm font-medium">EXIF 参数覆盖（选填）</p>
            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-camera`}>相机 / 设备型号</Label>
              <Input
                id={`${baseId}-camera`}
                value={exif.camera ?? ""}
                placeholder="例如：Apple iPhone 17"
                onChange={(e) => patchExif({ camera: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-focal`}>焦段</Label>
                <Input
                  id={`${baseId}-focal`}
                  value={exif.focalLength ?? ""}
                  placeholder="52mm"
                  onChange={(e) => patchExif({ focalLength: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-aperture`}>光圈</Label>
                <Input
                  id={`${baseId}-aperture`}
                  value={exif.aperture ?? ""}
                  placeholder="f/1.6"
                  onChange={(e) => patchExif({ aperture: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-shutter`}>快门</Label>
                <Input
                  id={`${baseId}-shutter`}
                  value={exif.shutter ?? ""}
                  placeholder="1/60s"
                  onChange={(e) => patchExif({ shutter: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-iso`}>ISO</Label>
                <Input
                  id={`${baseId}-iso`}
                  value={exif.iso ?? ""}
                  placeholder="64"
                  onChange={(e) => patchExif({ iso: e.target.value })}
                />
              </div>
            </div>
          </div>
        </div>
      </SideDrawer>
    </div>
  );
}
