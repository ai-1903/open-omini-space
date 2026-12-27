import "server-only";

import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNull,
  like,
  not,
  or,
  sql,
} from "drizzle-orm";

import { getOrSet } from "@/lib/cache/store";
import { STORAGE_TARGETS_TAG } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import {
  media,
  mediaCollections,
  storageBackends,
  type Media,
  type MediaCollection,
} from "@/lib/db/schema";
import { placeholderHashFromUrl } from "@/lib/services/photo-derivatives";
import {
  keyFromUrl,
  publicObjectUrlFor,
  removeObject,
  urlForKey,
} from "@/lib/services/storage";
import { ALBUM_COLLECTION, SYSTEM_COLLECTION } from "@/lib/settings/content";
import {
  externalMediaSchema,
  filenameFromUrl,
  imageMimeFromUrl,
  mediaMetaSchema,
} from "@/lib/validation/media";

/**
 * 媒体库的数据访问。
 *
 * 每一次上传都在这里登记一行 —— 在这之前上传只是「落盘 + 返回 URL」，磁盘上有什么、
 * 多大、谁传的，数据库一概不知道。
 *
 * ── 登记与落盘是两步，顺序不能反 ────────────────────────────────────────
 * 文件先由上传通道写进 `storage/uploads/`，拿到 URL 之后再调这里登记。反过来做的话，
 * 会出现「数据库里有一行，磁盘上没有文件」—— 那种坏图会在文件库里一直显示占位符，
 * 而且无从判断是没传成功还是被误删了。当前顺序下最坏的结果是「磁盘上多一个没人引用
 * 的文件」，那是一个可以事后清理的、看得见的状态。
 */

/* -------------------------------------------------------------------------- */
/* 分类                                                                        */
/* -------------------------------------------------------------------------- */

/** 全部媒体分类，按 sort_order。 */
export async function listCollections(): Promise<MediaCollection[]> {
  return db
    .select()
    .from(mediaCollections)
    .orderBy(mediaCollections.sortOrder, mediaCollections.label);
}

/** 按 slug 取一个分类。上传通道用它把「传到哪儿」翻译成外键。 */
export async function getCollectionBySlug(
  slug: string,
): Promise<MediaCollection | null> {
  const [row] = await db
    .select()
    .from(mediaCollections)
    .where(eq(mediaCollections.slug, slug))
    .limit(1);

  return row ?? null;
}

/* -------------------------------------------------------------------------- */
/* 登记                                                                        */
/* -------------------------------------------------------------------------- */

export type MediaRegistration = {
  /** 归属分类的 slug，例如 `album` / `avatar` / `system`。 */
  collectionSlug: string;
  /** 上传时的原始文件名。只用于显示。 */
  filename: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
  uploadedBy?: string | null;
  /**
   * 字节所属的存储目标。`null` 或省略都表示本地盘。
   *
   * 由落盘侧回传（`putObject` 的返回值），本层不经手判断。图片选择器要按访问形态
   * 过滤，靠本列才知道某条媒体是否位于私有读写的目标 —— 见 `docs/air-data.md`
   * 第 4.2.4 节。
   */
  backendId?: string | null;
  /**
   * 该行的来源。省略时按 upload 处理 —— 走本函数登记的绝大多数是本站上传。
   *
   * 注意：外链请用 registerExternalMedia()，该函数会把 URL 形状与图片类型先校验一遍。
   * 直接在此处传 external 是给种子脚本与迁移用的后门，不做校验。
   */
  source?: "upload" | "external";
  /** 无障碍替代文本。省略时留空串（列本身也有默认值）。 */
  alt?: string;
  /** 适龄档位。省略时按 `all`。 */
  ageRating?: Media["ageRating"];
};

/**
 * 登记一条外链图片的入参。除 `url` 外都是可选的提示值（见 `validation/media.ts`
 * 的 `externalMediaSchema`）。
 */
export type ExternalMediaRegistration = {
  url: string;
  filename?: string;
  mimeType?: string;
  sizeBytes?: number;
  width?: number | null;
  height?: number | null;
  alt?: string;
  ageRating?: Media["ageRating"];
  collectionSlug?: string;
  uploadedBy?: string | null;
};

