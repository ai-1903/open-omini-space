"use client";

import { ImageUpIcon, Loader2Icon } from "lucide-react";
import * as React from "react";
import { useActionState } from "react";

import { AnimatedBackdrop } from "@/components/backgrounds/animated-backdrop";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ColorField } from "@/components/ui/color-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  saveBackgroundAction,
  type BackgroundFormState,
} from "@/lib/actions/background";
import { uploadSiteImageAction } from "@/lib/actions/structured";
import { UPLOAD_FIELD } from "@/lib/validation/structured";
import {
  BACKGROUND_EFFECTS,
  BACKGROUND_TYPES,
  backgroundToCss,
  parseBackground,
  type Background,
  type BackgroundEffectId,
  type BackgroundType,
} from "@/lib/validation/background";

/**
 * 仪表盘登录背景的编辑器。
 *
 * 这是设置页里唯一一个需要专门界面的配置项 —— 它的值是一个联合类型，通用渲染
 * 器只能给出一个 JSON 文本框。其余设置仍然由注册表驱动。
 *
 * ── 关于草稿状态 ────────────────────────────────────────────────────────
 * 五种类型各有各的字段，本地状态把它们**全部**保住，而不是切类型就丢掉。这样
 * 「切走看一眼再切回来」不会把已经填好的地址或调好的颜色清空 —— 表单里丢内容
 * 是最让人恼火的一类小问题。
 */

type Draft = {
  type: BackgroundType;
  color: string;
  gradientFrom: string;
  gradientTo: string;
  gradientAngle: string;
  imageSrc: string;
  imagePosition: "center" | "top" | "bottom" | "left" | "right";
  imageSize: "cover" | "contain" | "auto";
  effect: BackgroundEffectId;
  intensity: string;
};

const FALLBACKS = {
  color: "#0a0a0f",
  gradientFrom: "#0b1220",
  gradientTo: "#1e3a8a",
  gradientAngle: "135",
  imageSrc: "/images/bg.jpg",
  imagePosition: "center" as const,
  imageSize: "cover" as const,
  effect: "particles" as BackgroundEffectId,
  intensity: "1",
};

function initialDraft(value: unknown): Draft {
  const background = parseBackground(value);

  return {
    type: background.type,
    color: background.type === "color" ? background.value : FALLBACKS.color,
    gradientFrom:
      background.type === "gradient"
        ? background.from
        : FALLBACKS.gradientFrom,
    gradientTo:
      background.type === "gradient" ? background.to : FALLBACKS.gradientTo,
    gradientAngle:
      background.type === "gradient"
        ? String(background.angle)
        : FALLBACKS.gradientAngle,
    imageSrc:
      background.type === "image" ? background.value : FALLBACKS.imageSrc,
    imagePosition:
      background.type === "image"
        ? background.position
        : FALLBACKS.imagePosition,
    imageSize:
      background.type === "image" ? background.size : FALLBACKS.imageSize,
    effect:
      background.type === "effect" ? background.effect : FALLBACKS.effect,
    intensity:
      background.type === "effect"
        ? String(background.intensity)
        : FALLBACKS.intensity,
  };
}

/** The draft as the schema's shape. Used for the preview only. */
function draftToBackground(draft: Draft): Background | null {
  const candidate =
    draft.type === "none"
      ? { type: "none" }
      : draft.type === "color"
        ? { type: "color", value: draft.color }
        : draft.type === "gradient"
          ? {
              type: "gradient",
              from: draft.gradientFrom,
              to: draft.gradientTo,
              angle: draft.gradientAngle,
            }
          : draft.type === "image"
            ? {
                type: "image",
                value: draft.imageSrc,
                position: draft.imagePosition,
                size: draft.imageSize,
              }
            : {
                type: "effect",
                effect: draft.effect,
                intensity: draft.intensity,
              };

  const parsed = parseBackground(candidate);
  // `parseBackground` falls back to the default image on failure, which would
  // make a half-typed colour look like it worked. Detect that instead: a draft
  // that will not parse shows an explicit "preview unavailable".
  return parsed.type === "image" && draft.type !== "image" ? null : parsed;
}

