"use client";

import { ImageUpIcon, Loader2Icon, VideoIcon } from "lucide-react";
import * as React from "react";

import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { useToast } from "@/components/feedback/toast";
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
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  uploadSiteImageAction,
  uploadSiteVideoAction,
} from "@/lib/actions/structured";
import {
  AUTO_MASK_DARK,
  AUTO_MASK_LIGHT,
  LOGIN_BACKGROUND_TYPES,
  LOGIN_BLUR_MAX,
  LOGIN_CHECKLIST_ITEM_MAX_LENGTH,
  LOGIN_CHECKLIST_MAX,
  LOGIN_COLOR_FALLBACK,
  LOGIN_GRADIENT_FROM_FALLBACK,
  LOGIN_GRADIENT_TO_FALLBACK,
  LOGIN_LAYOUTS,
  LOGIN_MASK_MODES,
  LOGIN_SATURATION_MAX,
  isMediaBackground,
  type LoginBackground,
  type LoginBackgroundType,
  type LoginMask,
  type LoginMaskMode,
  type LoginScreen,
} from "@/lib/settings/login-screen";
import { parseLoginScreen } from "@/lib/validation/login-screen";
import { UPLOAD_FIELD } from "@/lib/validation/structured";

/**
 * 独立登录页的编辑器。
 *
 * 该页只有一个设置项，值是排版、开关与背景的联合类型，通用渲染器给不出可用的控件，
 * 因此整页由本组件渲染。保存走 `StructuredSettingForm` 的统一入口：表单提交的是
 * 本地草稿序列化后的 JSON。
 */

/** 图片与视频之间的切换保留地址与三组参数，避免站长在两者之间来回试时丢配置。 */
function switchBackground(
  current: LoginBackground,
  type: LoginBackgroundType,
): LoginBackground {
  const media = isMediaBackground(current)
    ? { mask: current.mask, blur: current.blur, saturation: current.saturation }
    : { mask: { mode: "auto" } as LoginMask, blur: 100, saturation: 180 };

  const src =
    current.type === "image" || current.type === "video" ? current.src : "";

  switch (type) {
    case "diffuse":
      return { type };
    case "tech":
      return { type };
    case "color":
      return {
        type,
        color: current.type === "color" ? current.color : LOGIN_COLOR_FALLBACK,
      };
    case "gradient":
      return {
        type,
        from:
          current.type === "gradient" ? current.from : LOGIN_GRADIENT_FROM_FALLBACK,
        to: current.type === "gradient" ? current.to : LOGIN_GRADIENT_TO_FALLBACK,
        angle: current.type === "gradient" ? current.angle : 135,
      };
    case "image":
      return { type, src, ...media };
    case "video":
      return { type, src, ...media };
  }
}