/**
 * 外链登记的结果。
 *
 * code 与 ActionErrorCode 的三档同名，但不 import 该类型：服务层不该依赖
 * 界面的错误码枚举（lib/errors.ts 服务于表单），此处只保证取值落在该三档之内，
 * 由 action 层转成 ActionResult。
 */
export type ExternalMediaOutcome =
  | { ok: true; media: Media }
  | { ok: false; code: "VALIDATION" | "NOT_FOUND" | "UNKNOWN"; message: string };

/**
 * 登记一个已经落盘的文件。
 *
 * 尺寸与时长由**浏览器**在提交前探测（`<img>` 的 naturalWidth、`<video>` 的
 * duration）—— 浏览器本来就知道，服务端为此引一个图片解析库不值得。它们因此是「建议
 * 值」：拿不到就是 null，界面上显示成「未知」，而不是让整个上传失败。
 *
 * 分类找不到时**不**静默塞进相册：那会让一次拼错的 slug 变成一批归错类的文件，而
 * 归错类这件事在界面上是看得见却不容易批量纠正的。宁可让上传报一个错。
 */
export async function registerMedia(
  input: MediaRegistration,
): Promise<{ ok: true; media: Media } | { ok: false; message: string }> {
  const collection = await getCollectionBySlug(input.collectionSlug);

  if (!collection) {
    return {
      ok: false,
      message: `媒体分类「${input.collectionSlug}」不存在。`,
    };
  }

  /*
    ══════════════════════════════════════════════════════════════════════════
      占位哈希：**在这里算，因为这里是所有上传的唯一入口**
    ══════════════════════════════════════════════════════════════════════════
    放在这里的理由不是省事，是**没有第二个地方需要记得**。占位图这件事一旦要靠
    「每个调用方自己算一次」，就一定会有下一条上传路径忘掉它 —— 而忘了的症状是
    那一类图永远没有占位、永远是白的，且没有任何报错。

    ⚠️ 只有图片。视频、音频、附件算不出哈希，也算不出一个有意义的东西来；
    拿它们的字节去喂一个图像解码器只会换来一条没用的错误日志。
  */
  const thumbhash = input.mimeType.startsWith("image/")
    ? await placeholderHashFromUrl(input.url)
    : null;

  try {
    const [row] = await db
      .insert(media)
      .values({
        collectionId: collection.id,
        filename: input.filename,
        url: input.url,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        thumbhash,
        width: input.width ?? null,
        height: input.height ?? null,
        durationSeconds: input.durationSeconds ?? null,
        uploadedBy: input.uploadedBy ?? null,
        backendId: input.backendId ?? null,
        source: input.source ?? "upload",
        alt: input.alt ?? "",
        ageRating: input.ageRating ?? "all",
      })
      .onConflictDoUpdate({
        /*
          同一个 URL 已经登记过（重复提交、或者浏览器重试了一次上传）时原地更新，
          而不是报错。URL 里的文件名是随机串，撞车只可能来自重复登记。

          `set` 里刻意不动 `alt` 与 `ageRating`：那是管理员手工填的元数据，
          一次重传不该把它抹掉。

          `backendId` 也不动。同一个 URL 指向同一个对象，字节并未搬家；而部分调用方
          （种子脚本、后台动作）不传本项，跟着更新会把已有的值抹成「本地」。

          `source` 同理只在显式给定时才写：一条 `/uploads/…` 的遗留记录被补登记时
          可能不带本项，跟着更新会把已有的值从 upload 翻成 external。
        */
        target: media.url,
        set: {
          filename: input.filename,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          width: input.width ?? null,
          height: input.height ?? null,
          durationSeconds: input.durationSeconds ?? null,
          collectionId: collection.id,
          ...(input.source ? { source: input.source } : {}),
          /*
            ⚠️ 哈希也一起更新，而且**只在这次算出来了才覆盖**：重传同一张图时算出来
            的当然是同一个值；但万一这次算失败（文件正好读不到），把上一次算好的
            抹成 null 是净损失 —— 那一列本来就是可空的，保留旧的更划算。
          */
          ...(thumbhash ? { thumbhash } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    return { ok: true, media: row };
  } catch (error) {
    console.error("[media] 登记失败:", error);
    return { ok: false, message: "登记媒体文件时出错，请重试。" };
  }
}

/**
 * 登记一条外链图片：字节不在本站，只把地址记进文件管理。
 *
 * 与 registerMedia() 的分工是「校验在哪一侧」。上传路径的校验在落盘层
 * （扩展名白名单、大小、SVG 脚本），而外链无落盘步骤，于是形状校验必须在本层完成 ——
 * 否则一条 URL 会绕过所有把关直接进库。
 *
 * 注意：不会去请求该地址。探测可达性看着贴心，实际是给了一个 SSRF 入口（服务端
 * 被诱导去访问内网地址），换来的只是一句「链接打不开」—— 该事实浏览器在渲染
 * 时本来就会告诉用户。所以不可达的外链登记照样成功。
 *
 * 失败分档：URL 形状与图片类型是 VALIDATION（用户可改），分类不存在是 NOT_FOUND
 * （配置问题），其余来自数据层的意外失败是 UNKNOWN。
 */
export async function registerExternalMedia(
  input: ExternalMediaRegistration,
): Promise<ExternalMediaOutcome> {
  const parsed = externalMediaSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      code: "VALIDATION",
      message: parsed.error.issues[0]?.message ?? "提交的内容有误。",
    };
  }

  const data = parsed.data;
  const collectionSlug = data.collectionSlug ?? ALBUM_COLLECTION;

  /*
    data.mimeType 是浏览器自述，不能直接信：一个指向 HTML 的地址也可以自称
    image/png。此处的判据只是「类型上像图片」，真正的渲染安全由 img 元素本身保证
    （img 不会执行外站脚本）。缺省时按扩展名推断，推不出就拒 —— 不兜底成 png。
  */
  const mimeType = (data.mimeType ?? imageMimeFromUrl(data.url) ?? "").trim().toLowerCase();

  if (!mimeType.startsWith("image/")) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "只能登记图片，该地址看起来不是图片。",
    };
  }

  const collection = await getCollectionBySlug(collectionSlug);

  if (!collection) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: `媒体分类「${collectionSlug}」不存在。`,
    };
  }

  const result = await registerMedia({
    collectionSlug,
    filename: data.filename?.trim() || filenameFromUrl(data.url) || "外链图片",
    url: data.url,
    mimeType,
    // 外链拿不到字节数，记 0；不为了一个统计数字去联网。
    sizeBytes: data.sizeBytes ?? 0,
    width: data.width ?? null,
    height: data.height ?? null,
    uploadedBy: input.uploadedBy ?? null,
    /*
      来源按地址形状定，不由调用方声明：http(s):// 的字节在别处，是 external；
      站内路径（/uploads/…）的字节在本站，是 upload —— 本情形正是「把历史遗留的
      /uploads 文件补登记进库」的用途，判成本机存储才对。
    */
    source: /^https?:\/\//i.test(data.url) ? "external" : "upload",
    alt: data.alt ?? "",
    ageRating: data.ageRating ?? "all",
    backendId: null,
  });

  if (!result.ok) {
    return { ok: false, code: "UNKNOWN", message: result.message };
  }

  return { ok: true, media: result.media };
}

