"use client";

import { ImageUpIcon, Loader2Icon } from "lucide-react";
import * as React from "react";

import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { useToast } from "@/components/feedback/toast";
import { SocialIcon } from "@/components/social-links";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { uploadSiteImageAction } from "@/lib/actions/structured";
import {
  CUSTOM_PLATFORM,
  MAX_SOCIAL_ENTRIES,
  SOCIAL_PLATFORMS,
  socialEntryLabel,
  type Social,
  type SocialEntry,
  type SocialPlatform,
} from "@/lib/settings/chrome";
import { parseSocial } from "@/lib/validation/social";
import { UPLOAD_FIELD } from "@/lib/validation/structured";

/**
 * 社交链接编辑器。
 *
 * ── 为什么「新增」是个受限的下拉而不是一个空行 ──────────────────────────
 * 同一个平台只能有一项（见 `chrome.ts` 里 `headerSocial` 的说明：顶栏要能用一个
 * platform 指回某一项，而生成 id 那条路在这个环境里走不通）。与其让用户加完再被
 * 校验拒绝，不如一开始就不摆出已经用掉的平台 —— 新增时自动取第一个还没用过的。
 */
export function SocialEditor({ value }: { value: unknown }) {
  const [draft, setDraft] = React.useState<Social>(() => parseSocial(value));

  const used = new Set<SocialPlatform>(draft.map((entry) => entry.platform));
  const available = SOCIAL_PLATFORMS.filter(
    (platform) => !used.has(platform.id),
  );

  return (
    <StructuredSettingForm
      settingKey="appearance.social"
      draft={draft}
      savedHint="保存后页脚图标立即更新。"
    >
      <Card>
        <CardContent>
          <RepeatableList
            items={draft}
            onChange={setDraft}
            max={MAX_SOCIAL_ENTRIES}
            appearance="divided"
            addLabel="添加社交链接"
            emptyLabel="尚未添加社交链接。"
            labelOf={(entry) => socialEntryLabel(entry)}
            createItem={() => {
              const next = available[0];
              if (!next) return null;

              return {
                platform: next.id,
                href: "",
                label: "",
                icon: "",
              } satisfies SocialEntry;
            }}
            renderItem={(entry, index) => (
              <SocialRow
                entry={entry}
                used={used}
                onChange={(next) =>
                  setDraft(
                    draft.map((current, i) => (i === index ? next : current)),
                  )
                }
              />
            )}
          />
        </CardContent>
      </Card>
    </StructuredSettingForm>
  );
}

function SocialRow({
  entry,
  used,
  onChange,
}: {
  entry: SocialEntry;
  used: ReadonlySet<SocialPlatform>;
  onChange: (entry: SocialEntry) => void;
}) {
  const toast = useToast();
  const [uploading, setUploading] = React.useState(false);

  const meta = SOCIAL_PLATFORMS.find(
    (platform) => platform.id === entry.platform,
  );
  const isCustom = entry.platform === CUSTOM_PLATFORM;

  /*
   * 可选平台 = 自己 + 所有还没被别的行占用的。
   *
   * 必须把自己的平台也算进去，否则打开下拉时看不到当前值 —— 而 Base UI 的
   * `Select` 又是从**已渲染的** `SelectItem` 上取标签的，缺了它，收起态的触发器
   * 就会退回打印原始值（"github"）。这个坑在项目里已经踩过一次，见
   * `settings-section-form.tsx` 里对 `items` 的说明。
   */
  const platformOptions = SOCIAL_PLATFORMS.filter(
    (platform) => platform.id === entry.platform || !used.has(platform.id),
  ).map((platform) => ({ value: platform.id, label: platform.label }));

  const set = <K extends keyof SocialEntry>(key: K, next: SocialEntry[K]) =>
    onChange({ ...entry, [key]: next });

  async function handleUpload(file: File) {
    setUploading(true);
    try {
      const data = new FormData();
      data.set(UPLOAD_FIELD, file);

      const result = await uploadSiteImageAction(data);

      if (result.ok) {
        set("icon", result.data.url);
        toast.success("图片已上传", "确认无误后，保存设置即可生效。");
      } else {
        toast.error("上传失败", result.message);
      }
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor={`social-platform-${entry.platform}`}>平台</Label>
          <Select
            value={entry.platform}
            onValueChange={(next) =>
              set("platform", (next ?? entry.platform) as SocialPlatform)
            }
            items={platformOptions}
          >
            <SelectTrigger id={`social-platform-${entry.platform}`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {platformOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`social-href-${entry.platform}`}>链接地址</Label>
          <Input
            id={`social-href-${entry.platform}`}
            value={entry.href}
            onChange={(event) => set("href", event.target.value)}
            placeholder="/about 或 https://… 或 mailto:"
            className="font-mono text-sm"
          />
          {meta ? (
            <p className="text-xs text-muted-foreground">{meta.hint}</p>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-3">
        {/* 预览：图标是这个设置项唯一的产出物，看不见它就只能靠猜。 */}
        <span className="grid size-8 shrink-0 place-items-center">
          <SocialIcon entry={entry} className="size-4" />
        </span>

        <div className="min-w-0 flex-1 space-y-1.5">
          <Label htmlFor={`social-label-${entry.platform}`} className="sr-only">
            显示名称
          </Label>
          <Input
            id={`social-label-${entry.platform}`}
            value={entry.label}
            onChange={(event) => set("label", event.target.value)}
            placeholder={`显示名称（留空则使用「${meta?.label ?? entry.platform}」）`}
            className="text-sm"
          />
        </div>
      </div>

      {isCustom ? (
        <div className="space-y-1.5">
          <Label htmlFor={`social-icon-${entry.platform}`}>图标图片</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={`social-icon-${entry.platform}`}
              value={entry.icon}
              onChange={(event) => set("icon", event.target.value)}
              placeholder="/uploads/site/… 或 https://…"
              className="min-w-0 flex-1 font-mono text-sm"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={uploading}
              nativeButton={false}
              render={
                <label
                  htmlFor={`social-icon-upload-${entry.platform}`}
                  className="cursor-pointer"
                />
              }
            >
              {uploading ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <ImageUpIcon />
              )}
              {uploading ? "上传中…" : "上传"}
            </Button>
            <input
              id={`social-icon-upload-${entry.platform}`}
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
          </div>
          <p className="text-xs text-muted-foreground">
            仅接受图片地址，不接受 SVG 源码。JPEG / PNG / WebP / AVIF。
          </p>
        </div>
      ) : null}
    </div>
  );
}
