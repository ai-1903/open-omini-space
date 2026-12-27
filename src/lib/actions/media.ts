"use server";

import { revalidatePath } from "next/cache";

import { requireDashboardEditorAction } from "@/lib/auth/guard";
import type { Media } from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import {
  attachDirectMediaUrls,
  countMedia,
  deleteMedia,
  EXTERNAL_MEDIA_VIEW_SLUG,
  listMedia,
  registerExternalMedia,
  updateMediaMeta,
  type MediaKind,
  type MediaListItem,
} from "@/lib/services/media";
import { acceptExtensionsOf } from "@/lib/media-extensions";
import { resolveExtensionPolicy } from "@/lib/services/media-policy";
import { saveAndRegister } from "@/lib/services/media-upload";
import { mediaUrlForSite } from "@/lib/media/url.server";
import type { SiteAssetKind } from "@/lib/services/site-assets";
import { listStorageTargetOptions } from "@/lib/services/storage-backends";
import { ALBUM_COLLECTION } from "@/lib/settings/content";
import {
  MEDIA_COLLECTION_FIELD,
  MEDIA_FILE_FIELD,
  MEDIA_PRIVATE_FIELD,
  MEDIA_PROBE_FIELDS,
  MEDIA_TARGET_FIELD,
  MEDIA_TARGET_LOCAL,
  readProbeDuration,
  readProbeNumber,
  type StorageTargetOption,
} from "@/lib/validation/media";

/**
 * 媒体库的写入口。
 *
 * 「上传」这条通道与设置页那三条（`actions/structured.ts`）共用
 * `services/media-upload.ts` 里的核心；区别只在**谁来挑白名单**：
 *
 *   - 设置页的调用方知道自己在传什么（Hero 的图片槽、站点图标槽），所以显式指定 kind。
 *   - 文件页与相册是通用入口，接受图片与视频，由 MIME 决定走哪条白名单。
 *
 * 后者意味着相册也收 SVG。这是有意的：`next.config.ts` 给 `/uploads/:path*` 下发的
 * `sandbox` CSP 挡的是「直连时执行脚本」，与文件放在哪个分类无关。而 `og:image` 那条
 * 「不要 SVG」的限制仍然成立 —— 分享预览图走的是设置页那条显式指定 `image` kind 的
 * 通道，它依旧拒收 SVG。
 */

/**
 * 按 MIME 决定走哪条白名单。
 *
 * 返回 null 表示这个类型哪条都不收，调用方据此给出「只支持……」的提示 —— 那条提示由
 * `services/site-assets.ts` 的 `KINDS` 表提供，这里不重复一遍格式清单。
 */
function kindFor(mimeType: string): SiteAssetKind {
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType === "image/svg+xml") return "icon";
  if (mimeType.startsWith("image/")) return "image";

  /*
    ══════════════════════════════════════════════════════════════════════════
      ⚠️ 认不出的类型落到「附件」，**不再是一个错误**
    ══════════════════════════════════════════════════════════════════════════
    这里先前返回 `null`，调用方据此回一句「不支持的文件类型」—— 于是在这一版之前，
    媒体库**不可能**收下一个 `.zip`，哪怕站主在设置里把它列进了白名单。

    现在它落到 `"file"`，由 `resolveExtensionPolicy()` 按**扩展名**判。两件事值得
    说清楚：

    ① 判据换了一条轴。图片与视频按 MIME 判（`resolveMediaPolicy`），附件按扩展名判
       （`resolveExtensionPolicy`）—— 因为 `.zip` 的 MIME 在三个浏览器里可能是
       `application/zip`、`application/x-zip-compressed` 或者空串，拿它判会得到
       「站主明明放行了 zip，传上去却被拒」。

    ② 浏览器报错 MIME 时，一张图片会掉进这条路。那时它的命运由扩展名决定 ——
       而默认那份白名单里**没有** `jpg`、`png` 这些（它们是媒体，归另一条路管），
       所以它会被回一句「不支持 .jpg 格式的文件」。

       这个边界是**有意留着**的：把图片扩展名也列进去的话，一张掉进来的 `.jpg` 会
       被当成附件存下来 —— 它没有缩略图、不进相册、`isMediaMime()` 判它也是文件。
       对用户来说那比一句明确的拒绝更难看懂。

       📌 现实里极少走到：主流浏览器对常见图片都会给出 MIME。真遇到时，站主把那
       几个扩展名加进名单即可，代价是一次配置而不是一次改代码。
  */
  return "file";
}