/* -------------------------------------------------------------------------- */
/* 读取                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 「这一条是媒体，还是一个普通文件」。
 *
 * ⚠️ 它与 `lib/media-kind.ts` 的 `isMediaMime()` 是**同一个判据的两份实现**，
 * 而这次是必需的：那一个跑在浏览器里（决定一格渲染成缩略图还是色板），这一个跑在
 * SQL 里（决定这一刻从库里取出哪些行）。两者不能共用一份 —— 一边是字符串前缀，
 * 一边是 SQL 表达式。
 *
 * 📌 所以**改判据时要改两处**。判据本身很短（就两个前缀），而它短期内不会变：
 * 它回答的是「有没有一帧画面可以铺在网格上」。
 */
export type MediaKind = "media" | "file";

const MEDIA_MIME_PREFIXES = ["image/", "video/"] as const;

function kindCondition(kind: MediaKind | undefined) {
  if (kind === undefined) return undefined;

  /*
    ⚠️ `or()` 的返回类型带着 `undefined`（它允许传空参数），而这里两个前缀是**写死
    的常量**，所以那个分支实际到不了。收窄一下是为了让下面的 `not()` 类型成立 ——
    而不是因为真的可能为空。
  */
  const isMedia = or(
    ...MEDIA_MIME_PREFIXES.map((prefix) => like(media.mimeType, `${prefix}%`)),
  );

  if (isMedia === undefined) return undefined;

  /*
    ⚠️ 空 mimeType 那一行会被算成**文件**，这是有意的。

    `NOT (image/… OR video/…)` 在 SQL 里遇到 NULL 得到的是 NULL（也就是不匹配），
    于是「我不知道它是什么」的那些会从**两边**都消失 —— 既不在媒体页，也不在文件页，
    而它在库里明明有一行。那是最难查的一种：文件在磁盘上、库里有记录，界面上到处
    都找不到它。

    兜一句 `IS NULL` 把它归到文件那一侧：占位色板对它是合适的呈现，而它本来也不该
    出现在相册网格里。
  */
  if (kind === "media") return isMedia;

  return or(not(isMedia), sql`${media.mimeType} IS NULL`);
}

