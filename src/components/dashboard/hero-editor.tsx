"use client";

import { ImageUpIcon, Loader2Icon, VideoIcon } from "lucide-react";
import * as React from "react";

import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { useToast } from "@/components/feedback/toast";
import { Hero } from "@/components/hero";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import {
  uploadSiteImageAction,
  uploadSiteVideoAction,
} from "@/lib/actions/structured";
import type { SocialEntry } from "@/lib/settings/chrome";
import {
  HERO_BACKDROPS,
  HERO_FORMS,
  HERO_MEDIA_TYPES,
  type Hero as HeroConfig,
  type HeroBackdrop,
  type HeroForm,
  type HeroMedia,
  type HeroMediaType,
} from "@/lib/settings/hero";
import { parseHero } from "@/lib/validation/hero";
import { UPLOAD_FIELD } from "@/lib/validation/structured";

/**
 * 首页 Hero 的编辑器。
 *
 * ── 顶部那块示意图就是真的 Hero ──────────────────────────────────────────
 * 用的是首页那个 `<Hero>` 本身（`preview` 只把全屏形态的高度换成一个固定值、并且不让
 * 图片抢加载优先级），不是照着它另画一份。Hero 有「两种形态 × 两种媒体 × 两种底色」
 * 的组合，抄出来的预览迟早会在某个组合上与真页面对不上 —— 而那种偏差要刚好切到那一组
 * 设置才看得见。
 *
 * 它跟着本地草稿走，所以换下拉框时立刻变，不用保存、也不用去前台刷新。
 */
