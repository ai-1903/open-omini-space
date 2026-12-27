import "server-only";

import { and, eq, inArray, or } from "drizzle-orm";

import { db } from "@/lib/db";
import { galleryPhotos, media, storageBackends } from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { get, list } from "@/lib/data";
import { GALLERY_PHOTO, type GalleryPhotoContract } from "@/lib/data/collections";
import { getMediaById, listMedia } from "@/lib/services/media";
import { isPrivateStorageTarget } from "@/lib/services/storage-backends";
import {
  buildPhotoDerivatives,
  readPhotoExif,
} from "@/lib/services/photo-derivatives";
import { keyFromUrl, openObject, removeObject } from "@/lib/services/storage";
import { ALBUM_COLLECTION } from "@/lib/settings/content";

/**
 * 相册：照片的读写。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  照片**不是**「又一种媒体」，而是「媒体 + 策展信息」
 * ══════════════════════════════════════════════════════════════════════════
 * 一张图要在相册里出现，得先是一条 `media` 行（它管「磁盘上有什么」），再由这里
 * 加一条 `gallery_photos`（它管「我挑出哪些、它们是什么」）。所以「添加照片」这个
 * 动作**不复制文件** —— 它指向已有的那条媒体，只多做两件事：读 EXIF、生成派生尺寸。
 *
 * 原图始终就是 `media.url`。删照片**不删原图**（它可能还挂在文章封面或瞬息附件上）。
 *
 * ── 这一层不做鉴权 ──────────────────────────────────────────────────────
 * 与项目其它服务层一致（`lib/auth/guard.ts` 顶部那张表）。调用方必须是
 * `requireEditor("admin")` 之后的路径。
 */

/* -------------------------------------------------------------------------- */
/* 对外的形状                                                                  */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 对外的形状**不在这里定义** —— 它是 `lib/data/collections.ts` 里的
  `GalleryPhotoContract`（契约 §四.1：手写 interface，不是 `Omit<typeof 表…>`）。

  这一层从前有一个自己的 `toView()`，把照片行与媒体行拼成那个形状。那看起来没问题，
  但它是**第二个裁剪点**：契约要的是「某个 adapter 忘了裁剪、把敏感列交出去」
  **在结构上做不到** —— 而多一个裁剪点就把那条保证退化成了「我记得裁」。
  （`gallery_photos` 里就有 GPS 两列，是靠 `internal` 记住的，不该靠谁的记忆力。）

  所以现在：**值的形状在这里**（`Date` → ISO、两行拼平），**裁键在 `project()`**。
  下面这两个函数只负责「取」，出去的东西由契约层削。
*/

/* -------------------------------------------------------------------------- */
/* 读                                                                          */
/* -------------------------------------------------------------------------- */

/** 页面块直接公开使用的照片媒体，排除需要本站签名的存储目标。 */
export function publicGalleryMediaCondition() {
  return or(
    eq(media.source, "external"),
    and(eq(media.source, "upload"), inArray(
      media.backendId,
      db.select({ id: storageBackends.id }).from(storageBackends)
        .where(eq(storageBackends.access, "public-read")),
    )),
  );
}

/**
 * 相册里的照片，**按上传时间倒序**。
 *
 * ── ⚠️ 「上传时间」是 `media.created_at`，不是照片自己的 `created_at` ──
 * 站主 2026-09-12 的原话是「按照**上传时间**排列在这个相册里」。一张 2019 年拍的
 * 照片今天才导进来，它的位置应当取决于**今天**（导进来的时刻），而不是拍摄日期 ——
 * 后者会把它插到相册最底下，而那是「按拍摄时间排」这个另一个功能该做的事。
 *
 * 两个时间在库里都有（照片表上也有一个 `created_at` 索引），**别搞混**：
 * 后台列表按「我什么时候加进来的」排（照片自己的），前台按上传时间排（媒体的）。
 */
export async function listPhotos(options: { limit?: number } = {}): Promise<
  GalleryPhotoContract[]
> {
  const page = await list(GALLERY_PHOTO, { limit: options.limit ?? 500 });

  return page.items;
}

export async function getPhotoById(
  id: string,
): Promise<GalleryPhotoContract | null> {
  return get(GALLERY_PHOTO, id);
}

/* -------------------------------------------------------------------------- */
/* 写                                                                          */
/* -------------------------------------------------------------------------- */

export type AddPhotosResult = {
  /** 真正加进来的张数。 */
  added: number;
  /** 本来就在相册里、跳过的张数。 */
  skipped: number;
  /** 处理失败的那些，附带原因（给界面显示）。 */
  failed: { mediaId: string; message: string }[];
};