/**
 * 「只能从私有读写目标与本机存储中取用」的判据。
 *
 * 判据是媒体行的来源与目标：先要求 source='upload'，再看目标 —— 空值（本机盘）
 * 放行，非空则问该目标的访问形态。相册的图片经签名地址取用，而签名成立的前提是对象
 * 进私有桶而入口只有本站 —— 对象落在公有读的目标里时，桶地址本身就能取，签名失去
 * 意义。见 `docs/air-data.md` 第 4.2.3 节。
 *
 * 注意：外链一律不参与本判据。字节在别人的服务器上，本站既不控制也不签名；把外链
 * 算作「私有可用」是一句假承诺。外链在不筛私密的列表里照常出现（已登记的文件站主应当
 * 看得到），只是不会被选进要求私有访问的位置。
 *
 * 只判访问形态，不判启用状态：本层回答「允许不允许被相册引用」，而「现在取不取得
 * 到」是存储层的事。把两者混在一处，会让停用一个目标同时把已在相册中的照片从选择
 * 器中抹掉。
 */
function privateAccessCondition() {
  return and(
    eq(media.source, "upload"),
    or(
      isNull(media.backendId),
      inArray(
        media.backendId,
        db
          .select({ id: storageBackends.id })
          .from(storageBackends)
          .where(eq(storageBackends.access, "private")),
      ),
    ),
  );
}

/**
 * 「外部资源」伪分类的 slug。
 *
 * 不是 media_collections 表中的行，只在照片页的分类选项卡与列表查询里使用：外部资源
 * 的归属分类是登记时选的，若按分类筛就只能一次看一个分类，而站主要找的是「所有带
 * 云朵角标的条目」。占位 slug 与真实分类不会冲突（slug 由服务层校验且不允许保留词，
 * 见 path-conflicts 的保留前缀）。
 */
export const EXTERNAL_MEDIA_VIEW_SLUG = "external";

/**
 * 外部资源视图的分类形状。
 *
 * 只服务选项卡、页面标题与说明；`allowUpload` 为 false，外部资源走登记而不走上上传。
 * 各字段在此一次给全，免得页面在两个视图之间拼半个对象。
 */
export function externalMediaViewCollection(): MediaCollection {
  return {
    id: EXTERNAL_MEDIA_VIEW_SLUG,
    slug: EXTERNAL_MEDIA_VIEW_SLUG,
    label: "外部资源",
    description: "从外部地址登记进来的图片与文件，字节不在本站，不占用存储目标。",
    sortOrder: Number.MAX_SAFE_INTEGER,
    isSystem: false,
    allowUpload: false,
    createdAt: new Date(0),
  };
}

export type MediaQuery = {
  /** 分类 slug。省略表示全部。 */
  collectionSlug?: string;
  /**
   * 按来源筛选：本地上传或外部登记。省略表示不过滤。
   *
   * 外部资源视图用于取代分类条件 —— 外部资源可能登记在任意分类下。
   */
  source?: Media["source"];
  /** 只取媒体、只取文件，或两者都要（省略）。 */
  kind?: MediaKind;
  /**
   * 只取私有读写目标与本机存储中的媒体。省略表示不过滤。
   *
   * 由图片选择器的「私有访问」属性传下来，界面上的默认值是非私有：既有的调用方
   * 不该因为本次改动而少看到东西。
   */
  privateOnly?: boolean;
  limit?: number;
  offset?: number;
};

