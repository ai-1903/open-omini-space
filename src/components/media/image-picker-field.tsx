"use client";

import { Dialog } from "@base-ui/react/dialog";
import { ChevronDownIcon, ImageUpIcon, Loader2Icon, XIcon } from "lucide-react";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import {
  TargetPicker,
  defaultTargetValue,
  resolveUploadTarget,
  targetIdForSubmit,
  targetLabel,
} from "@/components/media/target-picker";
import { usePickerBridge } from "@/components/media/use-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  listUploadTargetsAction,
  uploadMediaAction,
} from "@/lib/actions/media";
import { mediaUrl, useMediaUrl } from "@/lib/media/url";
import { appendProbe, probeMediaFile } from "@/lib/media-probe";
import { ALBUM_COLLECTION } from "@/lib/settings/content";
import {
  MEDIA_COLLECTION_FIELD,
  MEDIA_FILE_FIELD,
  MEDIA_PRIVATE_FIELD,
  MEDIA_TARGET_FIELD,
  MEDIA_TARGET_LOCAL,
  type StorageTargetOption,
} from "@/lib/validation/media";
import { cn } from "@/lib/utils";

/**
 * 一个图片地址字段：缩略图 + 地址文本框 + 图库选择 + 上传 + 清除。
 *
 * 与 `ui/image-field.tsx` 的分工：后者走设置页的上传通道，替换取值时会删掉
 * 上一张文件，因为文件是某个设置位的当前取值。本组件传进媒体库（相册）：文件是
 * 素材，因此不做替换删除；选出来的 `/uploads/...` 地址同时出现在图库里，供别处
 * 再次选择。
 *
 * 公共接口见 docs/media-picker.md，该文档是使用方照抄的对象。
 *
 * 图库选择器走 React.lazy（经 use-picker），因此静态引用本组件不会把图库、媒体
 * 管理器与上传控件拖进前台包。
 */
export type ImagePickerFieldProps = {
  id: string;
  /** 省略则不渲染标签。 */
  label?: string;
  /** 表单字段名。省略即纯受控输入。 */
  name?: string;
  /** 图片地址。空串表示未设置。 */
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  /** 只影响 aria-invalid；错误文案由调用方渲染。 */
  error?: boolean;
  disabled?: boolean;
  /** 上传通道与 accept 清单。与 MediaGalleryModal 的 kind 不是同一个概念。 */
  kind?: "image" | "icon";
  placeholder?: string;
  /** 图库筛选的分类。省略即相册。 */
  collectionSlug?: string;
  className?: string;
  /** 保留由调用方校验的地址输入，避免自动补全正在编辑的地址。 */
  rawAddress?: boolean;
};

const ACCEPT = {
  image: "image/jpeg,image/png,image/webp,image/avif",
  icon: "image/jpeg,image/png,image/webp,image/avif,image/svg+xml",
} as const;

