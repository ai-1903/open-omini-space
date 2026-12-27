import "server-only";

import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";

import {
  listPublicReadingShelves,
  type PublicReadingShelf,
} from "@/lib/modules/reading-core-seam";
import { db } from "@/lib/db";
import { galleryPhotos, media } from "@/lib/db/schema";
import { mediaOrigin } from "@/lib/media/url";
import { publicGalleryMediaCondition } from "@/lib/services/gallery";
import { getSiteConfig } from "@/lib/site-settings";

export async function getPublicShelvesForBlock(
  shelfIds?: readonly string[],
  limit?: number,
): Promise<PublicReadingShelf[]> {
  const { shelves } = await listPublicReadingShelves({ shelfIds, limit });
  return shelves;
}

const photoIdSchema = z.uuid();

async function photoUrlCandidates(value: string): Promise<string[]> {
  const url = value.trim();
  const absolute = URL.parse(url);
  if (absolute?.pathname.startsWith("/uploads/")) {
    const site = await getSiteConfig();
    if (absolute.origin === mediaOrigin(site.url)) return [url, absolute.pathname];
  }
  return [url];
}

export async function getPhotoExifForBlock({ photoId, mediaUrl }: {
  photoId?: string;
  mediaUrl: string;
}) {
  // 显式选择的照片优先，避免私有或已删除标识被解释为另一张照片。
  if (photoId && !photoIdSchema.safeParse(photoId).success) return null;
  if (!photoId && !mediaUrl.trim()) return null;

  const urls = photoId ? [] : await photoUrlCandidates(mediaUrl);
  const match = photoId
    ? eq(galleryPhotos.id, photoId)
    : or(inArray(media.url, urls), inArray(galleryPhotos.mediumUrl, urls), inArray(galleryPhotos.thumbUrl, urls));

  const [photo] = await db.select({
    cameraMake: galleryPhotos.cameraMake,
    cameraModel: galleryPhotos.cameraModel,
    focalLengthMm: galleryPhotos.focalLengthMm,
    aperture: galleryPhotos.aperture,
    exposureTime: galleryPhotos.exposureTime,
    iso: galleryPhotos.iso,
    width: galleryPhotos.width,
    height: galleryPhotos.height,
  }).from(galleryPhotos)
    .innerJoin(media, eq(galleryPhotos.mediaId, media.id))
    .where(and(publicGalleryMediaCondition(), match))
    .orderBy(galleryPhotos.id)
    .limit(1);

  return photo ?? null;
}