/** 一页媒体，最新的在前。 */
export async function listMedia(query: MediaQuery = {}): Promise<Media[]> {
  const limit = Math.min(Math.max(query.limit ?? 60, 1), 200);
  const offset = Math.max(query.offset ?? 0, 0);

  const collectionCondition = query.collectionSlug
    ? eq(
        media.collectionId,
        db
          .select({ id: mediaCollections.id })
          .from(mediaCollections)
          .where(eq(mediaCollections.slug, query.collectionSlug)),
      )
    : undefined;

  return db
    .select()
    .from(media)
    .where(
      and(
        collectionCondition,
        kindCondition(query.kind),
        query.source ? eq(media.source, query.source) : undefined,
        query.privateOnly ? privateAccessCondition() : undefined,
      ),
    )
    .orderBy(desc(media.createdAt))
    .limit(limit)
    .offset(offset);
}

/**
 * 某个分类下的文件数，用于分页。
 *
 * ⚠️ `kind` 是**第二个**位置参数而不是把签名改成对象：现有的调用方有五六处，而它们
 * 全都只关心分类。为一个新用法去改所有调用点，换来的只是一次大面积的、与本次目的
 * 无关的改动。
 *
 * `privateOnly` 同理排在第三个。当前只有图片选择器一条路会传，且必定与 `listMedia`
 * 同传 —— 两处的过滤条件必须一致，否则会出现「总数说有 30 条、列表只画得出 12 条」。
 */
export async function countMedia(
  collectionSlug?: string,
  kind?: MediaKind,
  privateOnly?: boolean,
  source?: Media["source"],
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(media)
    .innerJoin(mediaCollections, eq(mediaCollections.id, media.collectionId))
    .where(
      and(
        collectionSlug ? eq(mediaCollections.slug, collectionSlug) : undefined,
        kindCondition(kind),
        source ? eq(media.source, source) : undefined,
        privateOnly ? privateAccessCondition() : undefined,
      ),
    );

  return row?.total ?? 0;
}

/** 按 id 取一条。 */
export async function getMediaById(id: string): Promise<Media | null> {
  const [row] = await db.select().from(media).where(eq(media.id, id)).limit(1);
  return row ?? null;
}

/** 按 URL 取一条。设置里存的是 URL，要拿到它的宽高与适龄就得从这里反查。 */
export async function getMediaByUrl(url: string): Promise<Media | null> {
  const [row] = await db.select().from(media).where(eq(media.url, url)).limit(1);
  return row ?? null;
}

/* ── 源对象直链 ── */

/**
 * 媒体列表项：媒体行 + 后台详情可展示的源对象直链。
 *
 * `directUrl` 只在「本站上传、字节落在公有读目标、键能反解」时有值。该字段供站主复用
 * 图片（后台详情里的源地址与复制按钮），不供前台访客 —— 前台仍走站内 `/uploads`
 * 地址。本机存储、私有读写目标与外链均为 `null`，界面保持原样。
 */
export type MediaListItem = Media & {
  directUrl: string | null;
};

/**
 * 批量求出所给媒体在源对象存储上的直链。
 *
 * ── 只对公有读目标求直链 ──
 * 私有目标的对象地址需要签名，裸地址无法读取 —— 给出打不开的链接比不给更糟，还会
 * 让人以为对象丢失。本机存储无对外地址（由本站 `/uploads` 端点转发），外链字节本来
 * 就在别处，两类都不参与。
 *
 * ── 查询只取非秘密列 ──
 * 拼地址只要 endpoint、bucket、path_prefix、cdn_url 四列，access 用于过滤。刻意不经过
 * `listStorageTargets()`：该路径会解开 `secret_access_key`，一是把用不上的凭据带进
 * 纯展示链路，二是蝴蝶锁锁定时解密失败会连累媒体列表。本函数不返回任何目标配置，
 * 只返回 media.id 对应的直链。
 *
 * ── 停用的目标照样给直链 ──
 * `enabled` 只管新写入的选取，不删对象（本系统不提供删除目标的入口），读取路径也仍会
 * 问停用目标。直链是对象地址，并非「可以写」的许可，停用不应使地址消失。
 *
 * ── 一次查询 ──
 * 一页媒体只查一次：目标 id 去重后 `IN` 查询。逐条问目标等于一页几十次往返。
 */