/**
 * 媒体库那几页都要重新渲染：计数、网格、分类下的列表都变了。
 *
 * ⚠️ **两个根都要，不是其中一个。**
 *
 * 库在两个地方渲染，它们读的是同一张表：
 *
 *   `/dashboard/photos/[collection]`   按分类分的那些页（相册、头像、评论配图……）
 *   `/dashboard/files`                 「文件管理」，只取非媒体的那些
 *
 * 先前这里只有后一个，而它当时**根本不存在** —— 那时媒体库只在 `photos` 下面，
 * 于是这个失效调用一直在对一个不存在的路径说话：不报错，也没有任何效果，看起来
 * 只是「上传之后要手动刷一下」。2026-09-16 建出 `/dashboard/files` 之后它恰好变得
 * 有意义了，而**缺的那一个仍然是缺的** —— 这个是那一轮补上的。
 *
 * 📌 两次失效而不是一次 `revalidatePath("/dashboard", "layout")`：那会把整个后台
 * 都标脏（文章、设置、身份中心……），而它们与一次上传无关。
 */
function revalidateLibrary() {
  // `layout` 而非默认的 `page`：分类是动态段，一次上传会让**所有**分类页的计数变。
  revalidatePath("/dashboard/photos", "layout");
  revalidatePath("/dashboard/files", "layout");
}

/**
 * 上传位置的可选项，供选择器在上传前询问站主。
 *
 * 私密调用只列私有目标：该类调用的图走签名地址，落公有读目标则签名失去意义，见
 * services/site-assets.ts 中 requirePrivate 的说明。非私密调用列出全部启用目标与
 * 本机存储。
 *
 * 本机存储的 access 是私有，因此私密调用也会列出本机。本机排在最后，界面的默认选中
 * 取自第一个非本机的私有目标。
 *
 * 只有一个可选项时界面不弹选择，本函数照常返回，由界面判断。
 */
export async function listUploadTargetsAction(
  privateOnly: boolean,
): Promise<ActionResult<{ options: readonly StorageTargetOption[] }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const all = await listStorageTargetOptions();

  return ok({
    options: privateOnly
      ? all.filter((option) => option.access === "private")
      : all,
  });
}

/**
 * 上传一个文件到媒体库。
 *
 * 浏览器会先把尺寸与时长探出来随表单一起提交（见 `lib/media-probe.ts`）—— 服务端把它们
 * 当作**展示用的建议值**收下，探不到的字段就是 null。
 */