export function HeroEditor({
  value,
  siteName,
  tagline,
  social,
  imageHint,
  videoHint,
}: {
  value: unknown;
  siteName: string;
  tagline: string;
  /** 图片那一档的「支持 X。单个文件不超过 Y。」—— 见 `site-icon-editor` 里那段。 */
  imageHint: string | null;
  /** 视频那一档的同一句。 */
  videoHint: string | null;
  /** 首屏海报底部那排社交入口。与首页读的是同一份清单。 */
  social: readonly SocialEntry[];
}) {
  const [draft, setDraft] = React.useState<HeroConfig>(() => parseHero(value));

  const set = <K extends keyof HeroConfig>(key: K, next: HeroConfig[K]) =>
    setDraft((previous) => ({ ...previous, [key]: next }));

  const setMedia = <K extends keyof HeroMedia>(
    key: K,
    next: HeroMedia[K],
  ) => setDraft((previous) => ({ ...previous, media: { ...previous.media, [key]: next } }));

  const isFullscreen = draft.form === "fullscreen";
  const isVideo = draft.media.type === "video";

  return (
    <div className="space-y-8">
      {/* ── 示意图 ─────────────────────────────────────────────────────── */}
      <section className="space-y-3">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          当前效果
        </h2>
        {/*
          不套卡片边框：横幅形态自带 `pt-12`/`pt-16` 的留白，塞进一个带边框的盒子里会
          变成一坨挤在中间的内容。让它按自己的排布渲染，看到的就是前台的样子。
        */}
        <Hero
          hero={draft}
          siteName={siteName}
          tagline={tagline}
          social={social}
          preview
        />
      </section>

      {/* ── 配置 ──────────────────────────────────────────────────────── */}
      <StructuredSettingForm
        settingKey="appearance.hero"
        draft={draft}
        savedHint="首页首屏将立即更新。"
      >
        <Card>
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="hero-form">形态</Label>
              <Select
                value={draft.form}
                onValueChange={(next) =>
                  set("form", (next ?? "banner") as HeroForm)
                }
                // `items` 是收起态显示中文标签的必要条件 —— Base UI 从已渲染的
                // `SelectItem` 上取标签，而弹出层要打开才挂载。
                items={HERO_FORMS.map(({ id, label }) => ({ value: id, label }))}
              >
                <SelectTrigger id="hero-form" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {HERO_FORMS.map((form) => (
                    <SelectItem key={form.id} value={form.id}>
                      {form.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {HERO_FORMS.find((form) => form.id === draft.form)?.description}
              </p>
            </div>

            {/* ── 媒体 ──────────────────────────────────────────────────── */}
            <div className="space-y-4 border-t border-border pt-6">
              <div className="space-y-2">
                <Label htmlFor="hero-media-type">媒体类型</Label>
                <Select
                  value={draft.media.type}
                  onValueChange={(next) => {
                    const type = (next ?? "image") as HeroMediaType;
                    setMedia("type", type);
                    // 换类型时清掉封面：它是视频专用的，留着会让一份「图片」配置里
                    // 藏着一个谁也看不见的字段。
                    if (type === "image") setMedia("poster", "");
                  }}
                  items={HERO_MEDIA_TYPES.map(({ id, label }) => ({
                    value: id,
                    label,
                  }))}
                >
                  <SelectTrigger id="hero-media-type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {HERO_MEDIA_TYPES.map((type) => (
                      <SelectItem key={type.id} value={type.id}>
                        {type.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="hero-media-src">
                  {isVideo ? "视频地址" : "图片地址"}
                </Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    id="hero-media-src"
                    value={draft.media.src}
                    onChange={(event) => setMedia("src", event.target.value)}
                    placeholder="/images/hero.jpg 或 https://…"
                    className="min-w-0 flex-1 font-mono text-sm"
                  />
                  <UploadButton
                    kind={isVideo ? "video" : "image"}
                    onUploaded={(url) => setMedia("src", url)}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {isVideo
                    ? `${videoHint ?? ""}将自动循环播放并静音，不显示播放控件。`
                    : imageHint}
                </p>
              </div>

              {isVideo ? (
                <div className="space-y-2">
                  <Label htmlFor="hero-media-poster">视频封面（可选）</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id="hero-media-poster"
                      value={draft.media.poster}
                      onChange={(event) =>
                        setMedia("poster", event.target.value)
                      }
                      placeholder="视频就绪前所呈现的一张图"
                      className="min-w-0 flex-1 font-mono text-sm"
                    />
                    <UploadButton
                      kind="image"
                      onUploaded={(url) => setMedia("poster", url)}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    留空则视频就绪前呈现底色。
                  </p>
                </div>
              ) : null}
            </div>

            {/* ── 横幅专属 ──────────────────────────────────────────────── */}
            {isFullscreen ? null : (
              <div className="space-y-4 border-t border-border pt-6">
                <div className="space-y-2">
                  <Label htmlFor="hero-backdrop">通栏底色</Label>
                  <Select
                    value={draft.backdrop}
                    onValueChange={(next) =>
                      set("backdrop", (next ?? "diffuse") as HeroBackdrop)
                    }
                    items={HERO_BACKDROPS.map(({ id, label }) => ({
                      value: id,
                      label,
                    }))}
                  >
                    <SelectTrigger id="hero-backdrop" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {HERO_BACKDROPS.map((backdrop) => (
                        <SelectItem key={backdrop.id} value={backdrop.id}>
                          {backdrop.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {
                      HERO_BACKDROPS.find(
                        (backdrop) => backdrop.id === draft.backdrop,
                      )?.description
                    }
                    媒体未铺满时，所露出的即为此底色。
                  </p>
                </div>

                {draft.backdrop === "color" ? (
                  <ColorField
                    id="hero-backdrop-color"
                    label="底色"
                    value={draft.backdropColor}
                    onChange={(next) => set("backdropColor", next)}
                  />
                ) : null}
              </div>
            )}

            {/* ── 全屏海报专属 ──────────────────────────────────────────── */}
            {isFullscreen ? (
              <div className="space-y-4 border-t border-border pt-6">
                <div className="space-y-2">
                  <Label htmlFor="hero-title">海报标题</Label>
                  <Input
                    id="hero-title"
                    value={draft.title}
                    onChange={(event) => set("title", event.target.value)}
                    placeholder="留空则不呈现"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="hero-subtitle">海报副标题</Label>
                  <Input
                    id="hero-subtitle"
                    value={draft.subtitle}
                    onChange={(event) => set("subtitle", event.target.value)}
                    placeholder="留空则不呈现"
                  />
                  <p className="text-xs text-muted-foreground">
                    两处均留空时，即为一幅纯图海报。
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="hero-avatar">右侧头像</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id="hero-avatar"
                      value={draft.avatar}
                      onChange={(event) => set("avatar", event.target.value)}
                      placeholder="/images/avatar.jpg 或 https://…"
                      className="min-w-0 flex-1 font-mono text-sm"
                    />
                    <UploadButton
                      kind="image"
                      onUploaded={(url) => set("avatar", url)}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    留空则不放置头像，文字独占整行。
                  </p>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </StructuredSettingForm>
    </div>
  );
}

/**
 * 上传按钮。
 *
 * 落盘与类型/大小把关都在服务端的 Action 里（见 `services/site-assets.ts`），这里只
 * 负责选文件、显示进行中、把拿到的 URL 交回给调用方。URL 只是草稿的一部分 —— 真正的
 * 保存发生在按下「保存设置」时。
 */
function UploadButton({
  kind,
  onUploaded,
}: {
  kind: "image" | "video";
  onUploaded: (url: string) => void;
}) {
  const toast = useToast();
  const [uploading, setUploading] = React.useState(false);

  const inputId = `hero-upload-${kind}`;

  async function handleUpload(file: File) {
    setUploading(true);
    try {
      const data = new FormData();
      data.set(UPLOAD_FIELD, file);

      const result =
        kind === "video"
          ? await uploadSiteVideoAction(data)
          : await uploadSiteImageAction(data);

      if (result.ok) {
        onUploaded(result.data.url);
        toast.success("文件已上传", "确认无误后，保存设置即可生效。");
      } else {
        toast.error("上传失败", result.message);
      }
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={uploading}
        nativeButton={false}
        render={<label htmlFor={inputId} className="cursor-pointer" />}
      >
        {uploading ? (
          <Loader2Icon className="animate-spin" />
        ) : kind === "video" ? (
          <VideoIcon />
        ) : (
          <ImageUpIcon />
        )}
        {uploading ? "上传中…" : "上传"}
      </Button>
      <input
        id={inputId}
        type="file"
        accept={
          kind === "video"
            ? "video/mp4,video/webm"
            : "image/jpeg,image/png,image/webp,image/avif"
        }
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleUpload(file);
          // Reset so picking the same file twice still fires.
          event.target.value = "";
        }}
      />
    </>
  );
}
