import "server-only";

import {
  formatAperture,
  formatExposure,
  formatFocalLength,
} from "@/lib/photo-format";
import { getPhotoExifForBlock } from "@/lib/services/page-block-data";
import { getCommittedSettingValue } from "@/lib/services/settings";

import type { PageFeaturedPhotoBlock } from "./contract";
import {
  FeaturedPhotoClient,
  type FeaturedPhotoExifDisplay,
} from "./featured-photo-client";

/** 高级照片块的服务端视图：优先读取站内相册 EXIF，再叠加块内手动覆盖字段。 */
export async function FeaturedPhotoBlockView({
  block,
}: {
  block: PageFeaturedPhotoBlock;
}) {
  if (!block.mediaUrl.trim()) return null;

  const [dbExif, showShotOn] = await Promise.all([
    getPhotoExifForBlock({
      photoId: block.photoId,
      mediaUrl: block.mediaUrl,
    }),
    getCommittedSettingValue<boolean>("appearance.showShotOn", true),
  ]);

  const dbCamera = dbExif
    ? [dbExif.cameraMake?.trim(), dbExif.cameraModel?.trim()]
        .filter(Boolean)
        .reduce<string[]>((acc, part) => {
          if (part && !acc.some((prev) => part.toLowerCase().includes(prev.toLowerCase()))) {
            acc.push(part);
          } else if (part && acc.length > 0 && part.toLowerCase().includes(acc[0].toLowerCase())) {
            acc[0] = part;
          }
          return acc;
        }, [])
        .join(" ")
    : "";

  const mergedExif: FeaturedPhotoExifDisplay = {
    camera: block.exifOverride?.camera?.trim() || dbCamera || undefined,
    focalLength:
      block.exifOverride?.focalLength?.trim() ||
      (dbExif?.focalLengthMm != null
        ? (formatFocalLength(dbExif.focalLengthMm) ?? undefined)
        : undefined),
    aperture:
      block.exifOverride?.aperture?.trim() ||
      (dbExif?.aperture != null
        ? (formatAperture(dbExif.aperture) ?? undefined)
        : undefined),
    shutter:
      block.exifOverride?.shutter?.trim() ||
      (dbExif?.exposureTime != null
        ? (formatExposure(dbExif.exposureTime) ?? undefined)
        : undefined),
    iso:
      block.exifOverride?.iso?.trim() ||
      (dbExif?.iso != null ? String(dbExif.iso) : undefined),
  };

  return (
    <FeaturedPhotoClient
      mediaUrl={block.mediaUrl}
      alt={block.alt?.trim() || block.caption?.trim() || "精选摄影"}
      caption={block.caption}
      aspectRatio={block.aspectRatio ?? "auto"}
      exif={mergedExif}
      showExif={block.showExif ?? true}
      showShotOn={showShotOn}
      enableLightbox={block.enableLightbox ?? true}
    />
  );
}
