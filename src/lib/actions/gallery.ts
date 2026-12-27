"use server";

import { requireEditor } from "@/lib/auth/guard";
import { fail, type ActionResult } from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import {
  addPhotosFromMedia,
  deletePhoto,
  updatePhotoMeta,
  type AddPhotosResult,
} from "@/lib/services/gallery";

/**
 * 相册的写入口。
 *
 * 与 `actions/users.ts` 同一套分法：真正的逻辑在服务层，这里只做**鉴权**与
 * **把服务层的返回值端出去**。
 *
 * ── ⚠️ 每一条都必须有 `requireEditor` ────────────────────────────────────
 * 相册是后台的东西。少写一个就是一条真实越权：任何人加一张照片到站长的相册里，
 * 或者删掉一张。
 *
 * ── 为什么没有 `revalidatePath` ─────────────────────────────────────────
 * 与身份中心、用户管理那两处同一条：这一片页面全是动态渲染，没有缓存标签 ——
 * `revalidatePath` 在这里什么都不做，而一个看起来在失效缓存的调用比没有更坏。
 * 界面那边调用成功后 `router.refresh()`。
 */

/** 把一批媒体收进相册。媒体 id 来自相册选择器（`MediaGalleryModal`）。 */
export async function addPhotosAction(
  mediaIds: string[],
): Promise<ActionResult<AddPhotosResult>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await addPhotosFromMedia(mediaIds);

  /*
     只在成功时记一条操作日志。失败由界面自行报出，而一条「操作失败」在操作日志里
     无归因价值 —— 失败路径的诊断走行为事件与系统日志。
  */
  if (result.ok) {
    await logOperation(auth.data.id, {
      level: "success",
      event: "gallery.photosAdded",
      message: "把媒体收进了相册。",
      detail: { added: result.data.added, skipped: result.data.skipped },
    });
  }

  return result;
}

/** 改标题、描述、标签。 */
export async function updatePhotoAction(input: {
  id: string;
  title: string;
  description: string;
  /**
   * 标签。**在客户端切好再传**（服务层只收一个干净的数组）——
   * 逗号切分、去空白、去重这些是界面上的事，服务层不该猜「用户是用逗号还是空格分的」。
   */
  tags: string[];
  /**
   * 拍摄时间，datetime-local 的值或空串。
   *
   * 解析与有效性判断在本层：服务层只收 Date 或 null，界面只负责给出一个本地时间串。
   */
  takenAt: string;
  /** 拍摄地点文字。空串表示清空。 */
  locationName: string;
  /** 浏览器定位得到的坐标；未定位时省略，服务层因此不改动已有坐标。 */
  latitude?: number | null;
  longitude?: number | null;
}): Promise<ActionResult<undefined>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const takenAt = input.takenAt.trim() === "" ? null : new Date(input.takenAt);

  if (takenAt !== null && Number.isNaN(takenAt.getTime())) {
    return fail("VALIDATION", "拍摄时间的格式不正确。");
  }

  const locationName = input.locationName.trim().slice(0, 160);
  const hasCoordinates =
    typeof input.latitude === "number" &&
    Number.isFinite(input.latitude) &&
    Math.abs(input.latitude) <= 90 &&
    typeof input.longitude === "number" &&
    Number.isFinite(input.longitude) &&
    Math.abs(input.longitude) <= 180;

  const result = await updatePhotoMeta({
    ...input,
    takenAt,
    locationName,
    ...(hasCoordinates
      ? { gpsLatitude: input.latitude, gpsLongitude: input.longitude }
      : {}),
  });

  if (result.ok) {
    await logOperation(auth.data.id, {
      level: "success",
      event: "gallery.photoUpdated",
      message: "改了相册条目的信息。",
      detail: { id: input.id },
    });
  }

  return result;
}

/** 从相册里移除（**不删原图**，见服务层那段）。 */
export async function deletePhotoAction(
  id: string,
): Promise<ActionResult<undefined>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await deletePhoto(id);

  if (result.ok) {
    await logOperation(auth.data.id, {
      level: "success",
      event: "gallery.photoRemoved",
      message: "从相册里移除了一张照片。",
      detail: { id },
    });
  }

  return result;
}