export async function resolveDirectMediaUrls(
  items: readonly Media[],
): Promise<Map<string, string>> {
  const direct = new Map<string, string>();

  const candidates = items.filter(
    (item) => item.source === "upload" && item.backendId !== null,
  );

  if (candidates.length === 0) return direct;

  const backendIds = [
    ...new Set(
      candidates
        .map((item) => item.backendId)
        .filter((id): id is string => id !== null),
    ),
  ];

  const targets = await db
    .select({
      id: storageBackends.id,
      endpoint: storageBackends.endpoint,
      bucket: storageBackends.bucket,
      pathPrefix: storageBackends.pathPrefix,
      cdnUrl: storageBackends.cdnUrl,
    })
    .from(storageBackends)
    .where(
      and(
        inArray(storageBackends.id, backendIds),
        eq(storageBackends.access, "public-read"),
      ),
    );

  if (targets.length === 0) return direct;

  const targetById = new Map(targets.map((target) => [target.id, target]));

  for (const item of candidates) {
    const backendId = item.backendId;
    if (backendId === null) continue;

    const target = targetById.get(backendId);
    if (target === undefined) continue;

    /*
      配置不完整的行跳过，与读取路径同一口径（`services/storage-targets.ts`）：
      地址缺 endpoint 或 bucket 时拼出来的不是可访问的地址，宁可退回站内地址。
    */
    if (target.endpoint === "" || target.bucket === "") continue;

    // 只认本站上传的地址形状。认不出来（外站地址、历史遗留的绝对路径）就退回站内地址。
    const key = keyFromUrl(item.url);
    if (key === null) continue;

    /*
      公开直链只按 CDN 基址解析：缺少 CDN 配置的目标不产出直链，界面上的「源地址」
      保持为空。原因见 `services/storage.ts` 的 `publicObjectUrlFor`：对象服务的
      裸域名按服务商要求不应直接暴露。
    */
    const publicUrl = publicObjectUrlFor(target, key);
    if (publicUrl !== null) direct.set(item.id, publicUrl);
  }

  return direct;
}

/**
 * 媒体行 + 直链，供列表页与读取动作递交给界面。
 *
 * 与 `resolveDirectMediaUrls` 分成两个函数：后者只解析地址，本函数把结果贴回行上。
 * 三个调用方（照片页、文件管理页、加载更多动作）都只需该组合；各写一遍 `?? null`
 * 容易漏掉一处，而漏掉的后果是「复制按钮复制到 undefined」。
 */
export async function attachDirectMediaUrls(
  items: readonly Media[],
): Promise<MediaListItem[]> {
  const direct = await resolveDirectMediaUrls(items);

  return items.map((item) => ({
    ...item,
    directUrl: direct.get(item.id) ?? null,
  }));
}

/* 前台公开地址 */

type PublicTargetAddress = {
  id: string;
  endpoint: string;
  bucket: string;
  pathPrefix: string;
  cdnUrl: string;
};

/**
 * 公有读目标的地址配置。
 *
 * 读取端点每张图都会经过本函数，所以缓存 30 秒并与存储目标标签关联：写路径改完
 * 目标会清该标签，TTL 只兜底漏掉的失效。只取地址列，不经过
 * `listStorageTargets()` —— 该路径会解密访问密钥，纯地址解析用不上凭据。
 */
async function publicReadTargetAddresses(): Promise<PublicTargetAddress[]> {
  return getOrSet(
    "media:public-read-targets",
    { ttlSeconds: 30, tags: [STORAGE_TARGETS_TAG] },
    async () => {
      const rows = await db
        .select({
          id: storageBackends.id,
          endpoint: storageBackends.endpoint,
          bucket: storageBackends.bucket,
          pathPrefix: storageBackends.pathPrefix,
          cdnUrl: storageBackends.cdnUrl,
        })
        .from(storageBackends)
        .where(eq(storageBackends.access, "public-read"));

      return rows.map((row) => ({ ...row }));
    },
  );
}

