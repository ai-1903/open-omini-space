"use client";

import { ImageUpIcon, Loader2Icon, XIcon } from "lucide-react";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import {
  uploadSiteIconAction,
  uploadSiteImageAction,
} from "@/lib/actions/structured";
import { cn } from "@/lib/utils";
import { UPLOAD_FIELD } from "@/lib/validation/structured";
import { useMediaUrl } from "@/lib/media/url";

/**
 * 一个图片地址输入：缩略图 + 文本框 + 上传按钮 + 清除。
 *
 * 与 `ColorField` 同一条思路 —— 几样控件并存，因为它们回答的是不同的问题：文本框是
 * 「这个文件已经在服务器上了，我知道它的地址」，上传按钮是「我手上就有一张图」，
 * 缩略图是「我想确认选的到底是哪一张」，清除是「我要明确地不要这张」。文本框才是带
 * `name` 的那个，所以提交的永远是它里面的字面量 —— 上传只是往它里面写。
 *
 * ── 用原生 `<img>` 而不是 `next/image` ─────────────────────────────────
 * 这个地址可能是管理员填的任意外站地址，而 `next/image` 要求远端主机预先登记在
 * `remotePatterns` 里。这与站内头像、自定义社交图标是同一个决定。
 *
 * ── 与 Hero 编辑器里那个上传按钮的关系 ─────────────────────────────────
 * 那边还有一个能传视频的版本（`hero-editor.tsx` 里的局部组件）。刻意没有合并：它要
 * 处理「图片还是视频」这个由别的字段决定的二选一，还要把结果写回一个嵌套的 media
 * 对象；这里始终是一个扁平字符串。两边的差异不在上传本身，硬套一个共同的壳只会让
 * 各自的判断挤在同一个组件里。
 */
export function ImageField({
  id,
  name,
  label,
  value,
  onChange,
  hint,
  error,
  kind = "image",
  className,
}: {
  id: string;
  /** 表单字段名。省略则纯粹是一个受控输入（由外层提交整份草稿）。 */
  name?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** 输入框下方那行说明。 */
  hint?: string;
  /** 只影响 `aria-invalid`；错误文案由调用方渲染。 */
  error?: boolean;
  /**
   * 走哪条上传通道。`icon` 比 `image` 多接受 SVG，且上限更小 —— 两条通道的差别
   * 定义在服务端（`services/site-assets.ts` 的 `KINDS`），这里只负责选对那一条。
   */
  kind?: "image" | "icon";
  className?: string;
}) {
  const toast = useToast();
  const [uploading, setUploading] = React.useState(false);

  const inputId = `${id}-file`;
  // 只有站内路径或 http(s) 才值得试着渲染。一个正在输入的半截字符串塞进 `src` 只会
  // 产生一条控制台 404。
  /*
    展示用绝对地址：库里仍可存站内相对路径，输入框与缩略图显示完整地址；
    规则集中在 `lib/media/url.ts`，不在组件里各拼一次。
  */
  const displayValue = useMediaUrl(value);
  const previewable =
    displayValue.startsWith("/") || /^https?:\/\//i.test(displayValue)
      ? displayValue
      : "";

  async function handleUpload(file: File) {
    setUploading(true);
    try {
      const data = new FormData();
      data.set(UPLOAD_FIELD, file);

      const result =
        kind === "icon"
          ? await uploadSiteIconAction(data)
          : await uploadSiteImageAction(data);

      if (result.ok) {
        onChange(result.data.url);
        toast.success("图片已上传", "确认无误后请保存。");
      } else {
        toast.error("上传失败", result.message);
      }
    } finally {
      setUploading(false);
    }
  }

  return (
    <FormField id={id} label={label} description={hint} className={className}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg border",
              previewable ? "border-border" : "border-dashed border-border/70",
            )}
          >
            {previewable ? (
              // 站点图标多为透明底，使用 object-contain 以免裁剪。
              // eslint-disable-next-line @next/next/no-img-element -- 见文件头说明
              <img
                src={previewable}
                alt=""
                className="size-full object-contain"
              />
            ) : (
              <ImageUpIcon className="size-4 text-muted-foreground/60" />
            )}
          </span>

          <Input
            id={id}
            name={name}
            value={displayValue}
            onChange={(event) => onChange(event.target.value)}
            aria-invalid={error}
            aria-describedby={hint ? `${id}-description` : undefined}
            placeholder="/images/… 或 https://…"
            className="min-w-0 flex-1 font-mono text-sm"
          />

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
            ) : (
              <ImageUpIcon />
            )}
            {uploading ? "上传中…" : "上传"}
          </Button>

          {value ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`清除${label}`}
              onClick={() => onChange("")}
            >
              <XIcon />
            </Button>
          ) : null}

          <input
            id={inputId}
            type="file"
            accept={
              kind === "icon"
                ? "image/jpeg,image/png,image/webp,image/avif,image/svg+xml"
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
        </div>
      </div>
    </FormField>
  );
}