export async function uploadMediaAction(
  formData: FormData,
): Promise<ActionResult<{ media: Media }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const file = formData.get(MEDIA_FILE_FIELD);
  if (!(file instanceof File) || file.size === 0) {
    return fail("VALIDATION", "请先选择一个文件。");
  }

  const kind = kindFor(file.type);

  const rawCollection = formData.get(MEDIA_COLLECTION_FIELD);
  const collectionSlug =
    typeof rawCollection === "string" && rawCollection.trim() !== ""
      ? rawCollection.trim()
      : ALBUM_COLLECTION;

  /*
    目标字段的三种取值：缺失与空串都不指定，MEDIA_TARGET_LOCAL 表示本机存储，其余
    按目标 id 处理。id 是否可用由存储层校验，此处不做判断，也不从形式上过滤。
  */
  const rawTarget = formData.get(MEDIA_TARGET_FIELD);
  const target =
    typeof rawTarget === "string" && rawTarget.trim() !== ""
      ? rawTarget.trim()
      : null;
  const targetId =
    target === null
      ? undefined
      : target === MEDIA_TARGET_LOCAL
        ? null
        : target;

  const result = await saveAndRegister({
    kind,
    collectionSlug,
    file,
    uploadedBy: auth.data.id,
    /*
      后台上传通过 `requireDashboardEditorAction()` 鉴权。

      它决定这次按**后台**那份扩展名名单判、以及 `allowSvgInAdmin` 算不算数。
      媒体库是站主自己的入口，所以是 `true`；评论配图那条路（前台访客）不传。
    */
    privileged: true,
    /*
      私密调用由表单里的一个字段声明，见 MEDIA_PRIVATE_FIELD 的说明。上传本身分不出
      调用方是照片一级入口还是媒体相册：两者提交的文件形状完全一样。

      只有显式的 "1" 算数，字段缺失、为空串或任何其它取值都按非私密处理，也就是允许
      落到公开目标。与 privileged 同样取安全的一侧。
    */
    requirePrivate: formData.get(MEDIA_PRIVATE_FIELD) === "1",
    targetId,
    probe: {
      width: readProbeNumber(formData.get(MEDIA_PROBE_FIELDS.width)),
      height: readProbeNumber(formData.get(MEDIA_PROBE_FIELDS.height)),
      durationSeconds: readProbeDuration(
        formData.get(MEDIA_PROBE_FIELDS.duration),
      ),
    },
  });

  if (!result.ok) return fail("VALIDATION", result.message);

  await logOperation(auth.data.id, {
    level: "success",
    event: "media.uploaded",
    message: "上传了一个媒体文件。",
    detail: {
      id: result.media.id,
      kind,
      collection: collectionSlug,
      sizeBytes: result.media.sizeBytes,
    },
  });

  revalidateLibrary();

  /*
    ⚠️ 警告要**递出去**，不能在这里吞掉。

    「可执行文件被允许」这件事在设置页上有一句提示，但上传那一刻才是它真正发生
    的时候 —— 而站主可能很久没进过那一页。返回给调用方，界面上就有机会说一句。
  */
  const media = {
    ...result.media,
    url: await mediaUrlForSite(result.media.url),
  };

  return result.warning === undefined
    ? ok({ media })
    : ok({ media, warning: result.warning });
}

/**
 * 把一条外部图片地址登记进媒体库。
 *
 * 图片选择器的「载入外链」走本入口：用户在输入框里粘一个地址，点载入，服务端把
 * 记成一条 source='external' 的媒体行（字节留在别处）。登记的图片会出现在
 * 文件管理里，也会出现在选择器的列表中。
 *
 * 注意：服务端不会去请求该地址（SSRF 与「一次登记拖住一个请求」都会跟着来）。
 * 打不开的链接在浏览器渲染时才表现为加载失败，登记本身照常成功。
 *
 * 入参除 `url` 外都是可选提示值；URL 形状与图片类型在服务层校验，失败返回
 * VALIDATION（用户可改）或 NOT_FOUND（分类不存在）。
 *
 * 注意：同一 URL 重复登记走 onConflictDoUpdate，只更新与来源、存储相关的列，
 * 不更新 alt 与 ageRating —— 两者是站主手工填的元数据，一次重登记不该静默改掉。
 * 要改替代文本与分级，走 `updateMediaMetaAction`；也就是说「再登记一次」不等于
 * 「保存详情」，界面不要把两件事合成一个按钮。
 */