/**
 * 把一批媒体**收进相册**：读 EXIF、生成派生图、插行。
 *
 * ── 幂等 ────────────────────────────────────────────────────────────────
 * 已经在相册里的媒体**直接跳过**（不重新转码、不报错）。判据是 `gallery_photos`
 * 的 `media_id` 唯一索引，这里先查一次只是为了给出「加了几张、跳过几张」这个结果
 * —— 真正的唯一性由数据库保证（先查后插之间仍有竞态，而那次竞态会撞在唯一索引上，
 * 下面也接住了）。
 *
 * ── ⚠️ 串行处理，不是并行 ────────────────────────────────────────────────
 * 每张图要读进内存、解码、编码三档 —— 一张 6 MB 的手机原图在这几步里会膨胀到
 * 几十 MB。十张并行就是几百 MB 的峰值，而这是**一个个人站点的服务器**。
 * 串行的代价是「十张图要等两三秒」，而那个代价是站长上传完之后等一会儿，
 * 看得见、也等得起。
 *
 * ── 失败一个不影响其余 ──────────────────────────────────────────────────
 * 一张转码失败（下了一半的图、格式古怪）不该让整批回滚 —— 站长选十张，九张能用。
 * 失败的那些进 `failed`，由界面逐条说出来。
 */
export async function addPhotosFromMedia(
  mediaIds: readonly string[],
): Promise<ActionResult<AddPhotosResult>> {
  const unique = [...new Set(mediaIds)];
  if (unique.length === 0) return ok({ added: 0, skipped: 0, failed: [] });

  const existing = await db
    .select({ mediaId: galleryPhotos.mediaId })
    .from(galleryPhotos)
    .where(inArray(galleryPhotos.mediaId, unique));

  const already = new Set(existing.map((row) => row.mediaId));

  let added = 0;
  const failed: AddPhotosResult["failed"] = [];

  for (const mediaId of unique) {
    if (already.has(mediaId)) continue;

    try {
      const source = await getMediaById(mediaId);
      if (!source) {
        failed.push({ mediaId, message: "这条媒体不存在。" });
        continue;
      }

      /*
        来源必须是私有读写目标或本地。

        界面上的图片选择器按同一条规则过滤，但过滤发生在界面层：绕过界面直接调用本函数，
        仍可把公有读目标里的对象收进相册。相册走 `/ice-img/<token>` 签名地址，而签名链
        成立的前提是「文件进私有桶、唯一入口是短命链接」—— 对象若落在公有读的桶里，
        桶地址本身就能取，签名即失去意义。所以服务端自行校验一次，不依赖调用方。

        判据与界面同义：`backend_id` 为空即本地，放行；非空则要求该目标是私有读写。
        不判目标的启用状态，理由见 `isPrivateStorageTarget`。

        放在转码之前：判定不通过的对象不该先花掉解码与编码的开销。

        见 `docs/air-data.md` 第 4.2.3 节与第 10.1 节 D8。
      */
      /*
        外部链接的图片不进相册。

        相册要生成缩略图与中图，而该步骤必须读得到源字节 —— 外链的字节在别人的
        服务器上，本站读不到（下面的 openObject 也会因此失败）。不先挡下来的话，
        用户看到的是「文件读不到了（可能已被删除）」，该句话把「外链本来就不支持」
        说成了「文件坏了」。见 media 表的 source 列。
      */
      if (source.source === "external") {
        failed.push({
          mediaId,
          message: "相册不接受外部链接的图片，请先把文件传到本站。",
        });
        continue;
      }

      if (
        source.backendId !== null &&
        !(await isPrivateStorageTarget(source.backendId))
      ) {
        failed.push({
          mediaId,
          message: "相册只接收私有读写目标与本机存储中的图片。",
        });
        continue;
      }

      const key = keyFromUrl(source.url);
      const stream = key ? await openObject(key) : null;
      if (!stream) {
        failed.push({ mediaId, message: "文件读不到了（可能已被删除）。" });
        continue;
      }

      const buffer = Buffer.from(await new Response(stream).arrayBuffer());

      /*
        ⚠️ 顺序：先解析与转码（**都不写库**），最后才插行。

        反过来的话（先插行再转码），转码失败会在相册里留下一张没有派生图的照片 ——
        而它在前台的瀑布流里**排不出来**（宽高是转码时才知道的，那一列是 NOT NULL）。

        这一句与下一句都是**纯计算 + 落盘**，插行是最后一步 —— 于是失败时库里
        不会留下半成品，只需要清掉已经落盘的派生图。
      */
      const [exif, derivatives] = [
        await readPhotoExif(buffer),
        await buildPhotoDerivatives(buffer, mediaId),
      ];

      try {
        await db.insert(galleryPhotos).values({
          mediaId,
          width: derivatives.width,
          height: derivatives.height,
          thumbhash: derivatives.thumbhash,
          thumbUrl: derivatives.thumbUrl,
          mediumUrl: derivatives.mediumUrl,
          takenAt: exif.takenAt,
          cameraMake: exif.cameraMake,
          cameraModel: exif.cameraModel,
          lensModel: exif.lensModel,
          focalLengthMm: exif.focalLengthMm,
          aperture: exif.aperture,
          exposureTime: exif.exposureTime,
          iso: exif.iso,
          gpsLatitude: exif.gpsLatitude,
          gpsLongitude: exif.gpsLongitude,
        });
      } catch (error) {
        /*
          插行失败（撞唯一索引 = 恰好有人同时加了同一张）—— **把两档派生图清掉**。

          不清的话，磁盘上会留下一份没有任何行引用的 webp，而那是「谁也看不见的
          垃圾」：文件页不显示派生图，孤儿清理也不会去那儿找。

          📌 占位哈希不在清理之列 —— 它不是文件，没有东西要清。
        */
        await Promise.all([
          removeObject(derivatives.thumbUrl),
          removeObject(derivatives.mediumUrl),
        ]);
        throw error;
      }

      added += 1;
    } catch (error) {
      console.error("[gallery] 收进相册失败:", mediaId, error);
      failed.push({ mediaId, message: "这张图处理不了（文件可能已损坏）。" });
    }
  }

  if (added === 0 && failed.length > 0) {
    return fail("VALIDATION", failed[0]!.message);
  }

  return ok({ added, skipped: already.size, failed });
}