export function ImagePickerField({
  id,
  label,
  name,
  value,
  onChange,
  hint,
  error,
  disabled = false,
  kind = "image",
  placeholder = "https://…",
  collectionSlug,
  className,
  rawAddress = false,
}: ImagePickerFieldProps) {
  const toast = useToast();
  const picker = usePickerBridge();

  const [uploading, setUploading] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [fileInputKey] = React.useState(id);
  const fileInput = React.useRef<HTMLInputElement>(null);

  /** 落点清单与当前默认落点。打开时问一次，用于常驻显示。 */
  const [targets, setTargets] = React.useState<
    readonly StorageTargetOption[] | null
  >(null);
  const [landing, setLanding] = React.useState<string>(MEDIA_TARGET_LOCAL);

  /** 落点浮层。`file` 为 null 表示只改默认落点。 */
  const [chooser, setChooser] = React.useState<{ file: File | null } | null>(
    null,
  );
  const [chosen, setChosen] = React.useState<string>(MEDIA_TARGET_LOCAL);

  React.useEffect(() => {
    let alive = true;

    void (async () => {
      const asked = await listUploadTargetsAction(false);
      if (!alive || !asked.ok) return;

      setTargets(asked.data.options);
      setLanding(defaultTargetValue(asked.data.options));
    })();

    return () => {
      alive = false;
    };
  }, []);

  /*
    输入框与缩略图显示完整地址；库里可以仍是站内相对路径，规则集中在
    `lib/media/url.ts`，不在组件里各拼一次。
  */
  const displayValue = useMediaUrl(value);
  const previewable =
    displayValue.startsWith("/") || /^https?:\/\//i.test(displayValue)
      ? displayValue
      : "";

  /** 图库选择。两种 kind 都是单选一张图。 */
  async function choose() {
    const picked = await picker.pick("icon");
    if (picked !== null) onChange(rawAddress ? picked : mediaUrl(picked));
  }

  async function send(file: File, targetId: string | null) {
    setUploading(true);
    try {
      const data = new FormData();
      data.set(MEDIA_FILE_FIELD, file);
      data.set(MEDIA_COLLECTION_FIELD, collectionSlug ?? ALBUM_COLLECTION);
      data.set(MEDIA_PRIVATE_FIELD, "");
      data.set(
        MEDIA_TARGET_FIELD,
        targetId === null ? MEDIA_TARGET_LOCAL : targetId,
      );
      appendProbe(data, await probeMediaFile(file));

      const result = await uploadMediaAction(data);

      if (!result.ok) {
        toast.error("上传失败", result.message);
        return;
      }

      const url = result.data.media.url;
      onChange(rawAddress ? url : mediaUrl(url));

      if (targets !== null) {
        toast.success(
          "已上传",
          `存放位置：${targetLabel(
            targets,
            targetId ?? MEDIA_TARGET_LOCAL,
          )}`,
        );
      }
    } finally {
      setUploading(false);
    }
  }

  async function upload(file: File) {
    const asked = await listUploadTargetsAction(false);

    if (!asked.ok) {
      toast.error("上传失败", asked.message);
      return;
    }

    const options = asked.data.options;
    setTargets(options);

    const decision = resolveUploadTarget(options, landing);

    if (decision.mode === "direct") {
      setLanding(decision.value);
      await send(file, decision.targetId);
      return;
    }

    setChosen(decision.preselected);
    setChooser({ file });
  }

  function confirmChooser() {
    if (chooser === null) return;

    const { file } = chooser;
    setChooser(null);
    setLanding(chosen);

    if (file === null) return;
    void send(file, targetIdForSubmit(chosen));
  }

  const interactive = !disabled && !uploading;

  return (
    <div className={cn("space-y-2", className)}>
      {label ? <Label htmlFor={id}>{label}</Label> : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!interactive}
          onClick={() => fileInput.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            if (interactive) setDragging(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              setDragging(false);
            }
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            if (!interactive) return;
            const file = event.dataTransfer.files?.[0];
            if (file) void upload(file);
          }}
          aria-label={label ? `上传${label}` : "上传图片"}
          className={cn(
            "grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg border",
            dragging
              ? "border-primary border-dashed bg-primary/5"
              : previewable
                ? "border-border"
                : "border-dashed border-border/70",
          )}
        >
          {previewable ? (
            // 地址可能是任意外站地址，而 next/image 要求远端主机预先登记，因此用 img。
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewable} alt="" className="size-full object-contain" />
          ) : (
            <ImageUpIcon className="size-4 text-muted-foreground/60" />
          )}
        </button>

        <Input
          id={id}
          name={name}
          value={rawAddress ? value : displayValue}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => {
            if (rawAddress) return;
            const absolute = mediaUrl(value);
            if (absolute !== value) onChange(absolute);
          }}
          aria-invalid={error}
          placeholder={placeholder}
          className="min-w-0 flex-1 font-mono text-sm"
        />

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!interactive}
          onClick={() => void choose()}
        >
          选择图片
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!interactive}
          onClick={() => fileInput.current?.click()}
        >
          {uploading ? <Loader2Icon className="animate-spin" /> : <ImageUpIcon />}
          {uploading ? "上传中…" : "上传"}
        </Button>

        {value ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label ? `清除${label}` : "清除图片"}
            disabled={disabled}
            onClick={() => onChange("")}
          >
            <XIcon />
          </Button>
        ) : null}

        <input
          key={fileInputKey}
          ref={fileInput}
          type="file"
          accept={ACCEPT[kind]}
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }}
        />
      </div>

      {targets === null || targets.length === 0 ? null : (
        <button
          type="button"
          disabled={targets.length <= 1 || disabled}
          onClick={() => {
            setChosen(landing);
            setChooser({ file: null });
          }}
          className={cn(
            "inline-flex max-w-full items-center gap-1 text-xs",
            targets.length > 1
              ? "text-muted-foreground transition-colors hover:text-foreground"
              : "cursor-default text-muted-foreground",
          )}
        >
          <span className="truncate">
            上传位置：{targetLabel(targets, landing)}
          </span>
          {targets.length > 1 ? (
            <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
          ) : null}
        </button>
      )}

      {hint ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
      ) : null}

      {chooser === null ? null : (
        <Dialog.Root open onOpenChange={(open) => { if (!open) setChooser(null); }}>
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-[140] bg-black/40" />
            <Dialog.Popup
              aria-label="选择上传位置"
              className="fixed top-1/2 left-1/2 z-[140] w-[calc(100%-2rem)] max-w-md -translate-1/2 overflow-hidden rounded-2xl border border-border bg-popover shadow-2xl"
            >
              <TargetPicker
                className="max-h-[70vh]"
                options={targets ?? []}
                value={chosen}
                onChange={setChosen}
                onConfirm={confirmChooser}
                onCancel={() => setChooser(null)}
              />
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}

      {picker.element}
    </div>
  );
}
