import "server-only";

import type { Media } from "@/lib/db/schema";
import { saveAvatar } from "@/lib/services/avatars";
import type { MediaChannel } from "@/lib/settings/files";
import { registerMedia } from "@/lib/services/media";
import {
  saveSiteFile,
  saveSiteIcon,
  saveSiteImage,
  saveSiteVideo,
  type SiteAssetKind,
} from "@/lib/services/site-assets";
import { removeObject } from "@/lib/services/storage";

/**
 * 上传一个文件，并把它登记进媒体库。
 *
 * 「落盘」与「登记」两个步骤收在一个函数里，是因为**调用方几乎总是两样都要**，而分开
 * 写就一定会出现「有人调了落盘忘了登记」——那种文件会安静地躺在磁盘上，文件页里看不到，
 * 也没有任何地方会提示。
 *
 * ── 顺序与失败方向 ──────────────────────────────────────────────────────
 * 先落盘、后登记（理由见 `services/media.ts` 顶部）。登记失败时**把刚落盘的文件删掉**：
 * 这一次上传整体失败了，用户的动作是重试，而重试会生成一个新的随机文件名。留下旧文件
 * 只会积累一批谁也看不见的垃圾，并且破坏「磁盘上的都在库里」这个不变量 —— 文件页正是
 * 靠它才可信。
 */

export type UploadProbe = {
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
};

export type UploadOutcome =
  | {
      ok: true;
      media: Media;
      /** 存成了但有话要说。眼下只有「这是个可执行文件」这一种，见 `SiteAssetUploadResult`。 */
      warning?: "executable";
    }
  | { ok: false; message: string };

const EMPTY_PROBE: UploadProbe = {
  width: null,
  height: null,
  durationSeconds: null,
};

/** 头像单独一个目录（按用户分层），因此在这里分派而不是在 site-assets 里。 */
const AVATAR_COLLECTION = "avatar";

/**
 * 另外两个要单独认的分类 slug。
 *
 * ⚠️ 它们与 `lib/settings/content.ts` 里那几个分类定义是**同一个字符串**，而这里
 * 没有 import 它：那一份在设置系统的注册表侧，import 过来会让「上传一个文件」这件事
 * 拖进整棵设置注册表。上面那个 `AVATAR_COLLECTION` 当初也是这么定的（同一条理由）。
 *
 * 代价是改 slug 时要记得改两处 —— 但**分类 slug 是数据的一部分**（库里的
 * `media_collections` 行、已有的 `/uploads/...` 路径都按它走），本来就不该随手改。
 */
const SYSTEM_COLLECTION = "system";
const COMMENT_COLLECTION = "comment";

export async function saveAndRegister(options: {
  kind: SiteAssetKind;
  collectionSlug: string;
  file: File;
  /** 上传者。未登录或系统初始化时为 null。 */
  uploadedBy: string | null;
  probe?: UploadProbe;
  /**
   * 登记进媒体库时用的 MIME，覆盖 `file.type`。
   *
   * `file.type` 是**客户端报上来的**。站主自己上传时那没关系（挡的是选错文件），但当
   * 调用方换成任何注册用户时，让上传者决定自己的文件被记成什么类型就不合适了 ——
   * `image/svg+xml` 与 `image/png` 在本站的呈现方式与 CSP 待遇并不一样。
   *
   * 所以评论配图那条路会先读文件头、把**认出来的**类型传进来（见
   * `validation/comment-images.ts`）。不给这一项时照旧用 `file.type`。
   */
  mimeTypeOverride?: string;
  /**
   * 这次上传走的是不是**后台**那条路（调用方已经过了 `requireEditor`）。
   *
   * ⚠️ **由调用方声明，不在这里从会话里推。** 服务层不做鉴权是本项目一贯的分法，
   * 而一个「自己判断自己有没有权限」的函数会把那条界线从 guard 挪到一个没人会去
   * 审的服务模块里 —— `resolveMediaPolicy()` 的注释把这条写全了。
   *
   * 它影响两件事：`allowSvgInAdmin` 那个开关算不算数，以及这一次按**后台**那份
   * 扩展名名单判还是按**前台**那份。
   *
   * 📌 不给就是「不是后台」—— 这是**安全**的那一侧，所以默认值选它。
   */
  privileged?: boolean;
  /**
   * 本次上传是否声明为私密调用，即只能落在私有读写的目标上。
   *
   * 与 `privileged` 同一个形状：由调用方声明，服务层不自行推导。照片一级入口的私密
   * 调用传 true，其余（媒体相册、编辑器、评论配图）都传空，允许落到公开目标。
   *
   * 判据原先写在 site-assets.ts 里按上传通道推导，而 album 通道同时服务两类调用方，
   * 推导出来的结论对媒体相册是错的。
   */
  requirePrivate?: boolean;
  /**
   * 指定落哪个目标，null 为本机存储。
   *
   * 站点配置了不止一个可选位置时，由站主在上传前选好传下来；只有一个可选位置时
   * 界面不弹选择，也不传本项，落在哪个目标由 storage.ts 的默认规则决定。
   */
  targetId?: string | null;
}): Promise<UploadOutcome> {
  const { kind, collectionSlug, file, uploadedBy } = options;
  const probe = options.probe ?? EMPTY_PROBE;

  const saved = await saveToDisk(
    kind,
    file,
    collectionSlug,
    uploadedBy,
    options.privileged === true,
    options.requirePrivate === true,
    options.targetId,
  );
  if (!saved.ok) return saved;

  const registered = await registerMedia({
    collectionSlug,
    filename: file.name,
    url: saved.url,
    mimeType: options.mimeTypeOverride ?? file.type,
    sizeBytes: file.size,
    width: probe.width,
    height: probe.height,
    durationSeconds: probe.durationSeconds,
    uploadedBy,
    backendId: saved.backendId,
  });

  if (!registered.ok) {
    await removeObject(saved.url);
    return registered;
  }

  return saved.warning === undefined
    ? { ok: true, media: registered.media }
    : { ok: true, media: registered.media, warning: saved.warning };
}