/**
 * 一批上传地址对应的稳定公开地址。
 *
 * 只处理「媒体行指向公有读存储目标」的对象：字节本身可被匿名读取，因此可以绕开
 * 本站读取端点，直接用 CDN 基址或对象服务地址。本机存储、私有目标、外链与查不到
 * 媒体行的地址不出现在结果里，调用方沿用原有地址。
 *
 * 判据是数据而不是地址形状：先按 URL 查 media 行拿到 backendId，再要求该行的
 * access 为 public-read。不按主机名、路径前缀或目录去猜目标 —— 猜错的后果是
 * 把一个取不到的地址发到前台。
 *
 * 返回 Map<原地址, 公开地址>，调用方按需取用；拼地址统一走 `publicObjectUrlFor`，
 * CDN 基址与对象服务地址的优先级与后台直链保持一致。
 */
export async function resolvePublicMediaUrls(
  urls: readonly string[],
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  const keyByUrl = new Map<string, string>();

  for (const url of urls) {
    const key = keyFromUrl(url);
    if (key !== null) keyByUrl.set(url, key);
  }

  if (keyByUrl.size === 0) return resolved;

  const targets = await publicReadTargetAddresses();

  /*
    无公有读目标时直接返回：本地安装与只配私有目标的站点因此不必为每次读取
    多查一次媒体表，行为与改动之前完全一致。
  */
  if (targets.length === 0) return resolved;

  const targetById = new Map(targets.map((target) => [target.id, target]));

  const rows = await db
    .select({ url: media.url, backendId: media.backendId })
    .from(media)
    .where(inArray(media.url, [...keyByUrl.keys()]));

  for (const row of rows) {
    if (row.backendId === null) continue;

    const target = targetById.get(row.backendId);
    if (target === undefined) continue;

    // 配置不完整时退回站内地址：拼出来的地址取不到对象，比不给更糟。
    if (target.endpoint === "" || target.bucket === "") continue;

    const key = keyByUrl.get(row.url);
    if (key === undefined) continue;

    const publicUrl = publicObjectUrlFor(target, key);

    // 缺少 CDN 配置的目标不产出稳定地址，调用方继续使用站内 /uploads。
    if (publicUrl === null) continue;

    // 存储配置由站主填写，仍按不可信数据处理：只接受 http(s) 绝对地址。
    if (!isHttpUrl(publicUrl)) continue;

    resolved.set(row.url, publicUrl);
  }

  return resolved;
}

/**
 * 一条存储键对应的公开地址；不在公有读目标上时返回 null。
 *
 * 供 `app/uploads/[...key]/route.ts` 决定是否把读取请求重定向到 CDN 或对象服务地址。
 * 只认媒体行记录的 backendId，理由与 `resolvePublicMediaUrls` 相同。
 */
export async function resolvePublicMediaUrlForStorageKey(
  key: string,
): Promise<string | null> {
  const url = urlForKey(key);

  // 键的形状先按本模块的约定核一遍，认不出的直接交给读取端点按 404 处理。
  if (keyFromUrl(url) !== key) return null;

  const resolved = await resolvePublicMediaUrls([url]);

  return resolved.get(url) ?? null;
}

/** 只接受 http(s) 绝对地址。用于存储配置拼出来的公开链接。 */
function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);

    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* 编辑与删除                                                                  */
/* -------------------------------------------------------------------------- */

/** 改 Alt 与适龄。这两样是管理员手工填的元数据，也是媒体详情里唯一可编辑的东西。 */
export async function updateMediaMeta(
  id: string,
  input: unknown,
): Promise<{ ok: true; media: Media } | { ok: false; message: string }> {
  const parsed = mediaMetaSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "提交的内容有误。",
    };
  }

  try {
    const [row] = await db
      .update(media)
      .set({
        displayName: parsed.data.displayName,
        alt: parsed.data.alt,
        ageRating: parsed.data.ageRating,
      })
      .where(eq(media.id, id))
      .returning();

    if (!row) return { ok: false, message: "此文件不存在，可能已被删除。" };

    return { ok: true, media: row };
  } catch (error) {
    console.error("[media] 更新失败:", error);
    return { ok: false, message: "保存失败，请重试。" };
  }
}

/**
 * 删除一条媒体：先删行，再删盘上的文件。
 *
 * 顺序与登记时相反，理由也相反 —— 这一次要让「磁盘上多一个没人引用的文件」成为可能
 * 的结果，而不是「数据库里有一行但文件没了」。前者看得见、扫得到、可以事后清理；后者
 * 是一个永远显示不出来的坏图。
 *
 * 被文章当作封面的那张：`articles.cover_media_id` 是 `set null`，文章会退回无封面，
 * 而不是连文章一起消失。
 */
