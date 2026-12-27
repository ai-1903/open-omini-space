/**
 * `image-entry.tsx` 的桩，供不携带 AI 模块的构建使用。
 *
 * 面板组件返回空，文案全部为空串。调用方的顶栏按钮本身由 AI 模块开关判定，
 * 关闭时根本不渲染，因此空文案不会被读到；而 `image-studio.tsx` 与品牌图形一并从
 * 依赖图里消失，产物里也就不留 IRIX 一类的字样。
 */

import type { Media } from "@/lib/db/schema";
import type { AgeRating } from "@/lib/settings/content";

type ImageStudioProps = {
  onClose: () => void;
  onSaved: (media: Media) => void;
  initial?: { previewUrl: string; prompt: string; alt?: string; ageRating?: AgeRating } | null;
  collectionSlug?: string;
  embedded?: boolean;
  onBusyChange?: (busy: boolean) => void;
};

export function ImageStudio(_props: ImageStudioProps) {
  return null;
}

export const IMAGE_STUDIO_COPY = {
  dialogLabel: "",
  openLabel: "",
  shortLabel: "",
  hint: "",
  markSrc: "",
} as const;