export async function registerExistingMediaAction(input: {
  url: string;
  filename?: string;
  mimeType?: string;
  sizeBytes?: number;
  width?: number | null;
  height?: number | null;
  alt?: string;
  /** 运行期由 zod 校验取值；类型上收窄在服务层边界，此处允许界面传字符串。 */
  ageRating?: string;
  collectionSlug?: string;
}): Promise<ActionResult<{ media: Media }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await registerExternalMedia({
    url: input.url,
    filename: input.filename,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    width: input.width ?? null,
    height: input.height ?? null,
    alt: input.alt,
    ageRating: input.ageRating as Media["ageRating"] | undefined,
    collectionSlug: input.collectionSlug,
    uploadedBy: auth.data.id,
  });

  if (!result.ok) return fail(result.code, result.message);

  await logOperation(auth.data.id, {
    level: "success",
    event: "media.registered",
    message: "把一条外部图片地址登记进了媒体库。",
    detail: { id: result.media.id, mimeType: result.media.mimeType, source: result.media.source },
  });

  revalidateLibrary();
  return ok({
    media: {
      ...result.media,
      url: await mediaUrlForSite(result.media.url),
    },
  });
}

/** 改显示名、Alt 与适龄。属于媒体详情里可手工编辑的几项。 */
export async function updateMediaMetaAction(input: {
  id: string;
  displayName: string;
  alt: string;
  ageRating: string;
}): Promise<ActionResult<{ media: Media }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await updateMediaMeta(input.id, {
    displayName: input.displayName,
    alt: input.alt,
    ageRating: input.ageRating,
  });

  if (!result.ok) return fail("VALIDATION", result.message);

  await logOperation(auth.data.id, {
    level: "success",
    event: "media.metaUpdated",
    message: "改了媒体条目的显示名、Alt 与适龄。",
    detail: { id: input.id, ageRating: input.ageRating },
  });

  revalidateLibrary();
  return ok({
    media: {
      ...result.media,
      url: await mediaUrlForSite(result.media.url),
    },
  });
}

/**
 * 删除一个文件：行与磁盘上的文件一起。
 *
 * 被文章当作封面的那张会退回无封面（外键是 `set null`），文章本身不受影响。
 */
export async function deleteMediaAction(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await deleteMedia(id);
  if (!result.ok) return fail("NOT_FOUND", result.message);

  await logOperation(auth.data.id, {
    level: "warning",
    event: "media.deleted",
    message: "删除了一个媒体文件（磁盘上的文件一起删）。",
    detail: { id },
  });

  revalidateLibrary();
  return ok({ id });
}

/**
 * 后台上传时，选择框该让挑什么。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要一个动作，而不是让调用方自己算
 * ══════════════════════════════════════════════════════════════════════════
 * 这份清单来自**设置**（`files.mediaExtensions`），而设置带 `server-only` ——
 * 客户端组件拿不到。选择器就是一个客户端组件，它开在编辑器的深层（下载卡片里
 * 那个「选择」按钮），把 accept 从服务端一路透传下去要穿过整棵编辑器树。
 *
 * 所以由它自己问一次。**一次**：结果在调用方那一侧缓存住，而这是一个纯读取、
 * 不随单次打开而变的值。
 *
 * ⚠️ 取的是**后台**那一份（`privileged: true`）—— 这个选择器只会出现在后台。
 * 前台访客没有调用它的路径。
 */
export async function loadUploadAcceptAction(): Promise<
  ActionResult<{ accept: string | null }>
> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const policy = await resolveExtensionPolicy({ privileged: true });
  const extensions = acceptExtensionsOf(policy.list);

  /*
    ⚠️ 名单为空时给的是 `null`（不写 accept 属性），不是空串。

    空白名单的语义是「不限制」，而 `accept=""` 在浏览器里是「什么都不让选」——
    两者正好相反。这一步的翻译必须发生在服务端这一侧，因为只有它知道「空」
    代表哪一个意思。
  */
  return ok({
    accept: extensions.length === 0 ? null : extensions.join(","),
  });
}

/**
 * 批量删除。
 *
 * 逐个删而不是一条 `DELETE ... WHERE id IN (...)`：磁盘上的文件要跟着删，而那是每个
 * 文件一次的系统调用。逐条走 `deleteMedia` 还有一个好处 —— 其中某一个失败（比如另一处
 * 正在引用）不会带走其余已经成功的。返回值里带上成功与失败的条数，让调用方说清楚发生了什么，
 * 而不是笼统一句「操作失败」。
 */