export function LoginScreenEditor({ value }: { value: unknown }) {
  const [draft, setDraft] = React.useState<LoginScreen>(() =>
    parseLoginScreen(value),
  );

  const set = <K extends keyof LoginScreen>(key: K, next: LoginScreen[K]) =>
    setDraft((previous) => ({ ...previous, [key]: next }));

  const background = draft.background;
  const media = isMediaBackground(background) ? background : null;

  const setBackground = (next: LoginBackground) => set("background", next);

  const setMask = (next: LoginMask) => {
    if (!media) return;
    setBackground({ ...media, mask: next } as LoginBackground);
  };

  const mask: LoginMask = media?.mask ?? { mode: "auto" };
  const custom = mask.mode === "custom" ? mask : null;

  return (
    <StructuredSettingForm
      settingKey="appearance.loginScreen"
      draft={draft}
      savedHint="独立登录页将立即更新。"
    >
      <div className="space-y-6">
        <Card>
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="login-layout">排版布局</Label>
              <Select
                value={draft.layout}
                onValueChange={(next) =>
                  set("layout", (next ?? "split") as LoginScreen["layout"])
                }
                items={LOGIN_LAYOUTS.map(({ id, label }) => ({
                  value: id,
                  label,
                }))}
              >
                <SelectTrigger id="login-layout" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LOGIN_LAYOUTS.map((layout) => (
                    <SelectItem key={layout.id} value={layout.id}>
                      {layout.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {LOGIN_LAYOUTS.find((layout) => layout.id === draft.layout)?.description}
              </p>
            </div>

            <ToggleRow
              id="login-hide-title"
              label="隐藏标题"
              description="两种布局都生效。"
              checked={draft.hideTitle}
              onChange={(next) => set("hideTitle", next)}
            />

            <div className="space-y-3">
              <div className="space-y-1">
                <Label>打勾列表</Label>
                <p className="text-xs text-muted-foreground">
                  两侧布局在左侧下方逐条列出；中心布局不显示。条目清空后该列表整块不显示。
                </p>
              </div>

              <RepeatableList
                items={draft.checklist}
                onChange={(items) => set("checklist", items)}
                createItem={() => ""}
                renderItem={(item, index) => (
                  <Input
                    value={item}
                    maxLength={LOGIN_CHECKLIST_ITEM_MAX_LENGTH}
                    placeholder="例如：管理个人资料"
                    aria-label={`第 ${index + 1} 条的文本`}
                    onChange={(event) => {
                      const next = [...draft.checklist];
                      next[index] = event.target.value;
                      set("checklist", next);
                    }}
                  />
                )}
                labelOf={(item, index) =>
                  item.trim() === "" ? `第 ${index + 1} 条` : item
                }
                addLabel="添加一条"
                emptyLabel="暂无条目。留空时前台不显示该列表。"
                max={LOGIN_CHECKLIST_MAX}
              />
            </div>

            <ToggleRow
              id="login-wide-icon"
              label="使用独立横版图标"
              description="用横版图标替换正方形站点图标。留空时回退站点图标。"
              checked={draft.wideIcon}
              onChange={(next) => set("wideIcon", next)}
            />

            {draft.wideIcon ? (
              <div className="space-y-4 border-t border-border pt-5">
                <AssetField
                  id="login-wide-icon-light"
                  label="横版图标浅色版本"
                  value={draft.wideIconLight}
                  onChange={(next) => set("wideIconLight", next)}
                />
                <AssetField
                  id="login-wide-icon-dark"
                  label="横版图标深色版本"
                  value={draft.wideIconDark}
                  onChange={(next) => set("wideIconDark", next)}
                />
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-6">
            <ToggleRow
              id="login-footer"
              label="独立页脚"
              description="在页面底部呈现一条与站点页脚无关的文案。"
              checked={draft.standaloneFooter}
              onChange={(next) => set("standaloneFooter", next)}
            />

            {draft.standaloneFooter ? (
              <div className="space-y-2">
                <Label htmlFor="login-footer-text">页脚文案</Label>
                <Input
                  id="login-footer-text"
                  value={draft.footerText}
                  onChange={(event) => set("footerText", event.target.value)}
                  placeholder="© {year} {site_name}"
                />
                <p className="text-xs text-muted-foreground">
                  可使用 {"{year}"} 与 {"{site_name}"}，也可以填写备案信息。
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="login-background-type">背景样式</Label>
              <Select
                value={background.type}
                onValueChange={(next) =>
                  setBackground(
                    switchBackground(
                      background,
                      (next ?? "diffuse") as LoginBackgroundType,
                    ),
                  )
                }
                items={LOGIN_BACKGROUND_TYPES.map(({ id, label }) => ({
                  value: id,
                  label,
                }))}
              >
                <SelectTrigger id="login-background-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LOGIN_BACKGROUND_TYPES.map((type) => (
                    <SelectItem key={type.id} value={type.id}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {
                  LOGIN_BACKGROUND_TYPES.find((type) => type.id === background.type)
                    ?.description
                }
              </p>
            </div>

            {background.type === "color" ? (
              <ColorField
                id="login-background-color"
                label="背景颜色"
                value={background.color}
                onChange={(next) =>
                  setBackground({ type: "color", color: next })
                }
              />
            ) : null}

            {background.type === "gradient" ? (
              <div className="space-y-4">
                <ColorField
                  id="login-gradient-from"
                  label="起点颜色"
                  value={background.from}
                  onChange={(next) =>
                    setBackground({ ...background, from: next })
                  }
                />
                <ColorField
                  id="login-gradient-to"
                  label="终点颜色"
                  value={background.to}
                  onChange={(next) => setBackground({ ...background, to: next })}
                />
                <NumberRow
                  id="login-gradient-angle"
                  label="角度"
                  unit="度"
                  min={0}
                  max={360}
                  value={background.angle}
                  onChange={(next) =>
                    setBackground({ ...background, angle: next })
                  }
                />
              </div>
            ) : null}

            {media ? (
              <div className="space-y-5 border-t border-border pt-5">
                <div className="space-y-2">
                  <Label htmlFor="login-media-src">
                    {media.type === "video" ? "视频地址" : "图片地址"}
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id="login-media-src"
                      value={media.src}
                      onChange={(event) =>
                        setBackground({ ...media, src: event.target.value })
                      }
                      placeholder={
                        media.type === "video"
                          ? "/uploads/… 或 https://…"
                          : "/images/bg.jpg 或 https://…"
                      }
                      className="min-w-0 flex-1 font-mono text-sm"
                    />
                    <UploadButton
                      kind={media.type}
                      onUploaded={(url) =>
                        setBackground({ ...media, src: url })
                      }
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="login-mask-mode">背景遮罩</Label>
                  <Select
                    value={mask.mode}
                    onValueChange={(next) => {
                      const mode = (next ?? "auto") as LoginMaskMode;
                      setMask(
                        mode === "auto"
                          ? { mode: "auto" }
                          : {
                              mode: "custom",
                              light: { ...AUTO_MASK_LIGHT },
                              darkFollowsLight: false,
                              dark: { ...AUTO_MASK_DARK },
                            },
                      );
                    }}
                    items={LOGIN_MASK_MODES.map(({ id, label }) => ({
                      value: id,
                      label,
                    }))}
                  >
                    <SelectTrigger id="login-mask-mode" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LOGIN_MASK_MODES.map((mode) => (
                        <SelectItem key={mode.id} value={mode.id}>
                          {mode.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {
                      LOGIN_MASK_MODES.find((mode) => mode.id === mask.mode)
                        ?.description
                    }
                  </p>
                </div>

                {custom ? (
                  <div className="space-y-5">
                    <ColorField
                      id="login-mask-light"
                      label="浅色模式遮罩颜色"
                      value={custom.light.color}
                      onChange={(next) =>
                        setMask({
                          ...custom,
                          light: { ...custom.light, color: next },
                        })
                      }
                    />
                    <NumberRow
                      id="login-mask-light-opacity"
                      label="浅色模式遮罩不透明度"
                      unit="%"
                      min={0}
                      max={100}
                      value={custom.light.opacity}
                      onChange={(next) =>
                        setMask({
                          ...custom,
                          light: { ...custom.light, opacity: next },
                        })
                      }
                    />

                    <ToggleRow
                      id="login-mask-dark-follows"
                      label="应用浅色色调"
                      description="深色模式沿用浅色模式的遮罩颜色。"
                      checked={custom.darkFollowsLight}
                      onChange={(next) =>
                        setMask({ ...custom, darkFollowsLight: next })
                      }
                    />

                    {custom.darkFollowsLight ? null : (
                      <ColorField
                        id="login-mask-dark"
                        label="深色模式遮罩颜色"
                        value={custom.dark.color}
                        onChange={(next) =>
                          setMask({
                            ...custom,
                            dark: { ...custom.dark, color: next },
                          })
                        }
                      />
                    )}

                    <NumberRow
                      id="login-mask-dark-opacity"
                      label="深色模式遮罩不透明度"
                      unit="%"
                      min={0}
                      max={100}
                      value={custom.dark.opacity}
                      onChange={(next) =>
                        setMask({
                          ...custom,
                          dark: { ...custom.dark, opacity: next },
                        })
                      }
                    />
                  </div>
                ) : null}

                <NumberRow
                  id="login-blur"
                  label="模糊等级"
                  unit="px"
                  min={0}
                  max={LOGIN_BLUR_MAX}
                  value={media.blur}
                  onChange={(next) =>
                    setBackground({ ...media, blur: next })
                  }
                />

                <NumberRow
                  id="login-saturation"
                  label="饱和度"
                  unit="%"
                  min={0}
                  max={LOGIN_SATURATION_MAX}
                  value={media.saturation}
                  onChange={(next) =>
                    setBackground({ ...media, saturation: next })
                  }
                />
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </StructuredSettingForm>
  );
}

function ToggleRow({
  id,
  label,
  description,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function NumberRow({
  id,
  label,
  unit,
  min,
  max,
  value,
  onChange,
}: {
  id: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-xs text-muted-foreground">
          {value}
          {unit}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <Slider
          id={`${id}-slider`}
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="flex-1"
        />
        <Input
          id={id}
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="w-20"
        />
      </div>
    </div>
  );
}

function AssetField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="/images/logo-wide.png 或 https://…"
          className="min-w-0 flex-1 font-mono text-sm"
        />
        <UploadButton kind="image" onUploaded={onChange} />
      </div>
    </div>
  );
}

/** 上传按钮。落盘与类型把关都在服务端 Action 里，此处只选文件并交回地址。 */
function UploadButton({
  kind,
  onUploaded,
}: {
  kind: "image" | "video";
  onUploaded: (url: string) => void;
}) {
  const toast = useToast();
  const [uploading, setUploading] = React.useState(false);

  const inputId = `login-upload-${kind}-${React.useId()}`;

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
          event.target.value = "";
        }}
      />
    </>
  );
}
