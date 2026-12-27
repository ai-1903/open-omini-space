"use client";

import {
  ArchiveIcon,
  FileAudioIcon,
  FileCodeIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileTypeIcon,
  FileVideoIcon,
  PackageIcon,
  PaletteIcon,
  PresentationIcon,
} from "lucide-react";
import * as React from "react";

import {
  fileAppearance,
  fileBadgeText,
  fileColorClass,
  type FileGlyph,
} from "@/lib/file-appearance";
import { cn } from "@/lib/utils";

/**
 * 一个**非媒体文件**在网格里那一格长什么样。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么是一个共用件，而不是各写一份
 * ══════════════════════════════════════════════════════════════════════════
 * 「媒体库」与「选择器」两处都要把 `.zip` 这类东西渲染成一块看得懂的色板 ——
 * 而它们是**同一件事的两处呈现**：一处是管理，一处是挑选。各写一份的话，两边的
 * 颜色、图标、徽标文字迟早会分家，而症状是「同一份文件在两个页面上长得不一样」，
 * 没人会去查，因为两边各自看都是对的。
 *
 * 📌 所以「文件长什么样」只有这一份实现（颜色与图标类别的映射在
 * `lib/file-appearance.ts`，此处负责把它变成具体的图标与类名）。
 */

/**
 * 类别 → 图标。
 *
 * ⚠️ 一张显式的表，**不是**按名字动态取。
 *
 * `lucide-react` 的具名导出可以做 `icons[glyphName]`，但那要求每个图标都被显式
 * 登记过一次 —— 而漏掉一个的症状是「这一类文件的图标不见了」，不是报错。
 * 写成表之后，少一支 tsc 当场会说。
 */
export const FILE_GLYPHS: Record<FileGlyph, typeof FileIcon> = {
  archive: ArchiveIcon,
  document: FileTextIcon,
  sheet: FileSpreadsheetIcon,
  slides: PresentationIcon,
  pdf: FileTextIcon,
  image: FileImageIcon,
  audio: FileAudioIcon,
  video: FileVideoIcon,
  code: FileCodeIcon,
  design: PaletteIcon,
  package: PackageIcon,
  font: FileTypeIcon,
  generic: FileIcon,
};

/** 一个小号的类别图标，给列表里那一行字用。 */
export function FileKindIcon({
  filename,
  className,
}: {
  filename: string;
  className?: string;
}) {
  const { color, glyph } = fileAppearance(filename);
  const Icon = FILE_GLYPHS[glyph];

  return <Icon className={cn(className, fileColorClass(color))} />;
}

/**
 * 文件在网格里的那一格。
 *
 * ── 它为什么不是一张缩略图 ──────────────────────────────────────────────
 * 一个 `.zip` 没有可以铺上去的画面。要做成缩略图只能画一个通用文件图标，而那样
 * 一格里的信息量是零 —— 一屏十几个附件会长得一模一样。
 *
 * 所以这一格给两样东西：**类别图标**（一眼看出是压缩包还是音频）与**扩展名**
 * （看出具体是哪一种）。颜色按类别走，于是扫一眼整屏就能分出大类。
 *
 * 📌 颜色来自调色板 token（`lib/file-appearance.ts`），深浅两套主题各有一份值 ——
 * 所以这里不需要写 `dark:` 变体。
 */
export function FileTile({ filename }: { filename: string }) {
  const { color, glyph } = fileAppearance(filename);
  const Icon = FILE_GLYPHS[glyph];

  return (
    <span className="relative grid size-full place-items-center bg-muted/60">
      <span className="flex flex-col items-center gap-1.5">
        <Icon className={cn("size-8", fileColorClass(color))} />
        <span className="text-[10px] tracking-wide text-muted-foreground">
          {fileBadgeText(filename)}
        </span>
      </span>
    </span>
  );
}