/**
 * 改标题、描述、标签与拍摄时间。
 *
 * 拍摄时间是 EXIF 的产物，但相机时钟不准、扫描件本就缺失 EXIF、导出图会丢元数据，
 * 因此允许站主手工改。改的是展示值，不重写原图里的 EXIF。
 */
export async function updatePhotoMeta(input: {
  id: string;
  title: string;
  description: string;
  tags: string[];
  /**
   * 拍摄时间。null 表示清空；省略表示不改动。
   *
   * 省略与 null 分开是必要的：种子脚本与探针也在调本函数，两者只关心标题一类字段，
   * 若默认清空会把已有拍摄时间一并抹掉。
   */
  takenAt?: Date | null;
  /** 拍摄地点文字；省略表示不改动。 */
  locationName?: string;
  /** 坐标；省略表示不改动，null 表示清空。 */
  gpsLatitude?: number | null;
  gpsLongitude?: number | null;
}): Promise<ActionResult<undefined>> {
  const [row] = await db
    .update(galleryPhotos)
    .set({
      title: input.title.trim(),
      description: input.description.trim(),
      tags: input.tags,
      ...(input.takenAt === undefined ? {} : { takenAt: input.takenAt }),
      ...(input.locationName === undefined
        ? {}
        : { locationName: input.locationName.trim().slice(0, 160) }),
      ...(input.gpsLatitude === undefined
        ? {}
        : { gpsLatitude: input.gpsLatitude }),
      ...(input.gpsLongitude === undefined
        ? {}
        : { gpsLongitude: input.gpsLongitude }),
      updatedAt: new Date(),
    })
    .where(eq(galleryPhotos.id, input.id))
    .returning({ id: galleryPhotos.id });

  if (!row) return fail("NOT_FOUND", "这张照片不在相册里。");

  return ok(undefined);
}

/**
 * 从相册里移除一张照片。
 *
 * ⚠️ **删的是「策展记录」与它那三档派生图，不是原图。**
 *
 * 原图是 `media` 行，而它可能还挂在别处（文章封面、瞬息附件、评论配图）——
 * 在这里顺手删掉，会得到一个「文章封面突然没了」的故障，而它与此处完全无关。
 * 真要删文件，走媒体库那边的删除（那里才知道有没有别处在用）。
 */
export async function deletePhoto(id: string): Promise<ActionResult<undefined>> {
  const [row] = await db
    .delete(galleryPhotos)
    .where(eq(galleryPhotos.id, id))
    .returning({
      thumbUrl: galleryPhotos.thumbUrl,
      mediumUrl: galleryPhotos.mediumUrl,
    });

  if (!row) return fail("NOT_FOUND", "这张照片不在相册里。");

  // 派生图是这一处生成的，也由这一处清掉。失败不报错 —— 行已经删了，
  // 而一个删不掉的文件是「磁盘上多一点垃圾」，不是「用户的操作失败了」。
  await Promise.all([
    removeObject(row.thumbUrl),
    removeObject(row.mediumUrl),
  ]);

  return ok(undefined);
}

/* -------------------------------------------------------------------------- */
/* 后台用：可选的媒体                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 「可以收进相册」的媒体 —— 相册选择器的数据源。
 *
 * 默认只看 `album` 分类（那是用户主动上传的那一档）。**不限制分类**是可以的
 * （分类只是标签，不是归属边界，见 `settings/content.ts`），但选择器默认给一个
 * 干净的起点更有用。
 */
export async function listAlbumCandidates(limit = 60) {
  return listMedia({ collectionSlug: ALBUM_COLLECTION, limit });
}
