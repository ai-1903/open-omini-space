"use client";

import {
  FileArchiveIcon,
  FileAudioIcon,
  FileCodeIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileVideoIcon,
  type LucideIcon,
} from "lucide-react";
import * as React from "react";

import { formatBytes } from "@/lib/photo-format";
import { cn } from "@/lib/utils";

/**
 * 文件附件。
 *
 * 节点的字段是 `{ src, name, size, mimeType, ext, display }`（实测自
 * `@haklex/rich-headless` 的 `headlessDecorator("file", …)`）。
 *
 * ⚠️ `size` / `mimeType` / `ext` 都可能是 `undefined` —— 默认值就是 `void 0`。
 * 缺它们不是错误：附件可以是刚拖进来还没解析过的那一份。所以每一个都单独判，
 * 缺了就不显示那一小块，而不是整张卡片降级成一行地址。
 */

/** 按扩展名挑图标。挑不到就用通用那个 —— 不给「未知类型」专门画一个问号。 */
const ICONS: Record<string, LucideIcon> = {
  pdf: FileTextIcon,
  doc: FileTextIcon,
  docx: FileTextIcon,
  txt: FileTextIcon,
  md: FileTextIcon,
  xls: FileSpreadsheetIcon,
  xlsx: FileSpreadsheetIcon,
  csv: FileSpreadsheetIcon,
  ppt: FileSpreadsheetIcon,
  pptx: FileSpreadsheetIcon,
  png: FileImageIcon,
  jpg: FileImageIcon,
  jpeg: FileImageIcon,
  gif: FileImageIcon,
  webp: FileImageIcon,
  avif: FileImageIcon,
  mp4: FileVideoIcon,
  mov: FileVideoIcon,
  webm: FileVideoIcon,
  mp3: FileAudioIcon,
  wav: FileAudioIcon,
  flac: FileAudioIcon,
  zip: FileArchiveIcon,
  rar: FileArchiveIcon,
  "7z": FileArchiveIcon,
  tar: FileArchiveIcon,
  gz: FileArchiveIcon,
  js: FileCodeIcon,
  ts: FileCodeIcon,
  tsx: FileCodeIcon,
  json: FileCodeIcon,
  css: FileCodeIcon,
  html: FileCodeIcon,
};

/** 从字段里把扩展名拼出来：优先用它自己带的 `ext`，没有再问 `name`。 */
function extensionOf(ext: unknown, name: unknown): string {
  const raw =
    typeof ext === "string" && ext !== ""
      ? ext
      : typeof name === "string" && name.includes(".")
        ? name.slice(name.lastIndexOf(".") + 1)
        : "";

  return raw.replace(/^\./, "").toLowerCase();
}

export function FileView({
  src,
  name,
  size,
  ext,
  display,
}: {
  src: unknown;
  name: unknown;
  size: unknown;
  ext: unknown;
  display: unknown;
}) {
  const href = typeof src === "string" ? src : "";
  const label =
    typeof name === "string" && name !== "" ? name : href || "未命名文件";

  const suffix = extensionOf(ext, name);
  const Icon = ICONS[suffix] ?? FileIcon;

  const sizeText = typeof size === "number" ? formatBytes(size) : null;

  /*
    `display` 只有 `block`（默认）与别的值两种含义，用别的值表示紧凑的一枚。
    ⚠️ 不去枚举：多出来的取值应当落到**默认那个观感**上，而不是变成一个认不出的
    第三种形态。所以这里判的是「是不是明确要紧凑」，其余一律按块级渲染。
  */
  const compact = display === "inline";

  const body = (
    <>
      <Icon
        className={cn("shrink-0 text-muted-foreground", compact ? "size-3.5" : "size-5")}
        aria-hidden
      />

      <span className="min-w-0 flex-1 truncate">{label}</span>

      {sizeText ? (
        <span className="shrink-0 text-xs text-muted-foreground">{sizeText}</span>
      ) : null}
    </>
  );

  const shell = cn(
    "inline-flex max-w-full items-center gap-2.5 border border-border bg-muted/40",
    "transition-colors hover:border-foreground/30 hover:bg-muted",
    compact
      ? "mx-0.5 rounded-md px-2 py-0.5 align-baseline text-xs"
      : "my-4 w-full rounded-lg px-3.5 py-2.5 text-sm",
  );

  /*
    ⚠️ `download` 只在**本站**的地址上有意义。

    附件的 `src` 指向本站的 `storage/uploads`（见那一条硬约束：上传件不能放
    `public/`）。但如果有人手工填了一个外站地址，`download` 会被浏览器忽略 ——
    忽略是安全的，不会变成一个坏链接。所以不必按域名分叉。
  */
  if (href === "") {
    return (
      <span className={cn(shell, "text-muted-foreground")}>
        <FileIcon className={compact ? "size-3.5" : "size-5"} aria-hidden />
        {label}
        <span className="shrink-0 text-xs">（没有地址）</span>
      </span>
    );
  }

  return (
    <a href={href} download={label} className={shell}>
      {body}
    </a>
  );
}