export async function deleteMediaBatchAction(
  ids: readonly string[],
): Promise<ActionResult<{ deleted: number; failed: number }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  if (ids.length === 0) return fail("VALIDATION", "未选中任何文件。");

  let deleted = 0;
  let failed = 0;

  for (const id of ids) {
    const result = await deleteMedia(id);
    if (result.ok) deleted += 1;
    else failed += 1;
  }

  /*
    一条汇总，不是每个 id 一条：批量删一百张会写一百行操作日志，而事后要问的
     「是否删掉、删了几张」由该条记录回答。failed 写进 detail，因为该值需要解释。
  */
  await logOperation(auth.data.id, {
    level: failed > 0 ? "warning" : "success",
    event: "media.batchDeleted",
    message: "批量删除了媒体文件。",
    detail: { requested: ids.length, deleted, failed },
  });

  revalidateLibrary();
  return ok({ deleted, failed });
}

/**
 * 取下一批文件，供照片页的「加载更多」使用。
 *
 * 首页由服务端渲染（那样首屏不需要等一次往返），之后的每一批走这里。做成 Action 而不
 * 是路由处理器，并使用 `requireDashboardEditorAction` 保证后台访问权限。
 *
 * 同时返回总数 —— 调用方据此判断还有没有下一批，也用来显示「已显示 30 / 128」。
 *
 * 每一项在媒体行之外带上 `directUrl`：本站上传且字节落在公有读目标时是源对象直链，
 * 其余为 null。解析与批量查询在服务层（`attachDirectMediaUrls`），本层只做鉴权与
 * 委托；目标配置与凭据都不经过本层，返回给浏览器的只有地址。
 */
export async function loadMediaPageAction(input: {
  collectionSlug: string;
  /**
   * 只取媒体、只取文件，或两者都要（省略）。
   *
   * 「文件管理」那一页给的是 `"file"` —— 它与分类是**两条正交的轴**：分类说「这个
   * 东西是干什么用的」，这一条说「它是什么」。一个上传错了地方的文件仍然该出现在
   * 文件管理里，所以那一页同时用着两者。
   */
  kind?: MediaKind;
  /**
   * 只取私有读写目标与本机存储中的媒体。
   *
   * 由图片选择器的「私有访问」属性一路传下来，默认关。见 `lib/services/media.ts`
   * 的 `privateAccessCondition`。
   */
  privateOnly?: boolean;
  offset: number;
  limit: number;
}): Promise<ActionResult<{ items: MediaListItem[]; total: number }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  /*
    外部资源视图（照片页的伪分类）按来源取数，不按分类：外部资源可能登记在任意分类下。
    其余视图保持按分类过滤。列表与计数的条件必须一致，否则「总数」与列表会对不上。
  */
  const externalView = input.collectionSlug === EXTERNAL_MEDIA_VIEW_SLUG;

  const [items, total] = await Promise.all([
    listMedia({
      collectionSlug: externalView ? undefined : input.collectionSlug,
      kind: input.kind,
      privateOnly: input.privateOnly,
      source: externalView ? "external" : undefined,
      offset: Math.max(input.offset, 0),
      // 上限写死，免得调用方（或一个被改过的请求）一次要走整张表。
      limit: Math.min(Math.max(input.limit, 1), 60),
    }),
    countMedia(
      externalView ? undefined : input.collectionSlug,
      input.kind,
      input.privateOnly,
      externalView ? "external" : undefined,
    ),
  ]);

  /*
    先取行、再批量解析直链：直链要按本页出现的目标去查，与列表共用一次查询。
    解析失败（数据层意外）照常向上抛，不折成 directUrl: null，避免把「查不到」
    伪装成「本机/私有」；两类结果的界面显示不同。
  */
  const resolved = await attachDirectMediaUrls(items);

  return ok({
    items: await Promise.all(
      resolved.map(async (item) => ({
        ...item,
        url: await mediaUrlForSite(item.url),
      })),
    ),
    total,
  });
}