/* -------------------------------------------------------------------------- */
/* 内部                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 这一次上传属于哪个**用途**。
 *
 * ⚠️ 这里是「文件类型」与「用途」两条轴交汇的唯一一处，所以判断写在这里而不是散在
 * 各调用点：`kind` 说这是什么字节流（浏览器报的 MIME 归的类），`collection` 说它
 * 从哪个入口进来 —— 而**大小上限认的是后者**（一张 JPEG 进相册是 6 MB、进头像
 * 是 2 MB，字节流一模一样）。
 *
 * ── 为什么 `image` 那一支要按 collection 再分三档 ────────────────────────
 * 因为这三条路的上限与格式确实不同，而它们在 `saveSiteImage()` 那一层看起来是同一个
 * 调用。系统资源、相册、评论配图的差别只有调用方知道 —— 那正是把这张表放在
 * `media-upload.ts` 而不是 `site-assets.ts` 的原因。
 *
 * 📌 `moment`（瞬息附件）与 `album` 共用一档：它们都是「用户挑的图」，上限没有理由
 * 不同。哪天站主想给瞬息单独一档，在这里加一个分支、在 `files.ts` 加一条默认值即可。
 */
function purposeFor(
  // 「附件」不走这里 —— 调用方已经在上面把它分派掉了。参数类型收窄是**故意**的：
  // 这样将来有人把 file 传进来时，tsc 会当场拦下，而不是让它悄悄落进 album 那一档。
  kind: Exclude<SiteAssetKind, "file">,
  collectionSlug: string,
): Exclude<MediaChannel, "avatar"> {
  if (kind === "video") return "video";
  if (kind === "icon") return "icon";
  if (collectionSlug === COMMENT_COLLECTION) return "commentImage";
  if (collectionSlug === SYSTEM_COLLECTION) return "system";

  return "album";
}

async function saveToDisk(
  kind: SiteAssetKind,
  file: File,
  collectionSlug: string,
  uploadedBy: string | null,
  privileged: boolean,
  requirePrivate: boolean,
  targetId: string | null | undefined,
): Promise<
  | { ok: true; url: string; backendId: string | null; warning?: "executable" }
  | { ok: false; message: string }
> {
  if (collectionSlug === AVATAR_COLLECTION) {
    if (!uploadedBy) {
      return { ok: false, message: "上传头像前需要先登录。" };
    }

    /*
      头像路径的 `media` 行由 `avatars.ts` 自行登记，该项在该层已写进库，
      此处只为满足返回类型补一个值。`saveAvatar` 不回传目标 id 是刻意的：登记不在
      本函数手里，回传一个本函数并不使用的值，会让人以为本函数在使用。
    */
    const result = await saveAvatar(uploadedBy, file);
    return result.ok ? { ok: true, url: result.url, backendId: null } : result;
  }

  /*
    ⚠️ 「附件文件」在 `purposeFor()` **之前**分派，因为它没有通道。

    `purposeFor()` 回答的是「这次上传属于哪一个上传通道」，而那张表是按**媒体**
    建的（相册、头像、站点资源、站点视频、评论配图）。一个 `.zip` 不属于其中任何
    一个 —— 硬塞进某一档会让它继承那一档的体积上限与格式清单，而那两样都不是
    为它准备的。

    它的规则来自另一处：按扩展名的白黑名单，加上「附件文件上传限制」那一个数。
    两者都在 `resolveExtensionPolicy()` 里。
  */
  if (kind === "file") {
    return saveSiteFile(file, { privileged, targetId });
  }

  const purpose = purposeFor(kind, collectionSlug);

  /*
    图标分支不接 requirePrivate：图标的上传通道只有设置页一处（站点图标、登录
    背景），不经过照片选择器，因而无需私密声明。
  */
  const result =
    purpose === "video"
      ? await saveSiteVideo(file, { privileged, requirePrivate, targetId })
      : purpose === "icon"
        ? await saveSiteIcon(file, { privileged })
        : await saveSiteImage(file, purpose, {
            privileged,
            requirePrivate,
            targetId,
          });

  return result.ok
    ? { ok: true, url: result.url, backendId: result.backendId }
    : result;
}

/*
  回滚一个刚落盘的文件不需要额外代码 —— 直接 `removeObject(url)`（见上面 `registerMedia`
  失败那一支）。它曾经是本文件里一个按 URL 前缀分派的局部函数，那是因为当时只有
  `services/` 里那几个服务知道路径怎么拼；现在那件事归 `services/storage.ts`，这里也就
  没有可删的了。
*/