export function BackgroundEditor({
  value,
  hint,
}: {
  value: unknown;
  /** 「支持哪几种格式、单个文件多大」—— 服务端按当前设置算好，见 `site-icon-editor` 里那段。 */
  hint: string | null;
}) {
  const toast = useToast();

  const [state, formAction, pending] = useActionState<
    BackgroundFormState,
    FormData
  >(saveBackgroundAction, null);

  const [draft, setDraft] = React.useState(() => initialDraft(value));
  const [uploading, setUploading] = React.useState(false);

  const handled = React.useRef<BackgroundFormState>(null);

  React.useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (!state) return;

    if (state.ok) toast.success("背景已保存");
    else toast.error("保存失败", state.message);
  }, [state, toast]);

  const set = <K extends keyof Draft>(key: K, next: Draft[K]) =>
    setDraft((previous) => ({ ...previous, [key]: next }));

  async function handleUpload(file: File) {
    setUploading(true);
    try {
      const data = new FormData();
      data.set(UPLOAD_FIELD, file);

      const result = await uploadSiteImageAction(data);

      if (result.ok) {
        set("imageSrc", result.data.url);
        set("type", "image");
        toast.success("图片已上传", "确认无误后，保存背景即可生效。");
      } else {
        toast.error("上传失败", result.message);
      }
    } finally {
      setUploading(false);
    }
  }

  const preview = draftToBackground(draft);
  const fieldErrors = state && !state.ok ? state.fieldErrors : undefined;

  return (
    <div className="space-y-5">
      {/* ── 预览 ──────────────────────────────────────────────────────── */}
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <div
            className="relative h-56 w-full overflow-hidden bg-muted"
            style={preview ? backgroundToCss(preview) : undefined}
          >
            {preview?.type === "effect" ? (
              <AnimatedBackdrop
                effect={preview.effect}
                intensity={preview.intensity}
              />
            ) : null}

            {preview === null ? (
              <div className="absolute inset-0 grid place-items-center bg-muted text-sm text-muted-foreground">
                配置尚未完整，预览不可用。
              </div>
            ) : null}

            {/*
              一块示例玻璃压在背景上。背景单独的观感不代表什么 —— 真正要判断的
              是「这块半透明玻璃压上去之后还读不读得出来」。
            */}
            <div className="absolute inset-x-6 bottom-6 flex items-center gap-3 rounded-xl bg-black/35 p-4 backdrop-blur-[23px] saturate-150">
              <span className="grid size-9 place-items-center rounded-full bg-white/15 text-xs text-white/70">
                站
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm text-white/90">示例标题</p>
                <p className="truncate text-xs text-white/50">
                  背景之上，文字是否仍然可读
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── 配置 ──────────────────────────────────────────────────────── */}
      <form action={formAction} className="space-y-5">
        <input type="hidden" name="type" value={draft.type} />

        <Card>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="background-type">背景类型</Label>
              <Select
                value={draft.type}
                onValueChange={(next) =>
                  set("type", (next ?? "none") as BackgroundType)
                }
                items={BACKGROUND_TYPES}
              >
                <SelectTrigger id="background-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BACKGROUND_TYPES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {draft.type === "color" ? (
              <ColorField
                id="background-color"
                name="value"
                label="颜色"
                value={draft.color}
                onChange={(next) => set("color", next)}
              />
            ) : null}

            {draft.type === "gradient" ? (
              <div className="space-y-4">
                <ColorField
                  id="background-from"
                  name="from"
                  label="起始颜色"
                  value={draft.gradientFrom}
                  onChange={(next) => set("gradientFrom", next)}
                />
                <ColorField
                  id="background-to"
                  name="to"
                  label="结束颜色"
                  value={draft.gradientTo}
                  onChange={(next) => set("gradientTo", next)}
                />
                <div className="space-y-2">
                  <Label htmlFor="background-angle">角度</Label>
                  <div className="flex items-center gap-3">
                    <Slider
                      id="background-angle"
                      min={0}
                      max={360}
                      step={5}
                      value={draft.gradientAngle}
                      aria-label="渐变角度"
                      onChange={(event) =>
                        set("gradientAngle", event.target.value)
                      }
                      className="flex-1"
                    />
                    <span className="w-14 shrink-0 text-right text-xs text-muted-foreground">
                      {draft.gradientAngle}°
                    </span>
                  </div>
                  {/* The range input above is what the user drags; this is what
                      the form actually submits, since a range only reports its
                      value while it is mounted and we want the number explicit. */}
                  <input
                    type="hidden"
                    name="angle"
                    value={draft.gradientAngle}
                  />
                </div>
              </div>
            ) : null}

            {draft.type === "image" ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="background-src">图片地址</Label>
                  <Input
                    id="background-src"
                    name="value"
                    value={draft.imageSrc}
                    onChange={(event) => set("imageSrc", event.target.value)}
                    placeholder="/images/bg.jpg 或 https://…"
                    className="font-mono text-sm"
                    aria-invalid={Boolean(fieldErrors?.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    站内路径以 / 开头；远程图片使用以 http(s) 开头的完整地址。
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uploading}
                    nativeButton={false}
                    render={
                      <label
                        htmlFor="background-upload"
                        className="cursor-pointer"
                      />
                    }
                  >
                    {uploading ? (
                      <Loader2Icon className="animate-spin" />
                    ) : (
                      <ImageUpIcon />
                    )}
                    {uploading ? "上传中…" : "上传图片"}
                  </Button>
                  <input
                    id="background-upload"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/avif"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void handleUpload(file);
                      // Reset so picking the same file twice still fires.
                      event.target.value = "";
                    }}
                  />
                  {hint ? (
                    <p className="text-xs text-muted-foreground">{hint}</p>
                  ) : null}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="background-position">位置</Label>
                    <Select
                      name="position"
                      value={draft.imagePosition}
                      onValueChange={(next) =>
                        set(
                          "imagePosition",
                          (next ?? "center") as Draft["imagePosition"],
                        )
                      }
                      items={[
                        { value: "center", label: "居中" },
                        { value: "top", label: "靠上" },
                        { value: "bottom", label: "靠下" },
                        { value: "left", label: "靠左" },
                        { value: "right", label: "靠右" },
                      ]}
                    >
                      <SelectTrigger id="background-position" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="center">居中</SelectItem>
                        <SelectItem value="top">靠上</SelectItem>
                        <SelectItem value="bottom">靠下</SelectItem>
                        <SelectItem value="left">靠左</SelectItem>
                        <SelectItem value="right">靠右</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="background-size">填充方式</Label>
                    <Select
                      name="size"
                      value={draft.imageSize}
                      onValueChange={(next) =>
                        set("imageSize", (next ?? "cover") as Draft["imageSize"])
                      }
                      items={[
                        { value: "cover", label: "铺满（裁切）" },
                        { value: "contain", label: "完整显示（留边）" },
                        { value: "auto", label: "原始尺寸" },
                      ]}
                    >
                      <SelectTrigger id="background-size" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="cover">铺满（裁切）</SelectItem>
                        <SelectItem value="contain">完整显示（留边）</SelectItem>
                        <SelectItem value="auto">原始尺寸</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            ) : null}

            {draft.type === "effect" ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="background-effect">效果</Label>
                  <Select
                    name="effect"
                    value={draft.effect}
                    onValueChange={(next) =>
                      set("effect", (next ?? "particles") as BackgroundEffectId)
                    }
                    items={BACKGROUND_EFFECTS.map(({ id, label }) => ({
                      value: id,
                      label,
                    }))}
                  >
                    <SelectTrigger id="background-effect" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BACKGROUND_EFFECTS.map((effect) => (
                        <SelectItem key={effect.id} value={effect.id}>
                          {effect.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {
                      BACKGROUND_EFFECTS.find(
                        (effect) => effect.id === draft.effect,
                      )?.description
                    }
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="background-intensity">强度</Label>
                  <div className="flex items-center gap-3">
                    <Slider
                      id="background-intensity"
                      min={0.2}
                      max={2}
                      step={0.1}
                      value={draft.intensity}
                      aria-label="动态效果强度"
                      onChange={(event) =>
                        set("intensity", event.target.value)
                      }
                      className="flex-1"
                    />
                    <span className="w-14 shrink-0 text-right text-xs text-muted-foreground">
                      ×{draft.intensity}
                    </span>
                  </div>
                  <input
                    type="hidden"
                    name="intensity"
                    value={draft.intensity}
                  />
                </div>

                <p className="rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
                  动态效果自带深色底，不受站点主题明暗影响。
                </p>
              </div>
            ) : null}

            {draft.type === "none" ? (
              <p className="text-sm text-muted-foreground">
                不铺设任何背景；登录页使用主题的默认底色。
              </p>
            ) : null}
          </CardContent>
        </Card>

        <div className="flex items-center gap-3 border-t border-border py-3">
          <Button type="submit" disabled={pending}>
            {pending ? "保存中…" : "保存背景"}
          </Button>
          <p className="text-xs text-muted-foreground">
            保存后，后台登录页将立即生效。
          </p>
        </div>
      </form>
    </div>
  );
}