export async function deleteMedia(
  id: string,
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const [row] = await db
    .delete(media)
    .where(eq(media.id, id))
    .returning({ url: media.url });

  if (!row) return { ok: false, message: "此文件不存在，可能已被删除。" };

  await removeObject(row.url);
  return { ok: true, url: row.url };
}

/**
 * 删掉某个 URL 对应的媒体行与文件，如果它登记过。
 *
 * 「系统资源替换时自动清理旧文件」这条规则就靠它。刻意做成**只在登记过的时候**才删：
 * 地址是 `/images/bg.jpg` 这种随仓库发出去的资源、或者一个外站链接时，它不是上传来的，
 * 删掉等于删源码或试图删别人的文件。
 */
export async function deleteMediaByUrl(url: string): Promise<void> {
  const [row] = await db
    .delete(media)
    .where(and(eq(media.url, url)))
    .returning({ url: media.url });

  if (row) await removeObject(row.url);
}

/* -------------------------------------------------------------------------- */
/* 设置被改动之后                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 从一个任意 JSON 值里捡出所有上传文件的 URL。
 *
 * 递归地找 `/uploads/` 开头的字符串，而不是按字段名逐个取 —— 设置值的形状五花八门
 * （站点头标的三层嵌套、Hero 的媒体对象、社交链接里自定义图标的那一项），按名字取就
 * 等于每加一个能放图片的设置项都要来这里加一条。按前缀认则一次写对所有情况。
 *
 * 只认 `/uploads/`：跟着仓库走的 `public/images/…` 不是上传来的，外站地址更不是。
 */
export function collectAssetUrls(value: unknown): Set<string> {
  const found = new Set<string>();

  const walk = (node: unknown) => {
    if (typeof node === "string") {
      if (node.startsWith("/uploads/")) found.add(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const item of Object.values(node)) walk(item);
    }
  };

  walk(value);
  return found;
}

/**
 * 保存设置之后，删掉旧值引用过、新值不再引用的**系统资源**。
 *
 * 这是「系统设置上传的自动删除旧的」那条规则的实现。它做成一个通用的前后值对比，而不是
 * 在每个编辑器里各写一遍「上传新的时顺手删掉旧的」，理由有两条：
 *
 *   1. 编辑器根本不知道旧值是什么 —— 它拿到的是当前草稿，换一张图只是把字符串改掉。
 *   2. 用户可能上传之后又改主意改回去。以「保存」为界来判定，才对应他实际的意图。
 *
 * ── 为什么只管系统资源 ──────────────────────────────────────────────────
 * 相册里的文件由站主自己管。设置里引用过一张相册图片、后来不再引用，**不构成删除的
 * 理由** —— 同一张图可能还挂在别的文章上，而设置页看不到那些引用。系统资源不存在这个
 * 问题：它们只被设置引用，一个位置一张图。
 */
export async function pruneReplacedAssets(
  previous: unknown,
  next: unknown,
): Promise<void> {
  const before = collectAssetUrls(previous);
  if (before.size === 0) return;

  const after = collectAssetUrls(next);
  const dropped = [...before].filter((url) => !after.has(url));
  if (dropped.length === 0) return;

  const rows = await db
    .select({ url: media.url })
    .from(media)
    .innerJoin(mediaCollections, eq(mediaCollections.id, media.collectionId))
    .where(
      and(
        inArray(media.url, dropped),
        eq(mediaCollections.slug, SYSTEM_COLLECTION),
      ),
    );

  for (const row of rows) {
    await deleteMediaByUrl(row.url);
  }
}

/* -------------------------------------------------------------------------- */
/* 内部                                                                        */
/* -------------------------------------------------------------------------- */

/*
  删除直接交给存储层。

  这里曾经有一段「按 URL 前缀分派到 site / avatars 两个删除函数」的逻辑。它是在存储层
  还不存在的时候写的，代价是**本模块也知道了上传目录的形状** —— 换成对象存储时，这段
  分派会跟着失效，而它看起来与媒体库毫无关系。

  现在 `removeObject()` 认不出本系统的地址时安静地忽略（外站链接、跟着仓库走的
  `public/images/…`），认识时按存储自己的规则删。调用方只需要递上手上那个 URL。
*/
